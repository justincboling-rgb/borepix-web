"use client";

import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { Search, X } from "lucide-react";

/**
 * Client-side text filter for the answer key. The items themselves are server components; this module
 * only decides which of them are shown. The search index is read from the rendered text of each
 * `[data-key-item]` element the first time the filter is used, so the banks are not sent twice and
 * this client chunk carries no question data.
 */

type Entry = { id: string; section: string; group: string; text: string };

type FilterResult = {
  ids: Set<string>;
  sections: Map<string, number>;
  groups: Map<string, number>;
  count: number;
};

type FilterState = {
  query: string;
  setQuery: (value: string) => void;
  /** null while the filter is empty: everything is shown. */
  result: FilterResult | null;
  total: number;
  /** DOM id of the search field, so the clear controls can hand focus back to it. */
  inputId: string;
  /** Empties the filter and moves focus to the search field (the clear controls unmount). */
  clear: () => void;
};

const FilterContext = createContext<FilterState | null>(null);

function useFilter(): FilterState {
  const state = useContext(FilterContext);
  if (!state) throw new Error("Answer key filter components must sit inside <AnswerFilterProvider>.");
  return state;
}

function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function readIndex(root: HTMLElement): Entry[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-key-item]"), (el) => ({
    id: el.dataset.keyItem ?? "",
    section: el.dataset.keySection ?? "",
    group: el.dataset.keyGroup ?? "",
    text: normalize(el.textContent ?? ""),
  }));
}

function bump(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/** Every term must appear somewhere in the item (stem, options, notes, rationale, tags or id). */
function match(index: Entry[], terms: string[]): FilterResult {
  const ids = new Set<string>();
  const sections = new Map<string, number>();
  const groups = new Map<string, number>();
  for (const entry of index) {
    if (!terms.every((term) => entry.text.includes(term))) continue;
    ids.add(entry.id);
    bump(sections, entry.section);
    bump(groups, entry.group);
  }
  return { ids, sections, groups, count: ids.size };
}

export function AnswerFilterProvider({ total, children }: { total: number; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const indexRef = useRef<Entry[] | null>(null);
  const [query, setQueryValue] = useState("");
  const [result, setResult] = useState<FilterResult | null>(null);
  const [, startTransition] = useTransition();
  const inputId = useId();

  const setQuery = useCallback((value: string) => {
    setQueryValue(value);
    const terms = normalize(value).split(" ").filter(Boolean);
    if (indexRef.current === null && rootRef.current) indexRef.current = readIndex(rootRef.current);
    const index = indexRef.current ?? [];
    startTransition(() => setResult(terms.length === 0 ? null : match(index, terms)));
  }, []);

  const clear = useCallback(() => {
    setQuery("");
    document.getElementById(inputId)?.focus();
  }, [setQuery, inputId]);

  const state = useMemo(
    () => ({ query, setQuery, result, total, inputId, clear }),
    [query, setQuery, result, total, inputId, clear],
  );

  return (
    <FilterContext value={state}>
      <div ref={rootRef}>{children}</div>
    </FilterContext>
  );
}

/** The search field and its live status line. */
export function AnswerFilterBar({ className }: { className?: string }) {
  const { query, setQuery, result, total, inputId, clear } = useFilter();
  const statusId = useId();

  const status =
    result === null
      ? `Showing all ${total} items.`
      : result.count === 0
        ? "No item matches. Clear the filter to show everything."
        : `${result.count} of ${total} ${result.count === 1 ? "item matches" : "items match"}.`;

  return (
    <div role="search" className={className}>
      <label htmlFor={inputId} className="font-mono text-[0.6875rem] font-semibold tracking-[0.16em] text-muted uppercase">
        Filter the answer key
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="relative min-w-0 flex-1 basis-80">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-silver"
            strokeWidth={1.75}
            aria-hidden
          />
          <input
            id={inputId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query !== "") {
                event.preventDefault();
                setQuery("");
              }
            }}
            placeholder="Stem, option, rationale, topic or id"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={statusId}
            className="min-h-12 w-full rounded-xl border border-line bg-ink py-2.5 pr-12 pl-11 text-base text-fg placeholder:text-subtle [&::-webkit-search-cancel-button]:appearance-none"
          />
          {query !== "" ? (
            <button
              type="button"
              onClick={clear}
              aria-label="Clear the filter"
              className="absolute top-1/2 right-0.5 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-xl text-muted transition-colors duration-150 hover:text-fg"
            >
              <X className="size-5" strokeWidth={1.75} aria-hidden />
            </button>
          ) : null}
        </div>
        <p id={statusId} aria-live="polite" className="num text-sm text-muted">
          {status}
        </p>
      </div>
    </div>
  );
}

type ItemProps = { id: string; section: string; group: string; className?: string; children: ReactNode };

/** One searchable item. Its rendered text is what the filter searches. */
export function FilterItem({ id, section, group, className, children }: ItemProps) {
  const { result } = useFilter();
  return (
    <li
      data-key-item={id}
      data-key-section={section}
      data-key-group={group}
      hidden={result !== null && !result.ids.has(id)}
      className={className}
    >
      {children}
    </li>
  );
}

type GateProps = HTMLAttributes<HTMLElement> & {
  as?: "div" | "li" | "section";
  /** Show while this item matches. */
  item?: string;
  /** Show while at least one item of this section matches. */
  section?: string;
  /** Show while at least one item of this group matches. */
  group?: string;
};

/** Hides its element while the filter leaves nothing in it to show. Not searched itself. */
export function FilterGate({ as: Tag = "div", item, section, group, ...rest }: GateProps) {
  const { result } = useFilter();
  let visible = true;
  if (result !== null) {
    if (item !== undefined) visible = result.ids.has(item);
    else if (section !== undefined) visible = (result.sections.get(section) ?? 0) > 0;
    else if (group !== undefined) visible = (result.groups.get(group) ?? 0) > 0;
  }
  return <Tag {...rest} hidden={!visible} />;
}

/** "17", or "3 of 17" while a filter is active. */
export function FilterCount({ section, group, total }: { section?: string; group?: string; total: number }) {
  const { result } = useFilter();
  if (result === null) return <>{total}</>;
  const shown = section !== undefined ? (result.sections.get(section) ?? 0) : group !== undefined ? (result.groups.get(group) ?? 0) : result.count;
  return (
    <>
      {shown} of {total}
    </>
  );
}

/** Shown in place of the list when nothing matches. */
export function FilterEmpty({ className }: { className?: string }) {
  const { result, clear } = useFilter();
  if (result === null || result.count > 0) return null;
  return (
    <div className={className}>
      <p className="text-fg">No question or card matches this filter.</p>
      <button
        type="button"
        onClick={clear}
        className="mt-3 inline-flex min-h-11 items-center font-medium text-blush transition-colors duration-150 hover:text-fg"
      >
        Clear the filter
      </button>
    </div>
  );
}
