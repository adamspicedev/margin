import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DiscoveredSkill, SkillChoice, SkillSource } from "../shared/types.ts";
import { linkBtnClass } from "./ui.ts";

const sourceLabel: Record<SkillSource, string> = {
  agents: "agents",
  codex: "codex",
  claude: "claude",
  "codex-plugin": "codex plugin",
  "claude-plugin": "claude plugin",
};

const maxVisibleOptions = 80;

const skillDisplayLabel = (skill: DiscoveredSkill) =>
  skill.pluginName && skill.pluginName.toLowerCase() !== skill.name.toLowerCase()
    ? `${skill.pluginName} · ${skill.name}`
    : skill.name;

export const formatSkillChoice = (choice: SkillChoice, skills: DiscoveredSkill[]) => {
  if (choice.kind === "builtin") return "Built-in (model default)";
  const match = skills.find((s) => s.path === choice.path);
  return match ? skillDisplayLabel(match) : choice.name;
};

type OptionItem =
  | { kind: "builtin"; key: string; title: string; subtitle: string; badge: string }
  | {
      kind: "skill";
      key: string;
      skill: DiscoveredSkill;
      title: string;
      subtitle: string;
      badge: string;
    };

interface SkillComboboxProps {
  id?: string;
  value: SkillChoice;
  skills: DiscoveredSkill[];
  disabled?: boolean;
  onChange: (next: SkillChoice) => void;
  onPickCustomFile?: () => void;
}

export const SkillCombobox = ({
  id,
  value,
  skills,
  disabled,
  onChange,
  onPickCustomFile,
}: SkillComboboxProps) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const selectedLabel = useMemo(() => formatSkillChoice(value, skills), [value, skills]);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<{
    left: number;
    width: number;
    top: number;
    maxHeight: number;
    above: boolean;
  } | null>(null);

  const allOptions = useMemo<OptionItem[]>(() => {
    const builtin: OptionItem = {
      kind: "builtin",
      key: "builtin",
      title: "Built-in (model default)",
      subtitle: "Uses the selected model's default code review instructions",
      badge: "default",
    };
    const items: OptionItem[] = skills.map((s) => ({
      kind: "skill",
      key: s.path,
      skill: s,
      title: skillDisplayLabel(s),
      subtitle: s.description,
      badge: s.isUserPlugin ? `yours · ${sourceLabel[s.source]}` : sourceLabel[s.source],
    }));
    return [builtin, ...items];
  }, [skills]);

  const filtered = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return allOptions;
    return allOptions.filter((opt) => {
      const haystack =
        opt.kind === "builtin"
          ? "built-in model default"
          : `${opt.title} ${opt.skill.name} ${opt.skill.pluginName ?? ""} ${opt.badge} ${opt.subtitle}`.toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [allOptions, query]);

  const visible = useMemo(() => filtered.slice(0, maxVisibleOptions), [filtered]);

  const updatePosition = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const above = spaceBelow < 240 && spaceAbove > spaceBelow;
    const width = Math.min(Math.max(rect.width, 320), window.innerWidth - 16);
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const left = Math.min(rect.left, maxLeft);
    const maxHeight = Math.min(340, Math.max(160, above ? spaceAbove : spaceBelow));
    const top = above ? rect.top - 4 : rect.bottom + 4;
    setCoords({ left, width, top, maxHeight, above });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (wrapRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const openMenu = () => {
    if (disabled) return;
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
  };

  const selectOption = (opt: OptionItem) => {
    if (opt.kind === "builtin") {
      onChange({ kind: "builtin" });
    } else {
      onChange({
        kind: "file",
        path: opt.skill.path,
        name: skillDisplayLabel(opt.skill),
      });
    }
    setOpen(false);
    setQuery("");
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (event.key === "ArrowDown" || event.key === "Enter")) {
      event.preventDefault();
      openMenu();
      return;
    }
    if (!open) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => Math.min(visible.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = visible[activeIndex];
      if (target) selectOption(target);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery("");
      inputRef.current?.blur();
    }
  };

  const isSelected = (opt: OptionItem) =>
    opt.kind === "builtin"
      ? value.kind === "builtin"
      : value.kind === "file" && value.path === opt.skill.path;

  return (
    <div className="relative flex w-full items-center" ref={wrapRef}>
      <input
        id={id}
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        className="w-full truncate rounded-[6px] border border-rule bg-sheet py-1.5 pr-7 pl-2.5 font-body text-[13px] leading-[1.4] text-ink disabled:cursor-default disabled:opacity-55"
        disabled={disabled}
        value={open ? query : selectedLabel}
        placeholder={open ? "Search skills (e.g. thorough pr, code-review)…" : selectedLabel}
        onFocus={openMenu}
        onClick={() => !open && openMenu()}
        onChange={(e) => {
          if (!open) setOpen(true);
          setQuery(e.target.value);
        }}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="absolute top-1/2 right-0.5 h-6 w-6 -translate-y-1/2 cursor-pointer border-0 bg-transparent p-0 text-xs text-muted disabled:cursor-default"
        tabIndex={-1}
        disabled={disabled}
        aria-label={open ? "Close skills list" : "Open skills list"}
        onMouseDown={(e) => {
          e.preventDefault();
          if (open) {
            setOpen(false);
          } else {
            inputRef.current?.focus();
            openMenu();
          }
        }}
      >
        ▾
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={popoverRef}
            className={`fixed z-90 flex flex-col overflow-hidden rounded-lg border border-rule bg-sheet shadow-[0_12px_32px_rgba(23,32,42,0.22)] ${coords.above ? "-translate-y-full" : ""}`}
            style={{
              left: coords.left,
              width: coords.width,
              top: coords.top,
              maxHeight: coords.maxHeight,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex-1 overflow-y-auto p-1" role="listbox">
              {visible.length === 0 ? (
                <div className="px-3 py-3.5 text-center text-[13px] text-muted">
                  No matching skills for “{query}”.
                </div>
              ) : (
                visible.map((opt, idx) => {
                  const selected = isSelected(opt);
                  const active = idx === activeIndex;
                  const rowBg = selected ? "bg-blue-soft" : active ? "bg-paper" : "bg-transparent";
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`flex w-full cursor-pointer flex-col gap-0.5 rounded-[6px] border-0 px-2.5 py-[7px] text-left text-ink ${rowBg}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectOption(opt)}
                    >
                      <span className="flex items-baseline justify-between gap-2.5">
                        <span className="truncate font-body text-[13px] leading-[1.3] font-medium">
                          {opt.title}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-muted">
                          {opt.badge}
                        </span>
                      </span>
                      {opt.subtitle && (
                        <span className="truncate text-xs text-muted">{opt.subtitle}</span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {(filtered.length > maxVisibleOptions || onPickCustomFile) && (
              <div className="flex items-center justify-between gap-2 border-t border-rule bg-paper px-2.5 py-2 text-xs">
                <span className="text-muted">
                  {filtered.length > maxVisibleOptions
                    ? `Showing ${maxVisibleOptions} of ${filtered.length} — type to narrow`
                    : `${skills.length} skills discovered`}
                </span>
                {onPickCustomFile && (
                  <button
                    type="button"
                    className={linkBtnClass}
                    onClick={() => {
                      setOpen(false);
                      onPickCustomFile();
                    }}
                  >
                    Choose custom .md file…
                  </button>
                )}
              </div>
            )}
          </div>,
          // Keep the popup in the dialog's top layer when used in a modal.
          wrapRef.current?.closest('[data-slot="dialog-content"]') ?? document.body,
        )}
    </div>
  );
};
