import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  message,
} from "antd";
import {
  BookUser,
  Building2,
  Truck,
  Mail,
  Wallet,
  Plus,
  RefreshCw,
  Pencil,
  Trash2,
  Columns3,
  Search,
  ArrowLeft,
} from "lucide-react";
import dayjs from "dayjs";
import { api } from "@/lib/api";
import { useCan } from "@/contexts/AuthContext";
import { useUsers } from "@/features/users/queries";
import { useDebounce } from "@/hooks/useDebounce";
import { formatCurrency, formatDate } from "@/lib/utils";
import { RechargeReceipt } from "./RechargeReceipt";

type Resource =
  | "recipients"
  | "warehouses"
  | "pickups"
  | "enquiries"
  | "recharges";
type Row = Record<string, any> & { id: string };
const config = {
  recipients: {
    title: "Recipient/Customer",
    icon: BookUser,
    subtitle:
      "Maintain delivery contacts and reusable addresses for each seller",
    create: "Create Client",
  },
  warehouses: {
    title: "Warehouse",
    icon: Building2,
    subtitle: "Manage the pickup locations used by your sellers and shipments",
    create: "Create Warehouse",
  },
  pickups: {
    title: "Pickup Request",
    icon: Truck,
    subtitle:
      "Schedule collections for booked shipments at a seller's warehouse",
    create: "Create Pickup",
  },
  enquiries: {
    title: "Contact Form Details",
    icon: Mail,
    subtitle: "Review messages submitted through the WOW contact form",
    create: "",
  },
  recharges: {
    title: "Recharge Requests",
    icon: Wallet,
    subtitle: "Review UPI and bank transfer receipts before crediting seller wallets",
    create: "Add Request",
  },
};
const states: Record<Resource, string[]> = {
  recipients: ["active", "inactive"],
  warehouses: ["active", "inactive"],
  pickups: [
    "open",
    "processing",
    "requested",
    "partial",
    "completed",
    "cancelled",
  ],
  enquiries: ["pending", "accepted", "rejected"],
  recharges: ["pending", "paid", "rejected", "cancelled"],
};
const errorMessage = (error: any) =>
  error?.response?.data?.error ||
  error?.response?.data?.message ||
  error.message ||
  "Unable to save changes";
const label = (value: string) =>
  value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
function Status({ value }: { value: string }) {
  return (
    <Tag
      color={
        ["paid", "accepted", "completed", "requested", "active"].includes(value)
          ? "green"
          : ["rejected", "cancelled", "partial", "inactive"].includes(value)
            ? "orange"
            : "blue"
      }
    >
      {label(value)}
    </Tag>
  );
}

export default function OperationsPage({ resource }: { resource: Resource }) {
  const [params, setParams] = useSearchParams();
  const creating = params.has("create"),
    editId = params.get("edit"),
    isForm = creating || !!editId;
  const [hiddenColumns, setHiddenColumns] = useState<string[]>([]),
    [columnMenu, setColumnMenu] = useState(false);
  const c = config[resource],
    cache = useQueryClient();
  const [search, setSearch] = useState(""),
    [status, setStatus] = useState<string>(),
    [seller, setSeller] = useState<string>(),
    [page, setPage] = useState(1);
  const [dates, setDates] = useState<[string, string] | null>(null),
    [editing, setEditing] = useState<Row | null | undefined>(),
    [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const [receipt, setReceipt] = useState<File>();
  const selectedSeller = Form.useWatch("userId", form),
    warehouse = Form.useWatch("warehouseId", form),
    courier = Form.useWatch("courierId", form),
    decision = Form.useWatch("status", form);
  const debounced = useDebounce(search);
  const canProfile = useCan("seller.update_profile"),
    canPickup = useCan("order.update_status"),
    canWallet = useCan("wallet.adjust");
  const canEdit =
    resource === "recharges"
      ? canWallet
      : resource === "pickups"
        ? canPickup
        : resource === "enquiries"
          ? true
          : canProfile;
  const { data: users } = useUsers({ limit: 500 });
  const { data, isFetching, error } = useQuery({
    queryKey: ["operations", resource, debounced, status, seller, page, dates],
    queryFn: async () =>
      (
        await api.get(`/operations/${resource}`, {
          params: {
            search: debounced,
            status,
            userId: seller,
            page,
            limit: 25,
            from: dates?.[0],
            to: dates?.[1],
          },
        })
      ).data,
  });
  const options = useQuery({
    queryKey: ["pickup-options", selectedSeller],
    enabled:
      resource === "pickups" && editing !== undefined && !!selectedSeller,
    queryFn: async () =>
      (
        await api.get("/operations/pickups/options", {
          params: { userId: selectedSeller },
        })
      ).data,
  });
  const record = useQuery({
    queryKey: ["operations-record", resource, editId],
    enabled: !!editId,
    queryFn: async () =>
      (await api.get(`/operations/${resource}/${editId}`)).data.row,
  });
  useEffect(() => {
    if (creating) populate(null);
    else if (record.data) populate(record.data);
    else if (!editId) setEditing(undefined);
  }, [creating, editId, record.data]);
  function open(row: Row | null) {
    setParams(row ? { edit: row.id } : { create: "1" });
  }
  function populate(row: Row | null) {
    form.resetFields();
    setReceipt(undefined);
    setEditing(row);
    if (!row) {
      form.setFieldsValue({
        userId: seller,
        isActive: true,
        addresses: [{ country: "India" }],
        country: "India",
        pickupTime: "12:00",
        packageCount: 1,
        paymentMethod: "bank",
      });
      return;
    }
    form.setFieldsValue({
      ...row,
      userId: row.user_id,
      firstName: row.first_name,
      lastName: row.last_name,
      alternatePhone: row.alternate_phone,
      gstNumber: row.gst_number,
      contactName: row.contact_name,
      companyName: row.company_name,
      addressLine1: row.address_line_1,
      addressLine2: row.address_line_2,
      isActive: row.is_active,
      reviewNote: row.review_note,
      status: resource === "recharges" && row.status === "pending" ? undefined : row.status,
    });
  }
  async function save() {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    if (resource === "recharges" && !editing && !receipt) {
      message.error("Attach the payment receipt");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...values,
        ...(values.pickupDate
          ? { pickupDate: values.pickupDate.format("YYYY-MM-DD") }
          : {}),
      };
      let response;
      if (resource === "recharges" && !editing && receipt) {
        const data = new FormData();
        for (const key of ["userId", "amount", "reference", "paymentMethod", "notes"])
          if (payload[key] != null) data.append(key, String(payload[key]));
        data.append("receipt", receipt);
        response = await api.post("/operations/recharges", data, { headers: { "Content-Type": "multipart/form-data" } });
      } else {
        response = editing
          ? await api.put(`/operations/${resource}/${editing.id}`, payload)
          : await api.post(`/operations/${resource}`, payload);
      }
      const failed = response.data.row?.providerSync?.filter(
        (r: any) => !r.success,
      );
      if (failed?.length)
        message.warning(
          "Warehouse saved. A courier rejected registration; review the address before booking.",
        );
      else message.success(resource === "recharges"
        ? payload.status === "paid" ? "Recharge approved and wallet credited"
          : payload.status === "rejected" ? "Recharge rejected" : "Recharge request submitted"
        : "Changes saved");
      setEditing(undefined);
      setParams({});
      void cache.invalidateQueries({ queryKey: ["operations"] });
      void cache.invalidateQueries({ queryKey: ["operations-record", resource] });
      void cache.invalidateQueries({ queryKey: ["pickup-options"] });
      if (resource === "recharges") void cache.invalidateQueries({ queryKey: ["wallets"] });
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  async function pickupAction(row: Row, status: string, reviewNote?: string) {
    setSaving(true);
    try {
      if (status === "dispatch")
        await api.post(`/operations/pickups/${row.id}/dispatch`);
      else
        await api.put(`/operations/pickups/${row.id}`, { status, reviewNote });
      message.success("Pickup updated");
      void cache.invalidateQueries({ queryKey: ["operations"] });
    } catch (error) {
      message.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  const columns: any[] = [
    {
      title: "#",
      key: "number",
      render: (_: unknown, __: Row, i: number) => (page - 1) * 25 + i + 1,
    },
    {
      title: "Seller",
      dataIndex: "seller_name",
      render: (value: string) => value || "—",
      hidden: resource === "enquiries",
    },
  ];
  if (resource === "recipients")
    columns.push(
      {
        title: "Client Name",
        render: (_: unknown, r: Row) => `${r.first_name} ${r.last_name}`,
      },
      { title: "Mobile", dataIndex: "phone" },
      { title: "Email", dataIndex: "email" },
      {
        title: "Addresses",
        render: (_: unknown, r: Row) => (
          <div className="max-w-xs text-xs">
            {r.addresses?.map((a: any, i: number) => (
              <p key={i}>
                {[a.addressLine1, a.addressLine2, a.city, a.state, a.pincode]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            ))}
          </div>
        ),
      },
    );
  if (resource === "warehouses")
    columns.push(
      { title: "Warehouse", dataIndex: "nickname" },
      { title: "Company Name", dataIndex: "company_name" },
      { title: "Contact Person", dataIndex: "contact_name" },
      { title: "Mobile", dataIndex: "phone" },
      {
        title: "Address",
        render: (_: unknown, r: Row) => (
          <span className="text-xs">
            {[r.address_line_1, r.city, r.state, r.pincode]
              .filter(Boolean)
              .join(", ")}
          </span>
        ),
      },
    );
  if (resource === "pickups")
    columns.push(
      { title: "Request", dataIndex: "reference" },
      { title: "Courier", dataIndex: "courier_name" },
      { title: "Warehouse", dataIndex: "warehouse_name" },
      { title: "Packages", dataIndex: "package_count" },
      {
        title: "Pickup",
        render: (_: unknown, r: Row) =>
          `${String(r.pickup_date).slice(0, 10)} ${r.pickup_time}`,
      },
    );
  if (resource === "enquiries")
    columns.push(
      { title: "Name", dataIndex: "name" },
      { title: "Email", dataIndex: "email" },
      { title: "Mobile", dataIndex: "phone" },
      { title: "Company", dataIndex: "company" },
      { title: "Monthly Volume", dataIndex: "monthly_volume" },
      { title: "Business Model", dataIndex: "business_model" },
      { title: "Subject", dataIndex: "subject" },
    );
  if (resource === "recharges")
    columns.push(
      {
        title: "Amount",
        dataIndex: "amount",
        render: (value: string) => formatCurrency(Number(value)),
      },
      { title: "UTR / Reference", dataIndex: "reference" },
      { title: "Mode", render: (_: unknown, r: Row) => r.payment_method === "upi" ? "UPI QR" : "Bank transfer" },
      { title: "Receipt", render: (_: unknown, r: Row) => r.has_receipt ? "Attached" : "—" },
      { title: "Review note", dataIndex: "review_note" },
    );
  columns.push(
    {
      title: "Status",
      render: (_: unknown, r: Row) => (
        <Status value={r.status ?? (r.is_active ? "active" : "inactive")} />
      ),
    },
    { title: "Created", dataIndex: "created_at", render: formatDate },
    {
      title: "Action",
      render: (_: unknown, r: Row) =>
        resource === "pickups" ? (
          <Space wrap>
            {canEdit && r.status === "open" && (
              <Button
                size="small"
                loading={saving}
                onClick={() =>
                  Modal.confirm({
                    title: "Send this pickup to the courier?",
                    content:
                      "This submits the selected booked shipments to the configured carrier. Verify the warehouse, date and time first.",
                    onOk: () => pickupAction(r, "dispatch"),
                  })
                }
              >
                Submit to courier
              </Button>
            )}
            {canEdit && ["open", "failed", "requested"].includes(r.status) && (
              <Button
                size="small"
                loading={saving}
                onClick={() =>
                  pickupAction(
                    r,
                    r.status === "requested" ? "completed" : "cancelled",
                  )
                }
              >
                {r.status === "requested" ? "Complete" : "Cancel"}
              </Button>
            )}
            {canEdit && r.status === "partial" && (
              <Button
                size="small"
                onClick={() => {
                  let note = "";
                  Modal.confirm({
                    title: "Resolve carrier review",
                    content: (
                      <>
                        <p>
                          Confirm the carrier outcome before closing this
                          request.
                        </p>
                        <Input.TextArea
                          aria-label="Carrier review note"
                          placeholder="Record the verified carrier outcome"
                          onChange={(e) => (note = e.target.value)}
                        />
                      </>
                    ),
                    okText: "Mark Complete",
                    onOk: async () => {
                      if (!note.trim())
                        throw new Error("A carrier review note is required");
                      await pickupAction(r, "completed", note);
                    },
                  });
                }}
              >
                Resolve Review
              </Button>
            )}
            <Button
              size="small"
              onClick={() =>
                Modal.info({
                  title: r.reference,
                  content: (
                    <pre className="whitespace-pre-wrap text-xs">
                      {JSON.stringify(r.result, null, 2)}
                    </pre>
                  ),
                })
              }
            >
              Details
            </Button>
          </Space>
        ) : (
          <Space>
            <Button
              size="small"
              icon={<Pencil size={12} />}
              onClick={() => open(r)}
            >
              {canEdit && (resource !== "recharges" || r.status === "pending")
                ? resource === "recharges" ? "Review" : "Edit"
                : "View"}
            </Button>
            {resource === "recipients" && canEdit && (
              <Button
                aria-label="Delete recipient"
                icon={<Trash2 size={14} />}
                onClick={() =>
                  Modal.confirm({
                    title: "Delete this recipient?",
                    content:
                      "The contact will be removed from saved recipient searches.",
                    okText: "Delete",
                    okButtonProps: { danger: true },
                    onOk: async () => {
                      await api.delete(`/operations/recipients/${r.id}`);
                      await cache.invalidateQueries({
                        queryKey: ["operations"],
                      });
                    },
                  })
                }
              />
            )}
          </Space>
        ),
    },
  );
  const sellerOptions = (users?.users ?? []).map((u) => ({
    value: u.id,
    label: `${u.sellerCode ?? ""} ${u.businessName || u.name || u.email || u.id}`,
  }));
  const required = [{ required: true, message: "This field is required" }];
  const field = (
    name: string,
    title: string,
    optional = false,
    type = "text",
  ) => (
    <Form.Item name={name} label={title} rules={optional ? [] : required}>
      <Input type={type} maxLength={type === "email" ? 254 : 500} />
    </Form.Item>
  );
  const visibleColumns = columns.filter(
    (col) => !col.hidden && !hiddenColumns.includes(String(col.title)),
  );
  return (
    <div>
      {error && (
        <Alert
          type="error"
          showIcon
          message={errorMessage(error)}
          className="mb-4"
        />
      )}
      {!isForm ? (
        <section className="portal-panel">
          <div className="portal-toolbar">
            {resource !== "enquiries" && (
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                aria-label="Filter by client"
                placeholder="All Clients"
                value={seller}
                options={sellerOptions}
                onChange={(v) => {
                  setSeller(v);
                  setPage(1);
                }}
                style={{ minWidth: 180 }}
              />
            )}
            {!["recipients", "warehouses"].includes(resource) && (
              <>
                <Select
                  allowClear
                  aria-label="Filter by status"
                  placeholder="Status: All"
                  value={status}
                  options={states[resource].map((value) => ({
                    value,
                    label: label(value),
                  }))}
                  onChange={(v) => {
                    setStatus(v);
                    setPage(1);
                  }}
                  style={{ minWidth: 150 }}
                />
                <DatePicker.RangePicker
                  onChange={(_, v) => {
                    setDates(v[0] && v[1] ? (v as [string, string]) : null);
                    setPage(1);
                  }}
                />
              </>
            )}
            {c.create && canEdit && (
              <Button
                type="primary"
                icon={<Plus size={15} />}
                onClick={() => open(null)}
                style={{ height: 41 }}
              >
                {c.create}
              </Button>
            )}
          </div>
          <div className="portal-table-search">
            <Input
              prefix={<Search size={15} />}
              allowClear
              aria-label="Search records"
              placeholder={
                resource === "recipients"
                  ? "Search clients…"
                  : "Search records…"
              }
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <Button
              aria-label="Column visibility"
              icon={<Columns3 size={16} />}
              onClick={() => setColumnMenu(!columnMenu)}
            />
            <Button
              aria-label="Refresh"
              icon={<RefreshCw size={16} />}
              onClick={() =>
                void cache.invalidateQueries({ queryKey: ["operations"] })
              }
            />
          </div>
          {columnMenu && (
            <div className="px-5 pb-4 flex gap-4 flex-wrap">
              {columns
                .filter((col) => !col.hidden && col.title)
                .map((col) => (
                  <label className="text-xs flex gap-2" key={String(col.title)}>
                    <input
                      type="checkbox"
                      checked={!hiddenColumns.includes(String(col.title))}
                      onChange={(e) =>
                        setHiddenColumns((old) =>
                          e.target.checked
                            ? old.filter((v) => v !== String(col.title))
                            : [...old, String(col.title)],
                        )
                      }
                    />
                    {col.title}
                  </label>
                ))}
            </div>
          )}
          <Table
            className="portal-data-table"
            rowKey="id"
            loading={isFetching}
            dataSource={data?.rows ?? []}
            locale={{ emptyText: resource === "recipients"
              ? "No saved recipients yet. Create a client here, or save one from the seller panel."
              : resource === "enquiries"
                ? "No contact enquiries have been submitted yet. New website enquiries will appear here."
                : "No records found." }}
            columns={visibleColumns}
            scroll={{ x: "max-content" }}
            pagination={{
              current: page,
              pageSize: 25,
              total: data?.pagination.total ?? 0,
              onChange: setPage,
              showSizeChanger: false,
              showTotal: (total, range) =>
                `Showing ${range[0]}-${range[1]} of ${total} Rows`,
            }}
          />
        </section>
      ) : (
        <>
          <div className="mb-5 flex items-center gap-3">
            <Button
              icon={<ArrowLeft size={15} />}
              onClick={() => setParams({})}
            >
              Back
            </Button>
            <h2 className="text-lg font-bold">
              {editing ? `Edit ${c.title}` : c.create}
            </h2>
          </div>
          {record.isError && (
            <Alert type="error" message="Unable to load this record" />
          )}
          <div className="portal-form-section">
            <Form
              form={form}
              layout="vertical"
              disabled={!canEdit}
              className="portal-form"
            >
              {!editing && resource !== "enquiries" && (
                <Form.Item name="userId" label="Client" rules={required}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    options={sellerOptions}
                  />
                </Form.Item>
              )}
              {editing && (
                <Form.Item name="userId" hidden>
                  <Input />
                </Form.Item>
              )}
              {resource === "recipients" && (
                <>
                  <div className="grid grid-cols-2 gap-x-4">
                    {field("firstName", "First Name")}
                    {field("lastName", "Last Name", true)}
                    {field("phone", "Mobile")}
                    {field("alternatePhone", "Alternate Mobile", true)}
                    {field("email", "Email", true, "email")}
                    {field("gstNumber", "GST Number", true)}
                  </div>
                  <Form.List name="addresses">
                    {(fields, { add, remove }) => (
                      <>
                        {fields.map(({ key, name, ...rest }) => (
                          <div className="border rounded-lg p-3 mb-3" key={key}>
                            <Form.Item
                              {...rest}
                              name={[name, "addressLine1"]}
                              label="Address"
                              rules={required}
                            >
                              <Input.TextArea maxLength={500} />
                            </Form.Item>
                            <div className="grid grid-cols-2 gap-x-4">
                              {[
                                "addressLine2",
                                "pincode",
                                "city",
                                "state",
                                "country",
                              ].map((n) => (
                                <Form.Item
                                  key={n}
                                  {...rest}
                                  name={[name, n]}
                                  label={
                                    n === "addressLine2"
                                      ? "Address Line 2"
                                      : label(n)
                                  }
                                  rules={n === "addressLine2" ? [] : required}
                                >
                                  <Input />
                                </Form.Item>
                              ))}
                            </div>
                            {fields.length > 1 && (
                              <Button onClick={() => remove(name)}>
                                Remove address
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
                    name="isActive"
                    label="Active"
                    valuePropName="checked"
                  >
                    <Switch />
                  </Form.Item>
                </>
              )}
              {resource === "warehouses" && (
                <>
                  <h2 className="mb-5 text-base font-bold">
                    Warehouse & Contact
                  </h2>
                  <div className="grid sm:grid-cols-4 gap-x-4">
                    {field("nickname", "Warehouse Name")}
                    {field("companyName", "Company Name")}
                    {field("contactName", "Contact Name")}
                    {field("phone", "Mobile")}
                    {field("email", "Email", false, "email")}
                  </div>
                  <h2 className="my-6 text-base font-bold">Pickup Address</h2>
                  {field(
                    "addressLine1",
                    "Address (include building / road number)",
                  )}
                  {field("addressLine2", "Address Line 2", true)}
                  <div className="grid grid-cols-2 gap-x-4">
                    {field("pincode", "Pincode")}
                    {field("city", "City")}
                    {field("state", "State")}
                    {field("country", "Country")}
                  </div>
                  <Form.Item
                    name="isActive"
                    label="Active"
                    valuePropName="checked"
                  >
                    <Switch />
                  </Form.Item>
                </>
              )}
              {resource === "pickups" && !editing && (
                <>
                  <Form.Item
                    name="warehouseId"
                    label="Warehouse"
                    rules={required}
                  >
                    <Select
                      options={options.data?.warehouses?.map((w: Row) => ({
                        value: w.id,
                        label: w.nickname,
                      }))}
                      onChange={() =>
                        form.setFieldsValue({
                          orderIds: [],
                          courierId: undefined,
                        })
                      }
                    />
                  </Form.Item>
                  <Form.Item name="courierId" label="Courier" rules={required}>
                    <Select
                      options={
                        Array.from(
                          new Map(
                            (options.data?.orders ?? [])
                              .filter(
                                (o: Row) => o.pickup_address_id === warehouse,
                              )
                              .map((o: Row) => [
                                o.courier_id,
                                { value: o.courier_id, label: o.courier_name },
                              ]),
                          ).values(),
                        ) as any[]
                      }
                      onChange={() => form.setFieldValue("orderIds", [])}
                    />
                  </Form.Item>
                  <Form.Item
                    name="orderIds"
                    label="Booked Orders"
                    rules={required}
                  >
                    <Select
                      mode="multiple"
                      showSearch
                      optionFilterProp="label"
                      options={(options.data?.orders ?? [])
                        .filter(
                          (o: Row) =>
                            o.pickup_address_id === warehouse &&
                            o.courier_id === courier,
                        )
                        .map((o: Row) => ({
                          value: o.id,
                          label: `${o.order_id} · ${o.awb}`,
                        }))}
                    />
                  </Form.Item>
                  <div className="grid grid-cols-3 gap-4">
                    <Form.Item
                      name="packageCount"
                      label="Expected Packages"
                      rules={required}
                    >
                      <InputNumber min={1} max={5000} />
                    </Form.Item>
                    <Form.Item
                      name="pickupDate"
                      label="Pickup Date"
                      rules={required}
                    >
                      <DatePicker
                        disabledDate={(d) => d.isBefore(dayjs().startOf("day"))}
                      />
                    </Form.Item>
                    <Form.Item
                      name="pickupTime"
                      label="Pickup Time"
                      rules={required}
                    >
                      <Input type="time" />
                    </Form.Item>
                  </div>
                  <Alert
                    type="info"
                    message="Saving creates an open request. Submit it to the courier after reviewing the details."
                  />
                </>
              )}
              {resource === "recharges" &&
                (!editing ? (
                  <>
                    <Form.Item name="paymentMethod" label="Payment method" rules={required}>
                      <Select options={[{ value: "upi", label: "UPI QR" }, { value: "bank", label: "Bank transfer" }]} />
                    </Form.Item>
                    <Form.Item
                      name="amount"
                      label="Amount (INR)"
                      rules={required}
                    >
                      <InputNumber min={1} max={500000} precision={2} />
                    </Form.Item>
                    {field("reference", "UTR / Bank Reference")}
                    <Form.Item name="notes" label="Notes">
                      <Input.TextArea maxLength={1000} />
                    </Form.Item>
                    <div className="mb-4">
                      <label htmlFor="admin-recharge-proof" className="mb-2 block">Payment receipt</label>
                      <input id="admin-recharge-proof" className="max-w-full" type="file" accept="image/jpeg,image/png,application/pdf"
                        disabled={saving} onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file && (!["image/jpeg", "image/png", "application/pdf"].includes(file.type) || file.size > 5 * 1024 * 1024)) {
                            message.error("Choose a JPG, PNG or PDF receipt up to 5 MB");
                            e.target.value = "";
                            setReceipt(undefined);
                            return;
                          }
                          setReceipt(file);
                        }} />
                    </div>
                  </>
                ) : (
                  <>
                    <p className="mb-4">
                      {editing.seller_name} ·{" "}
                      {formatCurrency(Number(editing.amount))} ·{" "}
                      {editing.payment_method === "upi" ? "UPI QR" : "Bank transfer"} · {editing.reference}
                    </p>
                    {editing.notes && <p className="mb-4 whitespace-pre-wrap">{editing.notes}</p>}
                    <RechargeReceipt key={editing.id} requestId={editing.id} available={!!editing.has_receipt} />
                    {canWallet && editing.status === "pending" ? (
                      <>
                        <Form.Item name="status" label="Decision" rules={required}>
                          <Select options={[
                            { value: "paid", label: "Approve and credit wallet" },
                            { value: "rejected", label: "Reject request" },
                          ]} />
                        </Form.Item>
                        {decision === "paid" && (
                          <Form.Item name="verified" valuePropName="checked" preserve={false}
                            rules={[{ validator: (_, value) => value
                              ? Promise.resolve()
                              : Promise.reject(new Error("Confirm the matching bank credit to approve.")) }]}>
                            <Checkbox>I matched the payment reference and amount to a credit in the WOW bank account.</Checkbox>
                          </Form.Item>
                        )}
                        <Form.Item name="reviewNote" label="Review note" rules={decision === "rejected" ? required : []}>
                          <Input.TextArea maxLength={2000} />
                        </Form.Item>
                      </>
                    ) : (
                      <div className="space-y-2">
                        <Status value={editing.status} />
                        {editing.review_note && <p className="whitespace-pre-wrap">{editing.review_note}</p>}
                        {editing.transaction_id && <p className="break-all text-sm">Wallet transaction {editing.transaction_id}</p>}
                      </div>
                    )}
                  </>
                ))}
              {resource === "enquiries" && editing && (
                <>
                  <div className="whitespace-pre-wrap rounded-lg bg-surface-muted p-4 mb-4">
                    {editing.message}
                  </div>
                  <Form.Item name="status" label="Status" rules={required}>
                    <Select
                      options={states.enquiries.map((s) => ({
                        value: s,
                        label: label(s),
                      }))}
                    />
                  </Form.Item>
                  <Form.Item name="reviewNote" label="Review Note">
                    <Input.TextArea maxLength={2000} />
                  </Form.Item>
                </>
              )}
            </Form>
          </div>
          <div className="portal-form-actions">
            <Button onClick={() => setParams({})}>Cancel</Button>
            <Button
              type="primary"
              onClick={save}
              loading={saving}
              disabled={
                !canEdit ||
                (resource === "recharges" &&
                  !!editing &&
                  editing.status !== "pending")
              }
            >
              {resource === "recharges" && editing && decision === "paid" ? "Approve recharge"
                : resource === "recharges" && editing && decision === "rejected" ? "Reject recharge" : "Submit"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
