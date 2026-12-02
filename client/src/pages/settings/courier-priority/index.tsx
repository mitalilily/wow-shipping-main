import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ChevronUp, GripVertical, Loader2, Save, Truck } from "lucide-react";
import { toast } from "sonner";
import { CourierMark } from "@/components/common";
import { courierPriorityApi, type PriorityCourier } from "@/lib/courierPriorityApi";

const PRIORITY_QUERY_KEY = ["courier-priorities"] as const;

function move<T>(items: T[], from: number, to: number): T[] {
  const copy = [...items];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

export default function CourierPriorityPage() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: PRIORITY_QUERY_KEY, queryFn: courierPriorityApi.get });
  const [priority, setPriority] = useState<PriorityCourier[]>([]);
  const [draggedId, setDraggedId] = useState<string>();

  useEffect(() => {
    if (data) setPriority(data.priority);
  }, [data]);

  const available = useMemo(() => {
    const selected = new Set(priority.map((courier) => courier.courierId));
    return (data?.available ?? []).filter((courier) => !selected.has(courier.courierId));
  }, [data?.available, priority]);
  const changed = useMemo(
    () => priority.map((courier) => courier.courierId).join(",") !== (data?.priority ?? []).map((courier) => courier.courierId).join(","),
    [data?.priority, priority],
  );

  const save = useMutation({
    mutationFn: () => courierPriorityApi.save(priority.map((courier) => courier.courierId)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PRIORITY_QUERY_KEY });
      toast.success("Courier priority saved");
    },
    onError: (error: Error) => toast.error("Couldn't save courier priority", { description: error.message }),
  });

  const add = (courier: PriorityCourier) => setPriority((current) => [...current, courier]);
  const remove = (courierId: string) => setPriority((current) => current.filter((courier) => courier.courierId !== courierId));
  const reorder = (fromId: string, toId?: string) => {
    setPriority((current) => {
      const from = current.findIndex((courier) => courier.courierId === fromId);
      if (from < 0) return current;
      if (!toId) return [...current.filter((courier) => courier.courierId !== fromId), current[from]];
      const to = current.findIndex((courier) => courier.courierId === toId);
      return to < 0 || from === to ? current : move(current, from, to);
    });
  };

  if (isLoading || !data) {
    return <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 text-xs text-muted">Loading courier priority…</div>;
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <Link to="/settings" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-foreground">
        <ArrowLeft size={14} /> Back to Settings
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Courier priority</h1>
          <p className="text-xs text-muted mt-1 max-w-2xl">
            Rank the couriers available on your current rate card. When you choose “Auto-select by my priority”, each draft is assigned the first serviceable courier below before booking.
          </p>
        </div>
        <button
          type="button"
          onClick={() => save.mutate()}
          disabled={!changed || save.isPending}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {save.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Save priority
        </button>
      </div>

      <div className="bg-background-elevated border border-border-light rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-border-light flex items-center gap-2">
          <Truck size={16} className="text-primary" />
          <div>
            <h2 className="text-sm font-semibold text-foreground">My priority order</h2>
            <p className="text-[11px] text-muted mt-0.5">Drag to reorder. #1 is tried first whenever it is serviceable.</p>
          </div>
        </div>
        {priority.length === 0 ? (
          <div
            className="px-4 sm:px-5 py-8 text-center text-xs text-muted border-2 border-dashed border-border-light m-4 rounded-lg"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const id = event.dataTransfer.getData("text/courier-id");
              const courier = available.find((item) => item.courierId === id);
              if (courier) add(courier);
            }}
          >
            Add couriers from the catalogue below to create your priority order.
          </div>
        ) : (
          <ol className="divide-y divide-border-light">
            {priority.map((courier, index) => (
              <li
                key={courier.courierId}
                draggable
                onDragStart={(event) => {
                  setDraggedId(courier.courierId);
                  event.dataTransfer.setData("text/courier-id", courier.courierId);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => setDraggedId(undefined)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const id = event.dataTransfer.getData("text/courier-id") || draggedId;
                  if (id) reorder(id, courier.courierId);
                  setDraggedId(undefined);
                }}
                className="flex items-center gap-3 px-4 sm:px-5 py-3 bg-background hover:bg-surface-muted/40"
              >
                <GripVertical size={16} className="text-tertiary cursor-grab shrink-0" aria-hidden />
                <span className="w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold inline-flex items-center justify-center shrink-0">{index + 1}</span>
                <CourierMark size="sm" name={courier.name} logo={courier.logo} />
                <span className="text-sm font-medium text-foreground flex-1 min-w-0 truncate">{courier.name}</span>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label={`Move ${courier.name} up`} disabled={index === 0} onClick={() => setPriority((current) => move(current, index, index - 1))} className="p-1 text-muted hover:text-foreground disabled:opacity-30"><ChevronUp size={15} /></button>
                  <button type="button" aria-label={`Move ${courier.name} down`} disabled={index === priority.length - 1} onClick={() => setPriority((current) => move(current, index, index + 1))} className="p-1 text-muted hover:text-foreground disabled:opacity-30"><ChevronDown size={15} /></button>
                  <button type="button" onClick={() => remove(courier.courierId)} className="ml-2 text-[11px] font-semibold text-muted hover:text-foreground">Remove</button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="bg-background-elevated border border-border-light rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-border-light">
          <h2 className="text-sm font-semibold text-foreground">Available on your rate card</h2>
          <p className="text-[11px] text-muted mt-0.5">Only current, enabled couriers from your plan appear here.</p>
        </div>
        {available.length === 0 ? (
          <p className="px-4 sm:px-5 py-5 text-xs text-muted">All currently available couriers are in your priority order.</p>
        ) : (
          <ul className="divide-y divide-border-light">
            {available.map((courier) => (
              <li key={courier.courierId} draggable onDragStart={(event) => { event.dataTransfer.setData("text/courier-id", courier.courierId); event.dataTransfer.effectAllowed = "copy"; }} className="flex items-center gap-3 px-4 sm:px-5 py-3 bg-background">
                <GripVertical size={16} className="text-tertiary cursor-grab shrink-0" aria-hidden />
                <CourierMark size="sm" name={courier.name} logo={courier.logo} />
                <span className="text-sm font-medium text-foreground flex-1 min-w-0 truncate">{courier.name}</span>
                <button type="button" onClick={() => add(courier)} className="text-xs font-semibold text-primary hover:underline">Add to priority</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
