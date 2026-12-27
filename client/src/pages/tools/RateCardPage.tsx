import { useMemo, useState } from "react";
import { Alert, Button, Select, Segmented, Tag, Tooltip } from "antd";
import type { ColumnGroupType } from "antd/es/table";
import ResponsiveTable, { type ResponsiveColumnsType } from "@/components/common/ResponsiveTable";
import { CourierMark } from "@/components/common/CourierMark";
import { PageHeader } from "@/components/common/PageHeader";
import { Loading } from "@/components/common/Loading";
import { EmptyState } from "@/components/common/EmptyState";
import { useRateCard } from "@/queries/useDelhiveryRate";
import { formatCurrency, formatKeyword } from "@/lib/utils";
import type { RateCardCourier, WeightSlabItem } from "@/lib/ratesApi";

interface FlatRow {
  key: string;
  courierName: string;
  logo: string | null;
  mode: "air" | "surface";
  slabLabel: string;
  otherCharges: number;
  // codCharges/codPercent are now per-zone, surfaced as "<min> / <max>%"
  codSummary: string;
  additionalWeightSummary: string;
  additionalRateSummary: string;
  [zoneKey: string]: string | number | null | undefined;
}

function formatGrams(g: number): string {
  return g >= 1000 ? `${g / 1000} kg` : `${g} g`;
}

function formatSlab(slab: WeightSlabItem): string {
  if (slab.maxWeight === null) return `${formatGrams(slab.minWeight)}+`;
  return `${formatGrams(slab.minWeight)}–${formatGrams(slab.maxWeight)}`;
}

export function RateCardPage() {
  const { data, isLoading, isError, refetch } = useRateCard();
  const [shippingType, setShippingType] = useState<RateCardCourier["shippingType"]>("b2c");
  const [modeFilter, setModeFilter] = useState<"all" | "air" | "surface">("all");
  const [courierFilter, setCourierFilter] = useState<string>("all");
  const [slabIndex, setSlabIndex] = useState<number>(0);

  const pricing = data?.pricing ?? [];
  const catalogue = data?.couriers ?? [];
  const visibleCouriers = catalogue.filter(c => c.shippingType === shippingType &&
    (courierFilter === "all" || c.name === courierFilter));
  const bookableCount = visibleCouriers.filter(c =>
    c.pricingStatus === "rates_available" || c.pricingStatus === "quote_on_booking").length;

  // Filter by courier name (never the provider/aggregator).
  const courierNames = useMemo(
    () => [...new Set(catalogue.filter(c => c.shippingType === shippingType).map(c => c.name))].sort(),
    [catalogue, shippingType],
  );

  // Take the union of slabs across pricing docs (in practice all docs share slabs per plan).
  // The first doc wins; if it has no slabs we fall back to an empty array.
  const slabs = useMemo<WeightSlabItem[]>(() => {
    return pricing[0]?.weightSlabs ?? [];
  }, [pricing]);

  const safeSlabIndex = Math.min(slabIndex, Math.max(0, slabs.length - 1));

  // Collect all unique zones sorted by code
  const allZones = useMemo(() => {
    const map = new Map<string, { id: string; name: string; code: string }>();
    for (const p of pricing) {
      for (const zr of p.zoneRates) {
        if (!map.has(zr.zone.code)) map.set(zr.zone.code, zr.zone);
      }
    }
    return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [pricing]);

  // Flatten pricing into table rows for the currently-selected slab
  const rows = useMemo<FlatRow[]>(() => {
    return pricing
      .filter((p) => {
        if (modeFilter !== "all" && p.mode !== modeFilter) return false;
        if (courierFilter !== "all" && p.courier.name !== courierFilter) return false;
        return true;
      })
      .map((p) => {
        const slab = p.weightSlabs?.[safeSlabIndex];
        // COD now lives on each (zone, slab) cell. For the row summary we aggregate
        // COD across zones at the *currently-selected slab* only.
        const codCharges = p.zoneRates
          .map((zr) => zr.slabRates?.[safeSlabIndex]?.codCharges)
          .filter((v): v is number => typeof v === "number");
        const codPercents = p.zoneRates
          .map((zr) => zr.slabRates?.[safeSlabIndex]?.codPercent)
          .filter((v): v is number => typeof v === "number");
        const codChargeMin = codCharges.length ? Math.min(...codCharges) : 0;
        const codChargeMax = codCharges.length ? Math.max(...codCharges) : 0;
        const codPctMin = codPercents.length ? Math.min(...codPercents) : 0;
        const codPctMax = codPercents.length ? Math.max(...codPercents) : 0;
        const codSummary =
          codChargeMin === codChargeMax && codPctMin === codPctMax
            ? `${formatCurrency(codChargeMin)}${codPctMin > 0 ? ` + ${codPctMin}%` : ""}`
            : `${formatCurrency(codChargeMin)}–${formatCurrency(codChargeMax)} + ${codPctMin}–${codPctMax}%`;

        const summarizeAdditional = (display: (z: typeof p.zoneRates[number]) => string) => {
          const values = p.zoneRates.map(display);
          return new Set(values).size === 1 ? values[0] : p.zoneRates.map((z, i) => `${z.zone.code}: ${values[i]}`).join("; ");
        };
        const lastMaximum = p.weightSlabs[p.weightSlabs.length - 1]?.maxWeight;

        const row: FlatRow = {
          key: p.id,
          courierName: p.courier.name,
          logo: p.courier.logo ?? null,
          mode: p.mode,
          slabLabel: slab ? formatSlab(slab) : "—",
          otherCharges: p.otherCharges,
          codSummary,
          additionalWeightSummary: summarizeAdditional(z => z.additionalWeight != null ? `${formatGrams(z.additionalWeight)} after ${formatGrams(lastMaximum!)}` : "Not enabled"),
          additionalRateSummary: summarizeAdditional(z => z.additionalWeight != null ? `Fwd ${formatCurrency(z.additionalRate ?? 0)} / RTO ${formatCurrency(z.additionalRtoRate ?? 0)}` : "—"),
        };

        for (const zr of p.zoneRates) {
          const slabRate = zr.slabRates?.[safeSlabIndex];
          row[`fwd_${zr.zone.code}`] = slabRate?.forward ?? null;
          row[`rto_${zr.zone.code}`] = slabRate?.rto ?? null;
        }

        return row;
      });
  }, [pricing, modeFilter, courierFilter, safeSlabIndex]);

  // Build columns dynamically
  const columns = useMemo(() => {
    const cols: (ResponsiveColumnsType<FlatRow>[number] | ColumnGroupType<FlatRow>)[] = [
      {
        title: "Courier",
        dataIndex: "courierName",
        key: "courierName",
        width: 220,
        mobileTitle: true,
        sorter: (a: FlatRow, b: FlatRow) => a.courierName.localeCompare(b.courierName),
        render: (_: unknown, row: FlatRow) => (
          <div className="flex items-center gap-2.5">
            <CourierMark size="sm" name={row.courierName} logo={row.logo} />
            <div className="min-w-0">
              <div className="font-medium text-foreground truncate">{row.courierName}</div>
            </div>
          </div>
        ),
      },
      {
        title: "Mode",
        dataIndex: "mode",
        key: "mode",
        width: 100,
        render: (_: unknown, row: FlatRow) => (
          <Tag color={row.mode === "air" ? "blue" : "green"}>
            {row.mode === "air" ? "Air" : "Surface"}
          </Tag>
        ),
      },
      {
        title: "Slab",
        dataIndex: "slabLabel",
        key: "slabLabel",
        width: 120,
        render: (_: unknown, row: FlatRow) => (
          <span className="text-xs text-foreground">{row.slabLabel}</span>
        ),
      },
    ];

    // Zone columns — each zone gets a grouped column with Forward & RTO
    for (const zone of allZones) {
      const fwdKey = `fwd_${zone.code}`;
      const rtoKey = `rto_${zone.code}`;

      cols.push({
        title: (
          <Tooltip title={zone.name}>
            <span>{formatKeyword(zone.code)}</span>
          </Tooltip>
        ),
        key: zone.code,
        children: [
          {
            title: "Fwd",
            dataIndex: fwdKey,
            key: fwdKey,
            width: 90,
            align: "right" as const,
            sorter: (a: FlatRow, b: FlatRow) =>
              (Number(a[fwdKey]) || 0) - (Number(b[fwdKey]) || 0),
            render: (v: unknown) =>
              v != null ? (
                <span className="font-medium text-foreground">{formatCurrency(Number(v))}</span>
              ) : (
                <span className="text-muted">—</span>
              ),
          },
          {
            title: "RTO",
            dataIndex: rtoKey,
            key: rtoKey,
            width: 90,
            align: "right" as const,
            sorter: (a: FlatRow, b: FlatRow) =>
              (Number(a[rtoKey]) || 0) - (Number(b[rtoKey]) || 0),
            render: (v: unknown) =>
              v != null ? (
                <span className="text-muted">{formatCurrency(Number(v))}</span>
              ) : (
                <span className="text-muted">—</span>
              ),
          },
        ],
      } as ColumnGroupType<FlatRow>);
    }

    // Extra charges columns
    cols.push(
      {
        title: "Additional Weight", key: "additionalWeight", width: 180,
        render: (_: unknown, row: FlatRow) => <span className="text-xs">{row.additionalWeightSummary}</span>,
      },
      {
        title: "Additional Rate", key: "additionalRate", width: 240,
        render: (_: unknown, row: FlatRow) => <span className="text-xs">{row.additionalRateSummary}</span>,
      },
      {
        title: "COD (per zone)",
        dataIndex: "codSummary",
        key: "codSummary",
        width: 160,
        render: (_: unknown, row: FlatRow) => (
          <span className="text-xs text-foreground">{row.codSummary}</span>
        ),
      },
      {
        title: "Other",
        dataIndex: "otherCharges",
        key: "otherCharges",
        width: 90,
        align: "right" as const,
        sorter: (a: FlatRow, b: FlatRow) => a.otherCharges - b.otherCharges,
        render: (_: unknown, row: FlatRow) => formatCurrency(row.otherCharges),
      },
    );

    return cols as ResponsiveColumnsType<FlatRow>;
  }, [allZones]);

  if (isLoading) return <Loading tip="Loading rate card..." />;
  if (isError) return <Alert type="error" showIcon message="Unable to load your rate card"
    description="Please try again." action={<Button onClick={() => void refetch()}>Retry</Button>} />;

  const catalogueColumns: ResponsiveColumnsType<RateCardCourier> = [
    { title: "Courier", key: "name", mobileTitle: true,
      render: (_, courier) => <div className="flex items-center gap-2.5">
        <CourierMark size="sm" name={courier.name} logo={courier.logo} />
        <span className="font-medium text-foreground">{courier.name}
          <small className="block text-xs text-muted">Service {courier.serviceCode || courier.id.slice(0, 8).toUpperCase()}</small>
        </span>
      </div> },
    { title: "Pricing", key: "pricingStatus", width: 220,
      render: (_, courier) => <Tag color={courier.pricingStatus === "pricing_pending" ? "gold" :
        courier.pricingStatus === "quote_unavailable" ? "orange" : "cyan"}>
        {courier.pricingStatus === "rates_available" ? (courier.pricingMethod === "live" ? "Live rate at booking" : "Plan rates configured") :
          courier.pricingStatus === "quote_on_booking" ? "Quoted at booking" :
          courier.pricingStatus === "quote_unavailable" ? "Quote unavailable" : "Pricing pending"}
      </Tag> },
  ];

  return (
    <div>
      <PageHeader
        title="Rate Card"
        subtitle={`Your current pricing plan: ${formatKeyword(data?.plan ?? "basic")}`}
      />

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Segmented
          value={shippingType}
          onChange={value => { setShippingType(value as RateCardCourier["shippingType"]); setCourierFilter("all"); setModeFilter("all"); }}
          options={[{ label: "B2C", value: "b2c" }, { label: "B2B", value: "b2b" }, { label: "International", value: "international" }]}
        />
        <Select showSearch optionFilterProp="label"
          value={courierFilter} onChange={setCourierFilter} className="min-w-[220px]"
          options={[{ label: "All couriers", value: "all" }, ...courierNames.map(name => ({ label: name, value: name }))]}
        />
        <span className="ml-auto text-sm text-foreground">{visibleCouriers.length} listed · {bookableCount} priced for booking</span>
      </div>
      <p className="text-sm text-muted mb-4">
        Availability depends on the shipment and destination. Services with pricing pending or quotes unavailable cannot be booked.
        {shippingType === "international" && " Your final shipping price is shown when you request a quote."}
      </p>
      {visibleCouriers.length ? <ResponsiveTable<RateCardCourier>
        rowKey="id" columns={catalogueColumns} dataSource={visibleCouriers}
        pagination={{ defaultPageSize: 10, hideOnSinglePage: true }} size="middle"
      /> : <EmptyState description="No enabled couriers are available for this shipping type." />}

      {shippingType === "b2c" && pricing.length > 0 && <>
      <h2 className="text-lg font-semibold text-foreground mt-6 mb-3">Plan rates</h2>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Segmented
          value={modeFilter}
          onChange={(v) => setModeFilter(v as "all" | "air" | "surface")}
          options={[
            { label: "All", value: "all" },
            { label: "Air (Express)", value: "air" },
            { label: "Surface", value: "surface" },
          ]}
        />
        {slabs.length > 0 && (
          <Select
            value={safeSlabIndex}
            onChange={(v) => setSlabIndex(Number(v))}
            className="min-w-[180px]"
            options={slabs.map((s, i) => ({
              label: `Slab ${i + 1}: ${formatSlab(s)}`,
              value: i,
            }))}
          />
        )}
        <span className="text-sm text-muted ml-auto">
          {rows.length} courier{rows.length !== 1 ? "s" : ""}
        </span>
      </div>

      {rows.length === 0 ? (
        <EmptyState description="No pricing available for your plan yet." />
      ) : (
        <ResponsiveTable<FlatRow>
          columns={columns}
          dataSource={rows}
          pagination={false}
          scroll={{ x: "max-content" }}
          size="middle"
          bordered
          mobileCard={(row) => (
            <MobileRateCard row={row} zones={allZones} />
          )}
        />
      )}
      </>}
    </div>
  );
}

/** Mobile-friendly card for a single courier's rates */
function MobileRateCard({
  row,
  zones,
}: {
  row: FlatRow;
  zones: { id: string; name: string; code: string }[];
}) {
  return (
    <div className="rounded-xl border border-border-light bg-background-elevated p-3.5 space-y-2.5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <CourierMark name={row.courierName} logo={row.logo} />
          <div>
            <div className="font-medium text-foreground">{row.courierName}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Tag color={row.mode === "air" ? "blue" : "green"} className="!m-0">
            {row.mode === "air" ? "Air" : "Surface"}
          </Tag>
          <span className="text-xs text-muted">{row.slabLabel}</span>
        </div>
      </div>

      {/* Zone rates grid */}
      <div className="grid grid-cols-3 gap-2 text-xs">
        <div className="font-medium text-muted">Zone</div>
        <div className="font-medium text-muted text-right">Fwd</div>
        <div className="font-medium text-muted text-right">RTO</div>
        {zones.map((z) => {
          const fwd = row[`fwd_${z.code}`];
          const rto = row[`rto_${z.code}`];
          if (fwd == null && rto == null) return null;
          return (
            <div key={z.code} className="contents">
              <div className="text-foreground">{z.code}</div>
              <div className="text-right font-medium">{fwd != null ? formatCurrency(Number(fwd)) : "—"}</div>
              <div className="text-right text-muted">{rto != null ? formatCurrency(Number(rto)) : "—"}</div>
            </div>
          );
        })}
      </div>

      {/* Extra charges */}
      <div className="text-xs border-t border-border-light pt-2 space-y-1">
        <div>Additional Weight: {row.additionalWeightSummary}</div>
        <div>Additional Rate: {row.additionalRateSummary}</div>
      </div>
      <div className="flex items-center gap-4 text-xs pt-1 border-t border-border-light">
        <span className="text-muted">
          COD: <strong className="text-foreground">{row.codSummary}</strong>
        </span>
        <span className="text-muted">
          Other: <strong className="text-foreground">{formatCurrency(row.otherCharges)}</strong>
        </span>
      </div>
    </div>
  );
}
