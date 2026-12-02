import { useState, useCallback, useRef, useEffect } from "react";

/**
 * Breakpoint must match CollapsibleFilters' `lg:hidden` (1024px).
 */
const LG_BREAKPOINT = 1024;

function useIsLgDown() {
  const [match, setMatch] = useState(
    () => typeof window !== "undefined" && window.innerWidth < LG_BREAKPOINT,
  );

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${LG_BREAKPOINT - 1}px)`);
    const handler = (e: MediaQueryListEvent) => setMatch(e.matches);
    mql.addEventListener("change", handler);
    setMatch(mql.matches);
    return () => mql.removeEventListener("change", handler);
  }, []);

  return match;
}

/**
 * Manages filter state with deferred apply on mobile.
 *
 * - Desktop: every `setFilter` call immediately updates both `draft` and `applied`.
 * - Mobile (< lg): `setFilter` only updates `draft`. Filters are committed to
 *   `applied` when `apply()` is called (i.e. user taps "Show results").
 *
 * Bind filter inputs to `draft`, and pass `applied` to your query hook.
 */
export function useDeferredFilters<T extends Record<string, unknown>>(
  initial: T,
  /** Called whenever `applied` state changes (desktop: on each filter change, mobile: on apply/clear). Useful for resetting page to 1. */
  onApplied?: () => void,
) {
  const initialRef = useRef(initial);
  const isMobile = useIsLgDown();
  const [draft, setDraft] = useState<T>(initial);
  const [applied, setApplied] = useState<T>(initial);

  // Track whether this is the first render to avoid calling onApplied on mount
  const mountedRef = useRef(false);
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    onApplied?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied]);

  // Mirrors `draft` so `apply()` always commits the latest value even when it is
  // called in the same tick as a `setFilter` (e.g. status tabs), where the
  // `draft` captured by this render is still the previous one.
  const draftRef = useRef(draft);
  const writeDraft = useCallback((next: T) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  const setFilter = useCallback(
    <K extends keyof T>(key: K, value: T[K]) => {
      writeDraft({ ...draftRef.current, [key]: value });
      if (!isMobile) {
        setApplied((prev) => ({ ...prev, [key]: value }));
      }
    },
    [isMobile, writeDraft],
  );

  /**
   * Sets a filter and commits it in the same click — for controls that are their
   * own "apply" (status tabs, segmented switches) on every viewport.
   */
  const setFilterAndApply = useCallback(
    <K extends keyof T>(key: K, value: T[K]) => {
      const next = { ...draftRef.current, [key]: value };
      writeDraft(next);
      setApplied(next);
    },
    [writeDraft],
  );

  /**
   * Sets several filters and commits them in one update — for adopting a whole
   * set at once (e.g. the filters carried by a URL). One `applied` write, so
   * `onApplied` fires once and no intermediate combination is ever queried.
   */
  const setManyAndApply = useCallback(
    (values: Partial<T>) => {
      const next = { ...draftRef.current, ...values };
      writeDraft(next);
      setApplied(next);
    },
    [writeDraft],
  );

  const apply = useCallback(() => {
    setApplied(draftRef.current);
  }, []);

  const clearAll = useCallback(() => {
    writeDraft(initialRef.current);
    setApplied(initialRef.current);
  }, [writeDraft]);

  return { draft, applied, setFilter, setFilterAndApply, setManyAndApply, apply, clearAll };
}
