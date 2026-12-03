import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Table,
  Tabs,
  Upload,
  message,
} from "antd";
import { FileSpreadsheet, PackagePlus } from "lucide-react";
import { api } from "@/lib/api";
import { useUsers } from "@/features/users/queries";
import PageHeader from "@/components/common/PageHeader";
import { formatCurrency } from "@/lib/utils";

type Row = Record<string, any>;
const sample =
  "orderId,orderType,buyerName,buyerPhone,buyerEmail,address,city,state,pincode,weight,length,breadth,height,paymentType,orderAmount,codAmount,productName,quantity,unitPrice\nWOW-EXAMPLE-1,B2C,Sample Customer,9999999999,customer@example.invalid,24 Sample Road,New Delhi,Delhi,110001,500,10,10,10,prepaid,100,0,Sample Product,1,100\n";
const errorText = (e: any) =>
  e.response?.data?.error ||
  e.response?.data?.errors?.map((r: Row) => r.msg).join(", ") ||
  e.message ||
  "Unable to process orders";
function normalize(row: Row) {
  const value:Row = {
    ...row,
    orderId: String(row.orderId ?? ""),
    orderType: String(row.orderType ?? "B2C").toUpperCase(),
    paymentType: String(row.paymentType ?? "prepaid").toLowerCase(),
  };
  for (const key of [
    "weight",
    "length",
    "breadth",
    "height",
    "orderAmount",
    "codAmount",
  ])
    if (row[key] !== "" && row[key] != null) value[key] = Number(row[key]);
  value.products = row.products ?? [
    {
      name: String(row.productName ?? ""),
      quantity: Number(row.quantity ?? 1),
      unitPrice: Number(row.unitPrice ?? row.orderAmount ?? 0),
    },
  ];
  if (value.orderType === "B2B") {
    value.packages = row.packages ?? [
      {
        boxId: "BOX-1",
        quantity: 1,
        weight: Number(value.weight ?? 0) / 1000,
        length: Number(value.length ?? 0),
        breadth: Number(value.breadth ?? 0),
        height: Number(value.height ?? 0),
      },
    ];
    value.companyName = String(row.companyName ?? "");
    value.companyGst = String(row.companyGst ?? "");
  }
  return value;
}
export default function OrderWorkflowPage() {
  const [form] = Form.useForm(),
    seller = Form.useWatch("userId", form),
    warehouse = Form.useWatch("pickupAddressId", form);
  const [imported, setImported] = useState<Row[]>([]),
    [saved, setSaved] = useState<Row[]>([]),
    [rates, setRates] = useState<Row[]>([]),
    [choices, setChoices] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<Row>();
  const { data: users } = useUsers({ limit: 500 });
  const addresses = useQuery({
    queryKey: ["admin-pickup-addresses", seller],
    enabled: !!seller,
    queryFn: async () =>
      (await api.get(`/users/${seller}/pickup-addresses`)).data.addresses,
  });
  function resetBatch() {
    setSaved([]);
    setRates([]);
    setChoices({});
    setResult(undefined);
  }
  async function saveRows(rows: Row[]) {
    try {
      await form.validateFields(["userId", "pickupAddressId"]);
    } catch {
      return;
    }
    if (!rows.length) return;
    setBusy(true);
    try {
      const { data } = await api.post("/orders/drafts", {
        userId: seller,
        orders: rows.map((row) => ({
          ...normalize(row),
          pickupAddressId: row.pickupAddressId || warehouse,
          userId: row.userId || seller,
        })),
      });
      setResult(data);
      setSaved(data.results.filter((r: Row) => r.success));
      setRates([]);
      message.success(
        `${data.successCount} drafts saved; ${data.failedCount} failed`,
      );
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function quote() {
    setBusy(true);
    try {
      const { data } = await api.post("/orders/draft-rates", {
        userId: seller,
        pickupAddressId: warehouse,
        orderIds: saved.map((r) => r.id),
      });
      setRates(data.results);
      setChoices({});
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function book() {
    setBusy(true);
    try {
      const items = rates
        .filter((r) => choices[r.orderId])
        .map((r) => {
          const c = r.couriers.find(
            (c: Row) => c.courierId === choices[r.orderId],
          );
          return {
            orderId: r.orderId,
            courierId: c.courierId,
            chargeableWeight: c.chargeableWeight,
            rate: { ...c.rate, zone: c.zone.code },
          };
        });
      const { data } = await api.post("/orders/ship-drafts", {
        userId: seller,
        pickupAddressId: warehouse,
        items,
      });
      setResult(data);
      const booked = new Set(
        data.results.filter((r: Row) => r.success).map((r: Row) => r.orderId),
      );
      setSaved((prev) => prev.filter((r) => !booked.has(r.id)));
      setRates((prev) => prev.filter((r) => !booked.has(r.orderId)));
      setChoices({});
      message.info(`${data.successCount} booked; ${data.failedCount} failed`);
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File) {
    if (file.size > 10 * 1024 * 1024) {
      message.error("Maximum file size is 10 MB");
      return false;
    }
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const rows = XLSX.utils.sheet_to_json<Row>(
        workbook.Sheets[workbook.SheetNames[0]],
        { defval: "" },
      );
      if (!rows.length || rows.length > 500)
        throw new Error("Upload between 1 and 500 rows");
      setImported(rows);
      resetBatch();
      message.success(`${rows.length} rows ready for review`);
    } catch (e) {
      message.error(errorText(e));
    }
    return false;
  }
  const field = (name: string, label: string, type = "text") => (
    <Form.Item key={name} name={name} label={label}>
      <Input type={type} maxLength={500} />
    </Form.Item>
  );
  return (
    <div className="space-y-4">
      <PageHeader
        icon={PackagePlus}
        title="Create / Bulk Orders"
        subtitle="Create drafts, review assigned seller rates, and book through WOW's existing shipping flow"
      />
      <div className="bg-background-elevated border border-border-light rounded-xl p-5">
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            orderType: "B2C",
            paymentType: "prepaid",
            quantity: 1,
          }}
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <Form.Item
              name="userId"
              label="Seller"
              rules={[{ required: true }]}
            >
              <Select
                disabled={saved.length > 0}
                showSearch
                optionFilterProp="label"
                options={(users?.users ?? []).map((u) => ({
                  value: u.id,
                  label: `${u.sellerCode ?? ""} ${u.businessName || u.name || u.email}`,
                }))}
                onChange={() => {
                  form.setFieldValue("pickupAddressId", undefined);
                  resetBatch();
                }}
              />
            </Form.Item>
            <Form.Item
              name="pickupAddressId"
              label="Pickup Warehouse"
              rules={[{ required: true }]}
            >
              <Select
                disabled={saved.length > 0}
                options={(addresses.data ?? [])
                  .filter((a: Row) => a.isActive)
                  .map((a: Row) => ({
                    value: a.id,
                    label: `${a.nickname} · ${a.pincode}`,
                  }))}
              />
            </Form.Item>
          </div>
          <Tabs
            items={[
              {
                key: "single",
                label: "Single Order",
                children: (
                  <>
                    <div className="grid sm:grid-cols-3 gap-x-4">
                      <Form.Item name="orderType" label="Shipment Type">
                        <Select
                          options={[
                            { value: "B2C", label: "B2C" },
                            { value: "B2B", label: "B2B" },
                          ]}
                        />
                      </Form.Item>
                      {field("orderId", "Seller Order ID")}
                      {field("buyerName", "Customer Name")}
                      {field("buyerPhone", "Mobile")}
                      {field("buyerEmail", "Email", "email")}
                      {field("address", "Address")}
                      {field("address2", "Address Line 2")}
                      {field("city", "City")}
                      {field("state", "State")}
                      {field("pincode", "Pincode")}
                      {[
                        "weight",
                        "length",
                        "breadth",
                        "height",
                        "orderAmount",
                        "codAmount",
                        "quantity",
                        "unitPrice",
                      ].map((key) => (
                        <Form.Item
                          key={key}
                          name={key}
                          label={key === "weight" ? "Weight (g)" : key}
                        >
                          <InputNumber className="!w-full" min={0} />
                        </Form.Item>
                      ))}
                      {field("productName", "Product Name")}
                      {field("companyName", "Company Name (B2B)")}
                      {field("companyGst", "GST (B2B)")}
                      <Form.Item name="paymentType" label="Payment Type">
                        <Select
                          options={[
                            { value: "prepaid", label: "Prepaid" },
                            { value: "cod", label: "COD" },
                          ]}
                        />
                      </Form.Item>
                    </div>
                    <Button
                      type="primary"
                      loading={busy}
                      onClick={() => saveRows([form.getFieldsValue(true)])}
                    >
                      Save Draft
                    </Button>
                  </>
                ),
              },
              {
                key: "bulk",
                label: "Bulk Upload",
                children: (
                  <div className="space-y-4">
                    <p className="text-sm text-muted">
                      Upload CSV or Excel with the sample headers. A row may
                      include its own userId and pickupAddressId. Weight is in
                      grams; dimensions are in centimetres. Save drafts before
                      booking.
                    </p>
                    <Space>
                      <Button
                        icon={<FileSpreadsheet size={15} />}
                        onClick={() => {
                          const url = URL.createObjectURL(
                            new Blob([sample], { type: "text/csv" }),
                          );
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = "WOW-bulk-orders.csv";
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                      >
                        Sample Format
                      </Button>
                      <Upload
                        accept=".csv,.xlsx,.xls"
                        showUploadList={false}
                        beforeUpload={upload}
                      >
                        <Button>Upload File</Button>
                      </Upload>
                    </Space>
                    {imported.length > 0 && (
                      <>
                        <Table
                          rowKey={(_, i) => String(i)}
                          size="small"
                          dataSource={imported.slice(0, 20)}
                          pagination={false}
                          scroll={{ x: 900 }}
                          columns={[
                            "orderId",
                            "orderType",
                            "buyerName",
                            "buyerPhone",
                            "pincode",
                            "weight",
                            "orderAmount",
                          ].map((key) => ({ title: key, dataIndex: key }))}
                        />
                        <p>{imported.length} rows · first 20 shown</p>
                        <Button
                          type="primary"
                          loading={busy}
                          onClick={() => saveRows(imported)}
                        >
                          Save Drafts
                        </Button>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </Form>
      </div>
      {!!saved.length && (
        <div className="bg-background-elevated border border-border-light rounded-xl p-5 space-y-4">
          <Alert
            type="info"
            message={`${saved.length} saved drafts. Rates and booking below use the selected seller. For files containing multiple sellers, manage each seller's drafts from Orders.`}
          />
          <Space>
            <Button
              onClick={quote}
              loading={busy}
              disabled={
                saved.length > 100 ||
                imported.some((r) => r.userId && r.userId !== seller)
              }
            >
              Get Courier Rates
            </Button>
            <Button onClick={resetBatch}>Start Another Batch</Button>
          </Space>
          {rates.map((r) => (
            <div key={r.orderId}>
              <p className="text-sm font-semibold mb-1">
                {saved.find((s) => s.id === r.orderId)?.orderId || r.orderId}
              </p>
              {r.error ? (
                <Alert type="error" message={r.error} />
              ) : (
                <Select
                  aria-label={`Courier for ${r.orderId}`}
                  className="w-full"
                  placeholder="Choose a courier"
                  value={choices[r.orderId]}
                  onChange={(value) =>
                    setChoices({ ...choices, [r.orderId]: value })
                  }
                  options={r.couriers.map((c: Row) => ({
                    value: c.courierId,
                    label: `${c.name} · ${formatCurrency(c.rate.totalCharge)}`,
                  }))}
                />
              )}
            </div>
          ))}
          {!!Object.keys(choices).length && (
            <Button
              type="primary"
              loading={busy}
              onClick={() => {
                import("antd").then(({ Modal }) =>
                  Modal.confirm({
                    title: "Book selected shipments?",
                    content:
                      "Booking uses the seller’s configured rates and wallet balance. Courier and KYC configuration must be ready.",
                    onOk: book,
                  }),
                );
              }}
            >
              Book Selected Shipments
            </Button>
          )}
        </div>
      )}
      {result && (
        <div className="bg-background-elevated border border-border-light rounded-xl p-5">
          <h2 className="font-semibold mb-3">Results</h2>
          <Table
            rowKey={(_, i) => String(i)}
            size="small"
            dataSource={result.results}
            columns={[
              {
                title: "Order",
                render: (_: unknown, r: Row) => r.reference || r.orderId,
              },
              {
                title: "Result",
                render: (_: unknown, r: Row) =>
                  r.success ? "Success" : "Failed",
              },
              {
                title: "AWB",
                render: (_: unknown, r: Row) => r.order?.awb || "—",
              },
              { title: "Message", dataIndex: "error" },
            ]}
          />
        </div>
      )}
    </div>
  );
}
