import { providerLogos } from "@/lib/providerLogos";
import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Button, Input, Switch, Alert, Select, Table } from "antd";
const base = "/service-providers/m5c";
const blank = {
  accountCode: "",
  username: "",
  password: "",
  accessKey: "",
  enabled: false,
  makeDefault: false,
};
export default function M5cCredentialCard({
  compact = false,
  accountCode,
}: {
  compact?: boolean;
  accountCode?: string;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState(blank);
  const [result, setResult] = useState<any>();
  const [awb, setAwb] = useState("");
  const [manifest, setManifest] = useState({
    forwarder: "",
    network: "",
    toBranch: "",
    awbs: "",
  });
  const config = useQuery({
    queryKey: ["m5c-accounts"],
    queryFn: async () => (await api.get(base)).data,
  });
  const action = useMutation({
    mutationFn: async (kind: string) => {
      if (kind === "save") return (await api.put(base, form)).data;
      if (!form.accountCode) throw new Error("Select an account");
      if (kind === "tracking")
        return (
          await api.get(
            `${base}/${form.accountCode}/tracking/${encodeURIComponent(awb)}`,
          )
        ).data;
      if (kind === "manifest")
        return (
          await api.post(`${base}/${form.accountCode}/manifest`, {
            ...manifest,
            awbs: manifest.awbs.split(/[\s,]+/).filter(Boolean),
          })
        ).data;
      return (await api.post(`${base}/${form.accountCode}/check`)).data;
    },
    onSuccess: (data) => {
      setResult(data);
      setForm((f) => ({ ...f, password: "", accessKey: "" }));
      qc.invalidateQueries({ queryKey: ["m5c-accounts"] });
    },
  });
  useEffect(() => {
    if (!accountCode || !config.data) return;
    const account = config.data.accounts.find(
      (a: any) => a.accountCode === accountCode,
    );
    if (account)
      setForm({
        ...blank,
        ...account,
        makeDefault: config.data.defaultAccount === accountCode,
      });
  }, [accountCode, config.data]);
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
              src={providerLogos.m5c}
              alt=""
              className="h-7 w-24 object-contain bg-white rounded px-1"
            />
            M5C International · Courier credentials
          </h2>
          <p className="text-sm text-muted">
            Separate accounts share one integration. Secrets are encrypted and
            never returned to this page. Blank secrets retain saved values.
          </p>
        </div>
      )}
      {error && (
        <Alert
          type="error"
          message={error.response?.data?.error || error.message}
        />
      )}
      {!accountCode && (
        <Select
          aria-label="Saved M5C account"
          value={form.accountCode || undefined}
          placeholder="Choose an account or enter a new one below"
          className="w-full"
          options={(config.data?.accounts || []).map((a: any) => ({
            value: a.accountCode,
            label: `${a.accountCode}${config.data.defaultAccount === a.accountCode ? " · Default" : ""}`,
          }))}
          onChange={(code) => {
            const a = config.data.accounts.find(
              (a: any) => a.accountCode === code,
            );
            setForm({
              ...blank,
              ...a,
              makeDefault: config.data.defaultAccount === code,
            });
            setResult(undefined);
          }}
        />
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {(
          [
            ["accountCode", "Account code"],
            ["username", "Username"],
            ["password", "Password"],
            ["accessKey", "Access key"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="space-y-1">
            <span>{label}</span>
            {key === "password" || key === "accessKey" ? (
              <Input.Password
                autoComplete="new-password"
                value={form[key]}
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            ) : (
              <Input
                value={form[key]}
                autoComplete="off"
                onChange={(e) => setForm({ ...form, [key]: e.target.value })}
              />
            )}
          </label>
        ))}
      </div>
      <div className="flex gap-5 flex-wrap">
        <label>
          <Switch
            checked={form.enabled}
            onChange={(enabled) => setForm({ ...form, enabled })}
          />{" "}
          Enable account
        </label>
        <label>
          <Switch
            checked={form.makeDefault}
            onChange={(makeDefault) => setForm({ ...form, makeDefault })}
          />{" "}
          Default seller booking account
        </label>
      </div>
      <div className="flex gap-3">
        <Button
          type="primary"
          disabled={action.isPending}
          onClick={() => action.mutate("save")}
        >
          Save credentials
        </Button>
        <Button
          disabled={action.isPending || !form.accountCode}
          onClick={() => action.mutate("check")}
        >
          Authenticate & load services
        </Button>
      </div>
      {result?.saved && <Alert type="success" message="Credentials saved" />}
      {result?.authenticated && (
        <Alert
          type="success"
          message="Authentication and service discovery succeeded"
        />
      )}
      {result?.services && (
        <Table
          rowKey="code"
          size="small"
          dataSource={result.services}
          columns={[
            { title: "Code", dataIndex: "code" },
            { title: "Service", dataIndex: "name" },
            { title: "Sector", dataIndex: "sector" },
          ]}
          pagination={{ pageSize: 8 }}
        />
      )}
      <details>
        <summary className="cursor-pointer font-semibold">
          M5C tracking and manifests
        </summary>
        <div className="space-y-3 pt-4">
          <label>
            AWB
            <Input value={awb} onChange={(e) => setAwb(e.target.value)} />
          </label>
          <Button
            disabled={action.isPending || !awb}
            onClick={() => action.mutate("tracking")}
          >
            Get tracking
          </Button>
          {(["forwarder", "network", "toBranch", "awbs"] as const).map(
            (key) => (
              <label className="block" key={key}>
                {
                  {
                    forwarder: "Forwarder",
                    network: "Network",
                    toBranch: "Destination branch",
                    awbs: "AWBs (comma separated)",
                  }[key]
                }
                <Input
                  value={manifest[key]}
                  onChange={(e) =>
                    setManifest({ ...manifest, [key]: e.target.value })
                  }
                />
              </label>
            ),
          )}
          <Button
            disabled={action.isPending}
            onClick={() => {
              if (window.confirm("Create this live manifest with M5C?"))
                action.mutate("manifest");
            }}
          >
            Create live manifest
          </Button>
          {result?.trackDetails && (
            <Table
              rowKey="Awbno"
              dataSource={result.trackDetails}
              columns={[
                { title: "AWB", dataIndex: "Awbno" },
                { title: "Status", dataIndex: "Status" },
                { title: "Destination", dataIndex: "Destination" },
              ]}
            />
          )}{" "}
          {result?.shipmentDetails?.[0]?.ManifestNo && (
            <Alert
              type="success"
              message={`Manifest ${result.shipmentDetails[0].ManifestNo} created`}
            />
          )}
        </div>
      </details>
      <p className="text-xs text-muted">
        Only four authentication fields are needed. M5C bills shipments to the
        selected account; its published API provides no rate quote or
        cancellation endpoint.
      </p>
    </section>
  );
}
