import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, InputNumber, Switch } from "antd";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
export default function PackageDefaultsPage() {
  const { user } = useAuth(),
    [form] = Form.useForm(),
    cache = useQueryClient(),
    [saving, setSaving] = useState(false);
  const query = useQuery({
    queryKey: ["package-defaults"],
    enabled: !user?.isDemo,
    queryFn: async () => (await api.get("/package-defaults")).data,
  });
  useEffect(() => {
    if (query.data) form.setFieldsValue(query.data);
  }, [query.data, form]);
  async function save() {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      await api.put("/package-defaults", values);
      void cache.invalidateQueries({ queryKey: ["package-defaults"] });
      toast.success("Package defaults saved");
    } catch (e: any) {
      toast.error(e.response?.data?.error || "Unable to save defaults");
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="space-y-5">
      <div className="seller-page-heading">
        <h1>Weight Dimensions</h1>
      </div>
      <p className="text-sm text-muted">
        Save package sizes for common weight slabs. Weight is in grams;
        dimensions are in centimetres.
      </p>
      {user?.isDemo ? (
        <Alert
          type="info"
          message="Personal weight defaults are available for regular seller accounts."
        />
      ) : query.isError ? (
        <Alert
          type="error"
          message="Unable to load package defaults"
          action={<Button onClick={() => void query.refetch()}>Retry</Button>}
        />
      ) : (
        <div className="p-5 bg-background-elevated border border-border-light rounded-xl">
          <Form form={form} layout="vertical">
            <Form.List name="rows">
              {(fields, { add, remove }) => (
                <>
                  {fields.map(({ key, name }) => (
                    <div
                      key={key}
                      className="grid grid-cols-2 sm:grid-cols-6 gap-3 border-b border-border-light pb-2 mb-3"
                    >
                      {["weight", "length", "breadth", "height"].map(
                        (field) => (
                          <Form.Item
                            key={field}
                            name={[name, field]}
                            label={field}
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
                  <Button onClick={() => add({ isActive: true })}>
                    Add Weight Dimension
                  </Button>
                </>
              )}
            </Form.List>
            <Button
              type="primary"
              className="mt-4"
              loading={saving}
              onClick={save}
            >
              Save Defaults
            </Button>
          </Form>
        </div>
      )}
    </div>
  );
}
