// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export function PostcodeSuggestions({
  form,
  onSelect,
}: {
  form: any;
  onSelect: (row: any) => void;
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
