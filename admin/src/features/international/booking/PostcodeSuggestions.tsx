// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export function PostcodeSuggestions({
  form,
  onSelect,
  setForm,
}: {
  form: any;
  onSelect: (row: any) => void;
  setForm: (update: (current: any) => any) => void;
}) {
  const [search, setSearch] = useState("");
  const [dismissed, setDismissed] = useState("");
  useEffect(() => {
    const timer = setTimeout(
      () => setSearch(String(form.postalCode || "").trim()),
      350,
    );
    return () => clearTimeout(timer);
  }, [form.postalCode]);
  const key = `${form.country}:${search}`;
  const result = useQuery({
    queryKey: ["international-postcode-suggestions", form.country, search],
    queryFn: async () =>
      (
        await api.get("/global-postcodes", {
          params: { country: form.country, search, limit: 6 },
        })
      ).data,
    enabled: !!form.country && search.length >= 2 && key !== dismissed,
    retry: false,
  });
  const lastAuto = useRef<{ city?: string; state?: string }>({});
  const previousPin = useRef(form.postalCode);
  const atPinChange = useRef<{ city?: string; state?: string }>({});
  useEffect(() => {
    if (previousPin.current !== form.postalCode) {
      previousPin.current = form.postalCode;
      atPinChange.current = { city: form.city, state: form.state };
    }
  }, [form.postalCode, form.city, form.state]);

  useEffect(() => {
    const normalize = (value: string) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!search || normalize(search) !== normalize(form.postalCode) || !result.data?.records) return;
    const exact = result.data.records.filter((row: any) => row.precision === "postcode" && normalize(row.postcode) === normalize(search));
    const places = new Map(exact.map((row: any) => [JSON.stringify([row.locality, row.region]), row]));
    if (places.size !== 1 || result.data.pagination?.total > result.data.records.length) return;
    const row: any = places.values().next().value;
    if (!row?.locality) return;
    const patch: Record<string, string> = {};
    if (!form.city || form.city === lastAuto.current.city || form.city === atPinChange.current.city) patch.city = row.locality;
    if (row.region && (!form.state || form.state === lastAuto.current.state || form.state === atPinChange.current.state)) patch.state = row.region;
    if (!Object.entries(patch).some(([key, value]) => form[key] !== value)) return;
    lastAuto.current = { ...lastAuto.current, ...patch };
    setForm((current: any) => {
      if (current.country !== form.country || normalize(current.postalCode) !== normalize(search)) return current;
      const safe: Record<string, string> = {};
      for (const [field, value] of Object.entries(patch)) {
        if (current[field] === form[field]) safe[field] = value;
      }
      return { ...current, ...safe };
    });
  }, [search, form.country, form.postalCode, form.city, form.state, result.data, setForm]);
  if (!form.country || search.length < 2 || key === dismissed) return null;
  return (
    <div className="wow-notice" aria-label="Postcode directory suggestions">
      {result.isFetching ? (
        <p role="status">Looking up address suggestions…</p>
      ) : (
        <>
          <p>
            Optional address suggestions ·{" "}
            <a
              href="https://www.geonames.org/"
              target="_blank"
              rel="noreferrer"
            >
              GeoNames
            </a>
            , CC BY 4.0. GB data © Royal Mail 2022. Courier coverage is checked
            separately.
          </p>
          {result.data?.records.map((row: any) => (
            <button
              key={JSON.stringify(row)}
              type="button"
              className="wow-secondary"
              onClick={() => {
                onSelect(row);
                setDismissed(`${form.country}:${row.postcode}`);
              }}
            >
              {row.postcode} · {row.locality}
              {row.region ? `, ${row.region}` : ""}
              {row.precision === "prefix"
                ? " · Partial postcode: complete it manually"
                : ""}
            </button>
          ))}
          {(result.error || !result.data?.records.length) && (
            <p>
              No directory match available. You can enter the address manually;
              this does not indicate that delivery is unavailable.
            </p>
          )}
        </>
      )}
      <button
        type="button"
        className="wow-text-button"
        onClick={() => setDismissed(key)}
      >
        Dismiss suggestions
      </button>
    </div>
  );
}
