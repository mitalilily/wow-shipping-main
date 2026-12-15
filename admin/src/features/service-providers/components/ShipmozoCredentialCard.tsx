import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Switch, Select } from "antd";
import { api } from "@/lib/api";
export default function ShipmozoCredentialCard() {
  const qc = useQueryClient();
  const [publicKey, setPublicKey] = useState(""),
    [privateKey, setPrivateKey] = useState("");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [lane, setLane] = useState({
    origin: "122001",
    destination: "110001",
    weight: "500",
    packageType: "SPS",
  });
  const [result, setResult] = useState<any>();
  const config = useQuery({
    queryKey: ["shipmozo-account"],
    queryFn: async () => (await api.get("/service-providers/shipmozo")).data,
  });
  const action = useMutation({
    mutationFn: async (kind: string) =>
      kind === "save"
        ? (
            await api.put("/service-providers/shipmozo", {
              publicKey,
              privateKey,
              enabled: enabled ?? config.data?.enabled ?? false,
            })
          ).data
        : (
            await api.post(
              `/service-providers/shipmozo/${kind}`,
              kind === "load-couriers" ? lane : {},
            )
          ).data,
    onSuccess: (data, kind) => {
      setResult(data);
      if (kind === "save") {
        setPublicKey("");
        setPrivateKey("");
        setEnabled(null);
      }
      qc.invalidateQueries({ queryKey: ["shipmozo-account"] });
      qc.invalidateQueries({ queryKey: ["service-providers"] });
      qc.invalidateQueries({ queryKey: ["couriers"] });
    },
  });
  const error: any = config.error || action.error;
  return (
    <section className="bg-background-elevated border border-border-light rounded-xl p-5 mb-6 space-y-4">
      <div>
        <h2 className="text-lg font-bold">Shipmozo · Courier credentials</h2>
        <p className="text-sm text-muted">
          One key pair for domestic, B2B and international APIs. Keys are
          encrypted and never returned. Leave both blank to keep the saved pair.
        </p>
      </div>
      {error && (
        <Alert
          type="error"
          message={error.response?.data?.error || error.message}
        />
      )}
      <div className="grid md:grid-cols-2 gap-4">
        <label>
          Public key
          <Input.Password
            autoComplete="new-password"
            value={publicKey}
            onChange={(e) => setPublicKey(e.target.value)}
            placeholder={
              config.data?.configured ? "Saved securely" : "Enter public key"
            }
          />
        </label>
        <label>
          Private key
          <Input.Password
            autoComplete="new-password"
            value={privateKey}
            onChange={(e) => setPrivateKey(e.target.value)}
            placeholder={
              config.data?.configured ? "Saved securely" : "Enter private key"
            }
          />
        </label>
      </div>
      <label className="flex gap-2 items-center">
        <Switch
          checked={enabled ?? config.data?.enabled ?? false}
          onChange={setEnabled}
        />
        Enable Shipmozo
      </label>
      <div className="flex flex-wrap gap-3">
        <Button
          type="primary"
          loading={action.isPending && action.variables === "save"}
          disabled={config.isLoading || action.isPending}
          onClick={() => action.mutate("save")}
        >
          Save credentials
        </Button>
        <Button
          disabled={!config.data?.configured || action.isPending}
          loading={action.isPending && action.variables === "check"}
          onClick={() => action.mutate("check")}
        >
          Test connection
        </Button>
      </div>
      <div className="border-t border-border-light pt-4 space-y-3">
        <p className="font-semibold text-sm">Load available courier services</p>
        <p className="text-xs text-muted">
          Returns the services available for this lane and package type. Manage
          seller prices and plans in your existing rate cards.
        </p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {(["origin", "destination", "weight"] as const).map((key) => (
            <label key={key} className="text-xs">
              {key === "origin"
                ? "Pickup PIN"
                : key === "destination"
                  ? "Delivery PIN"
                  : "Weight (g)"}
              <Input
                value={lane[key]}
                onChange={(e) => setLane({ ...lane, [key]: e.target.value })}
              />
            </label>
          ))}
          <label className="text-xs">
            Package type
            <Select
              className="w-full"
              value={lane.packageType}
              options={[
                { value: "SPS", label: "Single parcel" },
                { value: "B2B", label: "B2B freight" },
              ]}
              onChange={(packageType) => setLane({ ...lane, packageType })}
            />
          </label>
        </div>
        <Button
          loading={action.isPending && action.variables === "load-couriers"}
          disabled={!config.data?.enabled || action.isPending}
          onClick={() => action.mutate("load-couriers")}
        >
          Load couriers
        </Button>
      </div>
      {result && (
        <Alert
          type="success"
          message={
            result.authenticated
              ? `Connected · ${result.warehouses} warehouses`
              : result.loaded !== undefined
                ? `${result.loaded} services loaded. Configure applicable rates and plans in Rate Card.`
                : "Credentials saved"
          }
        />
      )}
    </section>
  );
}
