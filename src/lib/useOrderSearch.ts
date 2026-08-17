import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { searchCodes } from "./api";
import type { CartItem } from "./cart";

export type SearchStatus = "queued" | "searching" | "found" | "not_found" | "error";

/** One code the user entered — an optimistic card in the order list.
 *  A code usually matches one catalog item but can match several releases,
 *  so a found entry holds a list. */
export interface OrderEntry {
  id: string;
  code: string;
  status: SearchStatus;
  /** Matched catalog items; non-empty only when status is "found" */
  items: CartItem[];
  errorMessage?: string;
}

/** Small transient message (duplicate codes skipped, etc.) shown as a toast */
export interface Notice {
  id: number;
  message: string;
}

export interface OrderCounts {
  total: number;
  found: number;
  /** queued + searching */
  pending: number;
  notFound: number;
  errors: number;
}

/** How many drive scans may run at once — keeps many codes from thrashing the disk */
const MAX_CONCURRENT = 3;

/** Split raw input into normalized (uppercased) unique codes, preserving
 *  order. Mirrors `parse_codes` in the Rust backend: spaces, tabs, new
 *  lines, commas and semicolons all separate codes. */
export function parseCodes(input: string): string[] {
  const codes: string[] = [];
  for (const token of input.split(/[\s,;]+/)) {
    const code = token.trim().toUpperCase();
    if (code && !codes.includes(code)) codes.push(code);
  }
  return codes;
}

let idSeq = 0;
const nextEntryId = () => `ord-${Date.now().toString(36)}-${++idSeq}`;
let noticeSeq = 0;

interface OrderSearchState {
  entries: OrderEntry[];
  notices: Notice[];
}

type Action =
  | { type: "add"; entries: OrderEntry[] }
  | { type: "searching"; id: string }
  | { type: "found"; id: string; items: CartItem[] }
  | { type: "notFound"; id: string }
  | { type: "failed"; id: string; message: string }
  | { type: "removeEntry"; id: string }
  | { type: "removeItem"; path: string }
  | { type: "setEpisodes"; path: string; episodes: string[] | null }
  | { type: "requeue"; id: string; code?: string }
  | { type: "dismissNotice"; id: number }
  | { type: "clear" };

function withNotice(state: OrderSearchState, message: string): OrderSearchState {
  return { ...state, notices: [...state.notices, { id: ++noticeSeq, message }] };
}

function updateEntry(
  state: OrderSearchState,
  id: string,
  update: (e: OrderEntry) => OrderEntry
): OrderSearchState {
  const idx = state.entries.findIndex((e) => e.id === id);
  // Entry was removed (or Clear all ran) while its search was in flight —
  // drop the late result instead of resurrecting the card
  if (idx === -1) return state;
  const entries = state.entries.slice();
  entries[idx] = update(entries[idx]);
  return { ...state, entries };
}

function reducer(state: OrderSearchState, action: Action): OrderSearchState {
  switch (action.type) {
    case "add": {
      const existing = new Set(state.entries.map((e) => e.code));
      const fresh: OrderEntry[] = [];
      const duplicates: string[] = [];
      for (const entry of action.entries) {
        if (existing.has(entry.code)) {
          duplicates.push(entry.code);
        } else {
          existing.add(entry.code);
          fresh.push(entry);
        }
      }
      let next: OrderSearchState = { ...state, entries: [...state.entries, ...fresh] };
      if (duplicates.length === 1) {
        next = withNotice(next, `${duplicates[0]} is already in this order`);
      } else if (duplicates.length > 1) {
        next = withNotice(next, `${duplicates.length} duplicate codes were skipped`);
      }
      return next;
    }
    case "searching":
      return updateEntry(state, action.id, (e) => ({ ...e, status: "searching" }));
    case "found": {
      // Another code may already have matched the same file (e.g. a typed
      // prefix and the full code) — never list the same path twice
      const entry = state.entries.find((e) => e.id === action.id);
      if (!entry) return state;
      const seenPaths = new Set(
        state.entries.filter((e) => e.id !== action.id).flatMap((e) => e.items.map((i) => i.path))
      );
      const fresh = action.items.filter((i) => !seenPaths.has(i.path));
      if (fresh.length === 0) {
        return withNotice(
          { ...state, entries: state.entries.filter((e) => e.id !== action.id) },
          `${entry.code} is already in this order`
        );
      }
      return updateEntry(state, action.id, (e) => ({
        ...e,
        status: "found",
        items: fresh,
        errorMessage: undefined,
      }));
    }
    case "notFound":
      return updateEntry(state, action.id, (e) => ({
        ...e,
        status: "not_found",
        items: [],
        errorMessage: undefined,
      }));
    case "failed":
      return updateEntry(state, action.id, (e) => ({
        ...e,
        status: "error",
        items: [],
        errorMessage: action.message,
      }));
    case "removeEntry":
      return { ...state, entries: state.entries.filter((e) => e.id !== action.id) };
    case "removeItem": {
      const entries = state.entries
        .map((e) =>
          e.items.some((i) => i.path === action.path)
            ? { ...e, items: e.items.filter((i) => i.path !== action.path) }
            : e
        )
        // A found card whose last item was removed disappears entirely
        .filter((e) => e.status !== "found" || e.items.length > 0);
      return { ...state, entries };
    }
    case "setEpisodes": {
      const entries = state.entries.map((e) =>
        e.items.some((i) => i.path === action.path)
          ? {
              ...e,
              items: e.items.map((i) => {
                if (i.path !== action.path) return i;
                // Every episode ticked = no filter at all (extras copy along too)
                const selectedEpisodes =
                  action.episodes != null && action.episodes.length === i.episodes.length
                    ? null
                    : action.episodes;
                return { ...i, selectedEpisodes };
              }),
            }
          : e
      );
      return { ...state, entries };
    }
    case "requeue": {
      const code = action.code;
      if (code != null) {
        const clash = state.entries.find((e) => e.id !== action.id && e.code === code);
        if (clash) return withNotice(state, `${code} is already in this order`);
      }
      return updateEntry(state, action.id, (e) => ({
        ...e,
        code: code ?? e.code,
        status: "queued",
        items: [],
        errorMessage: undefined,
      }));
    }
    case "dismissNotice":
      return { ...state, notices: state.notices.filter((n) => n.id !== action.id) };
    case "clear":
      return { entries: [], notices: state.notices };
  }
}

/** Order state + an independent per-code search queue.
 *
 *  Every added code immediately becomes a queued card; at most
 *  MAX_CONCURRENT searches run at a time and each card resolves on its
 *  own. Results update cards by stable id, so removing a card (or Clear
 *  all) simply makes its late result a no-op. */
export function useOrderSearch() {
  const [state, dispatch] = useReducer(reducer, { entries: [], notices: [] });
  // Searches already started — survives re-renders and React Strict Mode
  // double effects, so a card is never searched twice
  const inFlight = useRef<Set<string>>(new Set());

  const runSearch = useCallback(async (id: string, code: string) => {
    dispatch({ type: "searching", id });
    try {
      const res = await searchCodes(code);
      if (res.items.length > 0) {
        dispatch({
          type: "found",
          id,
          items: res.items.map((i) => ({ ...i, selectedEpisodes: null })),
        });
      } else {
        dispatch({ type: "notFound", id });
      }
    } catch (e) {
      dispatch({ type: "failed", id, message: String(e) });
    } finally {
      inFlight.current.delete(id);
    }
  }, []);

  // Queue pump: whenever entries change, start queued searches up to the limit
  useEffect(() => {
    const capacity = MAX_CONCURRENT - inFlight.current.size;
    if (capacity <= 0) return;
    const toStart = state.entries
      .filter((e) => e.status === "queued" && !inFlight.current.has(e.id))
      .slice(0, capacity);
    for (const entry of toStart) {
      inFlight.current.add(entry.id);
      runSearch(entry.id, entry.code);
    }
  }, [state.entries, runSearch]);

  const addCodes = useCallback((codes: string[]) => {
    if (codes.length === 0) return;
    dispatch({
      type: "add",
      entries: codes.map((code) => ({
        id: nextEntryId(),
        code,
        status: "queued" as const,
        items: [],
      })),
    });
  }, []);

  const removeEntry = useCallback((id: string) => dispatch({ type: "removeEntry", id }), []);
  const removeItem = useCallback((path: string) => dispatch({ type: "removeItem", path }), []);
  const setEpisodes = useCallback(
    (path: string, episodes: string[] | null) =>
      dispatch({ type: "setEpisodes", path, episodes }),
    []
  );
  const retryEntry = useCallback((id: string) => dispatch({ type: "requeue", id }), []);
  const editEntryCode = useCallback(
    (id: string, code: string) => dispatch({ type: "requeue", id, code }),
    []
  );
  const dismissNotice = useCallback((id: number) => dispatch({ type: "dismissNotice", id }), []);
  const clearAll = useCallback(() => {
    // Free the queue slots immediately; late results no-op against empty state
    inFlight.current.clear();
    dispatch({ type: "clear" });
  }, []);

  const foundItems = useMemo(
    () => state.entries.flatMap((e) => e.items),
    [state.entries]
  );

  const counts = useMemo<OrderCounts>(() => {
    let found = 0,
      pending = 0,
      notFound = 0,
      errors = 0;
    for (const e of state.entries) {
      if (e.status === "found") found++;
      else if (e.status === "not_found") notFound++;
      else if (e.status === "error") errors++;
      else pending++;
    }
    return { total: state.entries.length, found, pending, notFound, errors };
  }, [state.entries]);

  return {
    entries: state.entries,
    notices: state.notices,
    foundItems,
    counts,
    addCodes,
    removeEntry,
    removeItem,
    setEpisodes,
    retryEntry,
    editEntryCode,
    dismissNotice,
    clearAll,
  };
}
