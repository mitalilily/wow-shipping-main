import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { EMPTY_ORDER_FILTERS, readOrdersView, writeOrderFilters, type OrderFilters } from "@/lib/ordersView";

/** URL is committed state: mutations and background refetches never reset it. */
export function useOrdersView() {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const view = readOrdersView(query);
  const [draft, setDraft] = useState(view.filters);
  const draftRef = useRef(draft);
  const filtersKey = JSON.stringify(view.filters);
  useEffect(() => {
    const next = readOrdersView(query).filters;
    draftRef.current = next; setDraft(next);
  }, [filtersKey]); // Pagination must not discard unapplied mobile filters.
  const commit = (next: OrderFilters) => {
    draftRef.current = next; setDraft(next);
    setParams(prev => writeOrderFilters(new URLSearchParams(prev), next), { replace: true });
  };
  const writeDraft = <K extends keyof OrderFilters>(key: K, value: OrderFilters[K]) => {
    const next = { ...draftRef.current, [key]: value };
    draftRef.current = next; setDraft(next); return next;
  };
  return {
    ...view, draft, applied: view.filters,
    setFilter: <K extends keyof OrderFilters>(key: K, value: OrderFilters[K]) => {
      const next = writeDraft(key, value);
      if (!window.matchMedia("(max-width: 1023px)").matches) commit(next);
    },
    setFilterAndApply: <K extends keyof OrderFilters>(key: K, value: OrderFilters[K]) => commit(writeDraft(key, value)),
    apply: () => commit(draftRef.current), clearAll: () => commit({ ...EMPTY_ORDER_FILTERS }),
    setPage: (page: number) => setParams(prev => {
      const next = new URLSearchParams(prev); next.set("page", String(page)); return next;
    }, { replace: true }),
    setPageSize: (size: number) => setParams(prev => {
      const next = new URLSearchParams(prev); next.set("limit", String(size)); next.delete("page"); return next;
    }, { replace: true }),
    setSort: (field?: string, order?: "asc" | "desc") => setParams(prev => {
      const next = new URLSearchParams(prev);
      if (field && order) { next.set("sortField", field); next.set("sortOrder", order); }
      else { next.delete("sortField"); next.delete("sortOrder"); }
      return next;
    }, { replace: true }),
  };
}
