// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { Field, Notice, errorMessage } from "./common";
export function ShipmozoStateField({
  form,
  setForm,
}: {
  form: any;
  setForm: (value: any) => void;
}) {
  const countries = useQuery({
    queryKey: ["shipmozo-countries"],
    queryFn: async () => (await api.get("/shipmozo/countries")).data.countries,
  });
  const country = countries.data?.find((c: any) =>
    [c.iso_code, c.country_code].some(
      (v) => String(v).toUpperCase() === form.country,
    ),
  );
  const states = useQuery({
    queryKey: ["shipmozo-states", country?.id],
    enabled: !!country?.id,
    queryFn: async () =>
      (await api.get(`/shipmozo/states/${country.id}`)).data.states,
  });
  useEffect(() => {
    if (!states.data?.length || !form.state) return;
    const match = states.data.find((s: any) =>
      [s.name, s.code, s.state_code].some(
        (v) => v && String(v).toLowerCase() === form.state.toLowerCase(),
      ),
    );
    if (match && String(match.id) !== String(form.shipmozo?.stateId))
      setForm((f: any) => ({
        ...f,
        shipmozo: { ...f.shipmozo, stateId: String(match.id) },
      }));
  }, [states.data, form.state, form.shipmozo?.stateId, setForm]);
  return (
    <Field label="State">
      <select
        value={form.shipmozo?.stateId || ""}
        disabled={states.isLoading || countries.isLoading}
        onChange={(e) => {
          const selected = states.data?.find(
            (s: any) => String(s.id) === e.target.value,
          );
          setForm((f: any) => ({
            ...f,
            state: selected?.name || "",
            shipmozo: { ...f.shipmozo, stateId: e.target.value },
          }));
        }}
      >
        <option value="">
          {states.isLoading || countries.isLoading
            ? "Loading states…"
            : "Select state"}
        </option>
        {states.data?.map((s: any) => (
          <option key={s.id} value={String(s.id)}>
            {s.name}
          </option>
        ))}
      </select>
      {(countries.error || states.error) && (
        <Notice error>{errorMessage(countries.error || states.error)}</Notice>
      )}
    </Field>
  );
}
