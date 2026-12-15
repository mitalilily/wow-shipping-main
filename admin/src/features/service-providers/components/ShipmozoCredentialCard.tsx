import { providerLogos } from "@/lib/providerLogos";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Input, Switch } from "antd";
import { api } from "@/lib/api";
export default function ShipmozoCredentialCard({
  compact = false,
}: {
  compact?: boolean;
}) {
  const qc = useQueryClient();
  const [publicKey, setPublicKey] = useState(""),
    [privateKey, setPrivateKey] = useState("");
  const [enabled, setEnabled] = useState<boolean | null>(null);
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
        : (await api.post(`/service-providers/shipmozo/${kind}`, {})).data,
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
              src={providerLogos.shipmozo}
              alt=""
              className="h-7 w-24 object-contain bg-white rounded px-1"
            />
            Shipmozo · Courier credentials
          </h2>
          <p className="text-sm text-muted">
            One key pair for domestic, B2B and international APIs. Keys are
            encrypted and never returned. Leave both blank to keep the saved
            pair.
          </p>
        </div>
      )}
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
