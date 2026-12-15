import { useRef, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@ui-sdk/react/command";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  DialogShortcut,
} from "@ui-sdk/react/dialog";
import type { Item } from "../shared/types.ts";
export function Palette(props: {
  items: Item[];
  refresh: () => void;
  settings: () => void;
  search: () => void;
  onChoose: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const commands = [
    { id: "settings", label: "Open Settings", run: props.settings },
    { id: "refresh", label: "Refresh queue", run: props.refresh },
    { id: "search", label: "Search pull requests", run: props.search },
    ...props.items.map(({ pr }) => ({
      id: pr.id,
      label: pr.title + " · " + pr.repo + " #" + pr.number,
      run: () => props.onChoose(pr.id),
    })),
  ];
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(next) => {
        if (!next) {
          pending.current?.();
          pending.current = null;
        }
      }}
    >
      <DialogTrigger
        shortcut="mod+k"
        className="ui-button ui-button-secondary"
        aria-label="Commands"
      >
        <DialogShortcut />
      </DialogTrigger>
      <DialogBackdrop className="bg-black/30" />
      <DialogContent className="history-dialog">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <Command
          onAction={(value) => {
            pending.current = commands.find((c) => c.id === value)?.run ?? null;
            setOpen(false);
          }}
        >
          <CommandInput
            aria-label="Search commands"
            placeholder="Find a pull request or command…"
          />
          <CommandEmpty>No matching commands</CommandEmpty>
          <CommandList>
            {commands.map((c) => (
              <CommandItem key={c.id} value={c.id}>
                {c.label}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
