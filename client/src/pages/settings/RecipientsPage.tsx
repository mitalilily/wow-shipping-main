import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, Input, Modal, Switch, Table, Tag } from "antd";
import { Plus, Pencil } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useDebounce } from "@/hooks/useDebounce";
type Row = Record<string, any>;
export default function RecipientsPage() {
  const { user } = useAuth(),
    cache = useQueryClient(),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(1),
    [editing, setEditing] = useState<Row | null | undefined>(),
    [busy, setBusy] = useState(false),
    [form] = Form.useForm();
  const query = useDebounce(search);
  const records = useQuery({
    queryKey: ["recipients", query, page],
    enabled: !user?.isDemo,
    queryFn: async () =>
      (
        await api.get("/operations/recipients", {
          params: { search: query, page },
        })
      ).data,
  });
  const open = (row: Row | null) => {
    form.resetFields();
    form.setFieldsValue(
      row
        ? {
            ...row,
            firstName: row.first_name,
            lastName: row.last_name,
            alternatePhone: row.alternate_phone,
            gstNumber: row.gst_number,
            isActive: row.is_active,
          }
        : { isActive: true, addresses: [{ country: "India" }] },
    );
    setEditing(row);
  };
  async function save() {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setBusy(true);
    try {
      if (editing)
        await api.put(`/operations/recipients/${editing.id}`, values);
      else await api.post("/operations/recipients", values);
      setEditing(undefined);
      void cache.invalidateQueries({ queryKey: ["recipients"] });
      toast.success("Recipient saved");
    } catch (e: any) {
      toast.error(e.response?.data?.error || "Unable to save recipient");
    } finally {
      setBusy(false);
    }
  }
  const required = [{ required: true, message: "This field is required" }];
  return (
    <div className="space-y-5">
      <div className="seller-page-heading">
        <h1>Recipients / Customers</h1>
        <Button
          type="primary"
          disabled={user?.isDemo}
          icon={<Plus size={15} />}
          onClick={() => open(null)}
        >
          Add Recipient
        </Button>
      </div>
      <p className="text-sm text-muted">
        Save delivery contacts and addresses for your shipments.
      </p>
      {user?.isDemo ? (
        <Alert
          type="info"
          message="Recipient management is available for regular seller accounts."
        />
      ) : (
        <>
          <Input.Search
            aria-label="Search recipients"
            placeholder="Search name, mobile or email"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {records.isError && (
            <Alert
              type="error"
              message="Unable to load recipients. Please retry."
              action={
                <Button onClick={() => void records.refetch()}>Retry</Button>
              }
            />
          )}
          <div className="bg-background-elevated border border-border-light rounded-xl p-4">
            <Table
              rowKey="id"
              loading={records.isFetching}
              dataSource={records.data?.rows ?? []}
              size="small"
              scroll={{ x: 700 }}
              columns={[
                {
                  title: "Name",
                  render: (_: unknown, r: Row) =>
                    `${r.first_name} ${r.last_name}`,
                },
                { title: "Mobile", dataIndex: "phone" },
                { title: "Email", dataIndex: "email" },
                {
                  title: "Addresses",
                  render: (_: unknown, r: Row) =>
                    r.addresses.map((a: Row, i: number) => (
                      <p key={i} className="text-xs">
                        {[a.addressLine1, a.city, a.pincode]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    )),
                },
                {
                  title: "Status",
                  render: (_: unknown, r: Row) => (
                    <Tag color={r.is_active ? "green" : "default"}>
                      {r.is_active ? "Active" : "Inactive"}
                    </Tag>
                  ),
                },
                {
                  title: "Action",
                  render: (_: unknown, r: Row) => (
                    <Button icon={<Pencil size={13} />} onClick={() => open(r)}>
                      Edit
                    </Button>
                  ),
                },
              ]}
              pagination={{
                current: page,
                total: records.data?.pagination.total ?? 0,
                pageSize: 25,
                showSizeChanger: false,
                onChange: setPage,
              }}
            />
          </div>
        </>
      )}
      <Modal
        open={editing !== undefined}
        title={editing ? "Edit Recipient" : "Add Recipient"}
        onCancel={() => setEditing(undefined)}
        onOk={save}
        confirmLoading={busy}
        width={680}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <div className="grid grid-cols-2 gap-x-4">
            {[
              ["firstName", "First Name", true],
              ["lastName", "Last Name", false],
              ["phone", "Mobile", true],
              ["alternatePhone", "Alternate Mobile", false],
              ["email", "Email", false],
              ["gstNumber", "GST Number", false],
            ].map(([key, label, needed]) => (
              <Form.Item
                key={String(key)}
                name={String(key)}
                label={String(label)}
                rules={needed ? required : []}
              >
                <Input maxLength={254} />
              </Form.Item>
            ))}
          </div>
          <Form.List name="addresses">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name }) => (
                  <div
                    key={key}
                    className="border border-border-light rounded-xl p-3 mb-3"
                  >
                    <div className="grid grid-cols-2 gap-x-3">
                      {[
                        "addressLine1",
                        "addressLine2",
                        "city",
                        "state",
                        "pincode",
                        "country",
                      ].map((field) => (
                        <Form.Item
                          key={field}
                          name={[name, field]}
                          label={
                            field === "addressLine1"
                              ? "Address"
                              : field === "addressLine2"
                                ? "Address Line 2"
                                : field
                          }
                          rules={field === "addressLine2" ? [] : required}
                        >
                          <Input maxLength={500} />
                        </Form.Item>
                      ))}
                    </div>
                    {fields.length > 1 && (
                      <Button onClick={() => remove(name)}>
                        Remove Address
                      </Button>
                    )}
                  </div>
                ))}
                {fields.length < 10 && (
                  <Button onClick={() => add({ country: "India" })}>
                    Add Another Address
                  </Button>
                )}
              </>
            )}
          </Form.List>
          <Form.Item
            className="mt-4"
            name="isActive"
            label="Active"
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
