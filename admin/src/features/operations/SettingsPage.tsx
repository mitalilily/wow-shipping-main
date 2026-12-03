import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Tabs,
  message,
} from "antd";
import { Plus, Save, Settings } from "lucide-react";
import { api } from "@/lib/api";
import PageHeader from "@/components/common/PageHeader";
type Kind = "general" | "labels" | "dimensions" | "status_mapping" | "whatsapp";
const labelFlags = [
  "showLogo",
  "hideCustomerMobile",
  "hideCustomerOrderBar",
  "hideGstNumber",
  "hidePickupAddress",
  "hideRtoAddress",
  "hideRtoName",
  "hidePickupMobile",
  "hideRtoMobile",
  "hidePickupName",
  "hideHsn",
  "hideSku",
  "hideQty",
  "hideTotalAmount",
  "hideOrderAmount",
  "hideProduct",
];
const title = (s: string) =>
  s
    .replace(/([A-Z])/g, " $1")
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
function SettingsForm({ kind }: { kind: Kind }) {
  const [form] = Form.useForm(),
    cache = useQueryClient(),
    [saving, setSaving] = useState(false),
    [provider, setProvider] = useState("");
  const query = useQuery({
    queryKey: ["operational-settings", kind],
    queryFn: async () => (await api.get(`/operational-settings/${kind}`)).data,
  });
  useEffect(() => {
    if (query.data) {
      form.resetFields();
      if (kind === "status_mapping") {
        const providers = query.data.value.providers ?? {};
        form.setFieldsValue({ providers });
        setProvider(Object.keys(query.data.effective ?? {})[0] ?? "");
      } else form.setFieldsValue(query.data.value);
    }
  }, [query.data, form, kind]);
  async function save() {
    try {
      await form.validateFields();
    } catch {
      return;
    }
    const values = form.getFieldsValue(true);
    setSaving(true);
    try {
      await api.put(`/operational-settings/${kind}`, values);
      void cache.invalidateQueries({
        queryKey: ["operational-settings", kind],
      });
      message.success("Settings saved");
    } catch (e: any) {
      message.error(e.response?.data?.error || "Unable to save settings");
    } finally {
      setSaving(false);
    }
  }
  const mappings =
    Form.useWatch(["providers", provider], { form, preserve: true }) ?? {};
  const [tag, setTag] = useState(""),
    [mapped, setMapped] = useState<string>("in_transit");
  return (
    <Card loading={query.isLoading} className="!rounded-xl">
      {query.isError ? (
        <Alert
          type="error"
          message="Unable to load settings"
          action={<Button onClick={() => void query.refetch()}>Retry</Button>}
        />
      ) : (
        <Form form={form} layout="vertical">
          {kind === "whatsapp" && (
            <>
              <Alert
                className="mb-4"
                type="info"
                message="Use your own Meta WhatsApp Business phone number ID, token, and approved templates. Messages follow each seller's notification preferences. Saving does not send a test message."
              />
              <div className="grid sm:grid-cols-2 gap-x-4">
                <Form.Item
                  name="enabled"
                  label="Enable WhatsApp Notifications"
                  valuePropName="checked"
                >
                  <Switch />
                </Form.Item>
                <Form.Item name="phoneNumberId" label="Phone Number ID">
                  <Input maxLength={40} />
                </Form.Item>
                <Form.Item name="apiVersion" label="Graph API Version">
                  <Input />
                </Form.Item>
                <Form.Item
                  name="accessToken"
                  label={
                    query.data?.value.hasToken
                      ? "Access Token (configured; leave blank to retain)"
                      : "Access Token"
                  }
                >
                  <Input.Password
                    autoComplete="new-password"
                    maxLength={4000}
                  />
                </Form.Item>
              </div>
              <Form.List name="templates">
                {(fields, { add, remove }) => (
                  <>
                    {fields.map(({ key, name }) => (
                      <div
                        key={key}
                        className="border border-border-light rounded-lg p-3 mb-3"
                      >
                        <div className="grid sm:grid-cols-2 gap-3">
                          <Form.Item
                            name={[name, "event"]}
                            label="Shipment Event"
                            rules={[{ required: true }]}
                          >
                            <Select
                              options={(query.data?.events ?? []).map(
                                (v: string) => ({ value: v, label: title(v) }),
                              )}
                            />
                          </Form.Item>
                          <Form.Item
                            name={[name, "name"]}
                            label="Approved Template Name"
                            rules={[{ required: true }]}
                          >
                            <Input />
                          </Form.Item>
                          <Form.Item name={[name, "language"]} label="Language">
                            <Input placeholder="en_US" />
                          </Form.Item>
                          <Form.Item
                            name={[name, "variables"]}
                            label="Body Variables (comma separated)"
                          >
                            <Input placeholder="orderId,awb,courier" />
                          </Form.Item>
                          <Form.Item
                            name={[name, "enabled"]}
                            label="Enabled"
                            valuePropName="checked"
                          >
                            <Switch />
                          </Form.Item>
                          <Button onClick={() => remove(name)}>
                            Remove Template
                          </Button>
                        </div>
                      </div>
                    ))}
                    <Button
                      onClick={() =>
                        add({
                          language: "en_US",
                          enabled: false,
                          variables: "",
                        })
                      }
                    >
                      Add Template
                    </Button>
                  </>
                )}
              </Form.List>
            </>
          )}
          {kind === "general" && (
            <>
              <p className="text-sm text-muted mb-4">
                Company details for operations and support.
              </p>
              <div className="grid sm:grid-cols-2 gap-x-5">
                {[
                  "companyName",
                  "email",
                  "phone",
                  "website",
                  "gstin",
                  "address",
                ].map((key) => (
                  <Form.Item
                    key={key}
                    name={key}
                    label={title(key)}
                    rules={key === "companyName" ? [{ required: true }] : []}
                  >
                    <Input maxLength={key === "address" ? 1000 : 254} />
                  </Form.Item>
                ))}
              </div>
            </>
          )}
          {kind === "labels" && (
            <>
              <Alert
                className="mb-5"
                type="info"
                message="Default preferences apply to new sellers. Existing seller label preferences take precedence."
              />
              <div className="grid sm:grid-cols-2 gap-x-5">
                {labelFlags.map((key) => (
                  <Form.Item
                    key={key}
                    name={key}
                    label={title(key)}
                    valuePropName="checked"
                  >
                    <Switch />
                  </Form.Item>
                ))}
              </div>
            </>
          )}
          {kind === "dimensions" && (
            <>
              <p className="text-sm text-muted mb-4">
                Default package sizes offered when a seller has no personal
                defaults. Weight is in grams; sizes are in centimetres.
              </p>
              <Form.List name="rows">
                {(fields, { add, remove }) => (
                  <>
                    {fields.map(({ key, name }) => (
                      <div
                        className="grid grid-cols-2 sm:grid-cols-6 gap-3 border-b border-border-light mb-3"
                        key={key}
                      >
                        {["weight", "length", "breadth", "height"].map(
                          (field) => (
                            <Form.Item
                              key={field}
                              name={[name, field]}
                              label={title(field)}
                              rules={[{ required: true }]}
                            >
                              <InputNumber
                                min={0.01}
                                max={1000000}
                                className="!w-full"
                              />
                            </Form.Item>
                          ),
                        )}
                        <Form.Item
                          name={[name, "isActive"]}
                          label="Active"
                          valuePropName="checked"
                        >
                          <Switch />
                        </Form.Item>
                        <Button className="mt-7" onClick={() => remove(name)}>
                          Remove
                        </Button>
                      </div>
                    ))}
                    <Button
                      icon={<Plus size={14} />}
                      onClick={() => add({ isActive: true })}
                    >
                      Add Weight Dimension
                    </Button>
                  </>
                )}
              </Form.List>
            </>
          )}
          {kind === "status_mapping" && (
            <>
              <Alert
                className="mb-4"
                type="info"
                message="Provider-specific overrides are applied to new tracking updates. Existing shipment history is retained. Clear an override to restore the original mapping."
              />
              <Select
                aria-label="Courier provider"
                className="w-64 mb-5"
                value={provider}
                options={Object.keys(query.data?.effective ?? {}).map(
                  (value) => ({ value, label: title(value) }),
                )}
                onChange={setProvider}
              />
              <div className="space-y-2 mb-4">
                {Object.entries(query.data?.effective?.[provider] ?? {}).map(
                  ([key, value]) => (
                    <div
                      key={key}
                      className="grid grid-cols-2 gap-4 border-b border-border-light py-2"
                    >
                      <span className="text-sm break-all">{key}</span>
                      <Select
                        aria-label={`Map ${key}`}
                        value={String(mappings[key] ?? value)}
                        options={(query.data?.statuses ?? []).map(
                          (s: string) => ({ value: s, label: title(s) }),
                        )}
                        onChange={(v) =>
                          form.setFieldValue(["providers", provider], {
                            ...mappings,
                            [key]: v,
                          })
                        }
                      />
                    </div>
                  ),
                )}
              </div>
              <Space wrap>
                <Input
                  placeholder="Courier status to add"
                  aria-label="New courier status"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                />
                <Select
                  value={mapped}
                  className="w-44"
                  options={(query.data?.statuses ?? []).map(
                    (value: string) => ({ value, label: title(value) }),
                  )}
                  onChange={setMapped}
                />
                <Button
                  onClick={() => {
                    if (tag.trim()) {
                      form.setFieldValue(["providers", provider], {
                        ...mappings,
                        [tag.trim()]: mapped,
                      });
                      setTag("");
                    }
                  }}
                >
                  Add Mapping
                </Button>
              </Space>
              {Object.keys(mappings).length > 0 && (
                <div className="my-4">
                  <strong>Overrides</strong>
                  {Object.entries(mappings).map(([key, value]) => (
                    <div key={key} className="flex gap-4 py-2 text-sm">
                      <span>
                        {key} → {String(value)}
                      </span>
                      <Button
                        size="small"
                        onClick={() => {
                          const next = { ...mappings };
                          delete next[key];
                          form.setFieldValue(["providers", provider], next);
                        }}
                      >
                        Clear Override
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          <Button
            className="mt-5"
            type="primary"
            icon={<Save size={14} />}
            onClick={save}
            loading={saving}
          >
            Save Settings
          </Button>
        </Form>
      )}
    </Card>
  );
}
export default function OperationalSettingsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Settings}
        title="Operational Settings"
        subtitle="Manage platform defaults using WOW's existing seller preferences and tracking flow"
      />
      <Tabs
        destroyInactiveTabPane
        items={(
          [
            { key: "general", label: "General Settings" },
            { key: "labels", label: "Label Preferences" },
            { key: "dimensions", label: "Default Weight Dimensions" },
            { key: "status_mapping", label: "Status Mapping" },
            { key: "whatsapp", label: "WhatsApp Settings" },
          ] as const
        ).map((i) => ({ ...i, children: <SettingsForm kind={i.key} /> }))}
      />
    </div>
  );
}
