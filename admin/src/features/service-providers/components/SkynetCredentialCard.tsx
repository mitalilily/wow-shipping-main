import { providerLogos } from "@/lib/providerLogos";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Switch, Table } from "antd";
import { api } from "@/lib/api";
const base = "/service-providers/skynet";
const blank = { email: "", password: "", customerCode: "", enabled: false, originCode: "" };
export default function SkynetCredentialCard({
  compact = false,
}: {
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState<any>();
  const [awb, setAwb] = useState("");
  const [quote, setQuote] = useState({
    originCode: "",
    country: "GB",
    shipmentType: "goods",
    weight: "1",
    bookingDate: new Date().toLocaleDateString("en-CA"),
  });
  const config = useQuery({
    queryKey: ["skynet-account"],
    queryFn: async () => (await api.get(base)).data,
  });
  const values = editing ? form : { ...blank, ...config.data, password: "" };
  const change = (key: string, value: string | boolean) => {
    setForm({ ...values, [key]: value });
    setEditing(true);
    setResult(undefined);
  };
  const action = useMutation({
    mutationFn: async (kind: string) => {
      if (kind === "save") return (await api.put(base, values)).data;
      if (kind === "tracking")
        return (await api.get(`${base}/tracking/${encodeURIComponent(awb)}`))
          .data;
      if (kind === "rates")
        return (
          await api.post(`${base}/rates`, {
            ...quote,
            packages: [
              {
                weight: Number(quote.weight),
                length: 1,
                breadth: 1,
                height: 1,
              },
            ],
          })
        ).data;
      return (await api.post(`${base}/check`)).data;
    },
    onSuccess: (data, kind) => {
      setResult(data);
      if (kind === "save") {
        setEditing(false);
        setForm(blank);
        qc.invalidateQueries({ queryKey: ["skynet-account"] });
      }
    },
  });
  const error: any = action.error || config.error;
  return (
    <section
      className={
        compact
          ? "space-y-4"
          : "bg-background-elevated border border-border-light rounded-xl p-5 mb-6 space-y-4"
      }
    >
      {!compact && (
        <div>
          <h2 className="text-lg font-bold flex items-center gap-3">
            <img
              src={providerLogos.skynet}
              alt=""
              className="h-7 w-24 object-contain bg-white rounded px-1"
            />
            SkyNet Worldwide Express · Courier credentials
          </h2>
          <p className="text-sm text-muted">
            Company 3 · Enter your SkyNet login and assigned customer code.
            Bearer tokens and customer ID are obtained automatically. Passwords
            are encrypted and never returned.
          </p>
        </div>
      )}
      {error && (
        <Alert
          type="error"
          message={error.response?.data?.error || error.message}
        />
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <label className="space-y-1">
          <span>Login email</span>
          <Input
            type="email"
            autoComplete="off"
            value={values.email}
            onChange={(e) => change("email", e.target.value)}
          />
        </label>
        <label className="space-y-1">
          <span>Password</span>
          <Input.Password
            autoComplete="new-password"
            value={values.password}
            placeholder={
              config.data?.configured
                ? "Leave blank to retain saved password"
                : "SkyNet password"
            }
            onChange={(e) => change("password", e.target.value)}
          />
        </label>
        <label className="space-y-1">
          <span>Customer code</span>
          <Input
            value={values.customerCode}
            autoComplete="off"
            placeholder="Your assigned SkyNet code"
            onChange={(e) => change("customerCode", e.target.value)}
          />
        </label>
      </div>
      <details>
        <summary className="cursor-pointer text-sm font-medium">Booking defaults</summary>
        <label className="block space-y-1 mt-3">
          <span>Carrier dispatch origin code</span>
          <Input value={values.originCode} placeholder="Carrier-confirmed origin hub code" onChange={e => change("originCode", e.target.value)} />
          <small className="text-muted">Configured once for live rating. Sellers do not enter internal hub or invoice-template codes.</small>
        </label>
      </details>
      <label className="inline-flex items-center gap-2">
        <Switch
          checked={values.enabled}
          onChange={(value) => change("enabled", value)}
        />{" "}
        Enable SkyNet integration
      </label>
      <div className="flex gap-3">
        <Button
          type="primary"
          loading={action.isPending && action.variables === "save"}
          disabled={action.isPending || config.isLoading}
          onClick={() => action.mutate("save")}
        >
          Save credentials
        </Button>
        <Button
          disabled={action.isPending || editing || !config.data?.configured}
          onClick={() => action.mutate("check")}
        >
          Test saved login
        </Button>
      </div>
      {result?.saved && (
        <Alert type="success" message="SkyNet credentials saved" />
      )}
      {result?.authenticated && (
        <Alert type="success" message="SkyNet authentication succeeded" />
      )}
      <details>
        <summary className="cursor-pointer font-semibold">
          Rate and tracking checks
        </summary>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
          <label>
            Origin hub code
            <Input
              value={quote.originCode}
              placeholder="Carrier-assigned code, e.g. DEL"
              onChange={(e) =>
                setQuote({ ...quote, originCode: e.target.value })
              }
            />
          </label>
          <label>
            Destination country code
            <Input
              value={quote.country}
              maxLength={2}
              onChange={(e) =>
                setQuote({ ...quote, country: e.target.value.toUpperCase() })
              }
            />
          </label>
          <label>
            Booking date
            <Input
              type="date"
              value={quote.bookingDate}
              onChange={(e) =>
                setQuote({ ...quote, bookingDate: e.target.value })
              }
            />
          </label>
          <label>
            Actual weight (kg)
            <Input
              type="number"
              min="0.001"
              value={quote.weight}
              onChange={(e) => setQuote({ ...quote, weight: e.target.value })}
            />
          </label>
          <label>
            Shipment type
            <select
              className="w-full border rounded p-2"
              value={quote.shipmentType}
              onChange={(e) =>
                setQuote({ ...quote, shipmentType: e.target.value })
              }
            >
              <option value="goods">Non-document goods</option>
              <option value="documents">Documents</option>
            </select>
          </label>
        </div>
        <Button
          className="mt-3"
          disabled={action.isPending || editing || !config.data?.enabled}
          onClick={() => action.mutate("rates")}
        >
          Check live rates
        </Button>
        {result?.rates && (
          <>
            <p>{result.message}</p>
            <Table
              rowKey="id"
              size="small"
              dataSource={result.rates}
              columns={[
                { title: "Service", dataIndex: "name" },
                { title: "Total (INR)", dataIndex: "total" },
                { title: "API service", dataIndex: "serviceCode" },
              ]}
            />
          </>
        )}
        <div className="flex gap-3 mt-4">
          <Input
            aria-label="SkyNet tracking number"
            value={awb}
            placeholder="Tracking number belonging to this account"
            onChange={(e) => setAwb(e.target.value)}
          />
          <Button
            disabled={
              action.isPending || editing || !awb || !config.data?.enabled
            }
            onClick={() => action.mutate("tracking")}
          >
            Track shipment
          </Button>
        </div>
        {result?.events && (
          <>
            <p>{result.status}</p>
            <Table
              rowKey={(_row, i) => String(i)}
              dataSource={result.events}
              columns={[
                { title: "Update", dataIndex: "title" },
                { title: "Location", dataIndex: "description" },
                { title: "Date", dataIndex: "occurred_at" },
              ]}
            />
          </>
        )}
      </details>
    </section>
  );
}
