import { useCallback, useEffect, useRef, useState } from "react";
import type { DrawerSession } from "./ReviewDrawer.tsx";

type Sessions = Record<string, DrawerSession>;
const storageWarning = "Review storage is unavailable. Copy your findings before closing Margin.";
function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("margin-reviews", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("drafts");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error(storageWarning));
  });
}
export function useDrafts(viewer: string) {
  const [owner, setOwner] = useState("");
  const [sessions, set] = useState<Sessions>({});
  const [warning, warn] = useState("");
  const current = useRef<Sessions>({});
  const db = useRef<IDBDatabase | null>(null);
  const active = useRef("");
  useEffect(() => {
    let live = true;
    active.current = viewer;
    current.current = {};
    set({});
    setOwner("");
    warn("");
    if (!viewer) return;
    void connect()
      .then((database) => {
        if (!live) {
          database.close();
          return;
        }
        db.current = database;
        const tx = database.transaction("drafts");
        const cursor = tx
          .objectStore("drafts")
          .openCursor(IDBKeyRange.bound([viewer], [viewer, []]));
        const items: Sessions = {};
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          const [, id] = row.key as string[];
          if (id && row.value?.review?.comments) items[id] = row.value;
          row.continue();
        };
        tx.oncomplete = () => {
          if (live) {
            current.current = items;
            set(items);
            setOwner(viewer);
          }
        };
        tx.onabort = () => {
          if (live) {
            warn(storageWarning);
            setOwner(viewer);
          }
        };
      })
      .catch(() => {
        if (live) {
          warn(storageWarning);
          setOwner(viewer);
        }
      });
    return () => {
      live = false;
      active.current = "";
      db.current?.close();
      db.current = null;
    };
  }, [viewer]);
  const updateSession = useCallback(
    (id: string, update: (s: DrawerSession | null) => DrawerSession | null) => {
      if (!viewer || active.current !== viewer) return;
      const next = update(current.current[id] ?? null);
      const items = { ...current.current };
      if (next) items[id] = next;
      else delete items[id];
      current.current = items;
      set(items);
      try {
        if (!db.current) return;
        const tx = db.current.transaction("drafts", "readwrite");
        tx.onabort = () => warn(storageWarning);
        const store = tx.objectStore("drafts");
        if (next) store.put(next, [viewer, id]);
        else store.delete([viewer, id]);
      } catch {
        warn(storageWarning);
      }
    },
    [viewer],
  );
  return { reviewSessions: sessions, updateSession, warning, loaded: viewer === owner };
}
