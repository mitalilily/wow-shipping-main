import { useState } from "react";
import {
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Space,
  Table,
  Tabs,
  Tag,
  Upload,
  message,
} from "antd";
import {
  Download,
  FileImage,
  Plus,
  Scale,
  Upload as UploadIcon,
} from "lucide-react";
import dayjs from "dayjs";
import PageHeader from "@/components/common/PageHeader";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { weightManagementApi } from "./api";
import WeightEvidenceModal, { type EvidenceRecord } from "../../../../shared/WeightEvidenceModal";
import WeightDiscrepancyDetails from "../../../../shared/WeightDiscrepancyDetails";

const statusOptions = [
  "new",
  "dispute_raised",
  "accepted",
  "auto_accepted",
  "rejected",
  "all",
];
const freezeOptions = [
  "request_raised",
  "request_accepted",
  "request_rejected",
  "defreeze",
  "all",
];
const pretty = (s: string) =>
  s.replace(/_/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase());

export default function WeightManagementPage({
  mode,
}: {
  mode?: "discrepancies" | "freezes";
}) {
  const [section, setSection] = useState<"discrepancies" | "freezes">(
    mode ?? "discrepancies",
  );
  const [status, setStatus] = useState(mode === "freezes" ? "request_raised" : "new");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [datePreset, setDatePreset] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [freezeRequest, setFreezeRequest] = useState<any | null>(null);
  const [evidenceRecord, setEvidenceRecord] = useState<{ kind: "discrepancies" | "freezes"; row: EvidenceRecord } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [freezeFiles, setFreezeFiles] = useState<
    Array<{ category: string; file: File }>
  >([]);
  const [claimRow, setClaimRow] = useState<any | null>(null);
  const [decisionRow, setDecisionRow] = useState<any | null>(null);
  const [decisionKind, setDecisionKind] = useState<"reject" | "defreeze" | null>(null);
  const [decisionFile, setDecisionFile] = useState<File | null>(null);
  const [form] = Form.useForm();
  const [freezeForm] = Form.useForm();
  const [decisionForm] = Form.useForm();
  const qc = useQueryClient();
  const range = datePreset === "custom" ? { dateFrom: customFrom || undefined, dateTo: customTo || undefined } : datePreset === "all" ? {} : (() => { const end = dayjs().endOf("day"); const start = datePreset === "yesterday" ? dayjs().subtract(1, "day").startOf("day") : datePreset === "today" ? dayjs().startOf("day") : dayjs().subtract(Number(datePreset.replace("last", "")) - 1, "day").startOf("day"); return { dateFrom: start.toISOString(), dateTo: end.toISOString() }; })();
  const disc = useQuery({
    queryKey: ["admin-weight-discrepancies", status, search, page, range],
    queryFn: () =>
      weightManagementApi.listDiscrepancies({
        status,
        search,
        page,
        limit: 20, ...range,
      }),
    enabled: section === "discrepancies",
  });
  const freeze = useQuery({
    queryKey: ["admin-weight-freezes", status, search, page, range],
    queryFn: () =>
      weightManagementApi.listFreezes({ status, search, page, limit: 20, ...range }),
    enabled: section === "freezes",
  });
  const reload = () =>
    qc.invalidateQueries({
      queryKey:
        section === "discrepancies"
          ? ["admin-weight-discrepancies"]
          : ["admin-weight-freezes"],
    });
  const uploadProps = {
    beforeUpload: (file: File) => {
      weightManagementApi
        .importDiscrepancies(file)
        .then((r) => {
          message.success(`${r.created} discrepancy rows imported`);
          if (r.errors?.length) {
            const preview = r.errors.slice(0, 3).map((error: { row: number; error: string }) => `Row ${error.row}: ${error.error}`).join("; ");
            message.warning(`${r.errors.length} rows need attention. ${preview}`);
          }
          reload();
        })
        .catch(() => message.error("Could not import the CSV"));
      return false;
    },
  };
  const create = async (values: Record<string, unknown>) => {
    await weightManagementApi.createDiscrepancy(values);
    message.success("Weight discrepancy added");
    setCreateOpen(false);
    form.resetFields();
    reload();
  };
  const submitFreeze = async (values: Record<string, any>) => {
    if (!freezeRequest) return;
    await weightManagementApi.freezeAction(freezeRequest.id, "request", {
      productCategory: values.productCategory,
      productUrl: values.productUrl,
      dimensions: {
        length: values.length,
        width: values.width,
        height: values.height,
      },
      actualWeight: values.actualWeight,
      chargeableWeight: Math.max(
        Number(values.actualWeight) || 0,
        ((Number(values.length) || 0) *
          (Number(values.width) || 0) *
          (Number(values.height) || 0)) /
          5000,
      ),
    });
    for (const item of freezeFiles)
      await weightManagementApi.freezeEvidence(
        freezeRequest.id,
        item.file,
        item.category,
      );
    setFreezeFiles([]);
    setFreezeRequest(null);
    freezeForm.resetFields();
    message.success("Weight freeze request raised");
    reload();
  };
  const openDecision = (row: any, kind: "reject" | "defreeze") => {
    setDecisionRow(row);
    setDecisionKind(kind);
    setDecisionFile(null);
    decisionForm.resetFields();
  };
  const submitDecision = async (values: { reason: string }) => {
    if (!decisionRow || !decisionKind) return;
    try {
      await weightManagementApi.freezeAction(decisionRow.id, decisionKind, {
        reason: values.reason,
        rejectionReason: decisionKind === "reject" ? values.reason : undefined,
      });
      if (decisionFile)
        await weightManagementApi.freezeEvidence(
          decisionRow.id,
          decisionFile,
          decisionKind === "reject" ? "rejection_reason" : "defreeze_reason",
        );
      message.success(decisionKind === "reject" ? "Weight freeze rejected and sent to the seller" : "Defreeze request sent to the seller");
      setDecisionRow(null);
      setDecisionKind(null);
      setDecisionFile(null);
      await qc.invalidateQueries({ queryKey: ["admin-weight-freezes"] });
    } catch {
      message.error(decisionKind === "reject" ? "Could not reject this weight freeze" : "Could not request defreeze");
    }
  };
  const acceptClaim = async () => {
    if (!claimRow) return;
    try {
      await weightManagementApi.freezeAction(claimRow.id, "accept");
      message.success("Weight freeze claim accepted");
      setClaimRow(null);
      await qc.invalidateQueries({ queryKey: ["admin-weight-freezes"] });
    } catch {
      message.error("Could not accept this weight freeze claim");
    }
  };
  const freezeUpload = (category: string) => ({
    beforeUpload: (file: File) => {
      setFreezeFiles((current) => [
        ...current.filter((item) => item.category !== category),
        { category, file },
      ]);
      return false;
    },
    showUploadList: false,
  });
  const exportReport = async () => {
    const blob = await weightManagementApi.exportDiscrepancies({
      status,
      search,
      ...range,
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "weight-discrepancies.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const dRows = disc.data?.discrepancies ?? [];
  const fRows = freeze.data?.freezes ?? [];
  return (
    <div className="space-y-5">
      <PageHeader
        icon={Scale}
        title={
          section === "discrepancies" ? "Weight Discrepancies" : "Weight Freeze"
        }
        subtitle={
          section === "discrepancies"
            ? "Review, accept, dispute, and evidence courier weight differences."
            : "Review existing shipments and manage weight freeze requests."
        }
      />
      <Card bodyStyle={{ padding: 16 }}>
        {!mode && (
          <Tabs
            activeKey={section}
            onChange={(key) => {
              setSection(key as typeof section);
              setStatus(key === "discrepancies" ? "new" : "not_requested");
              setPage(1);
            }}
            items={[
              { key: "discrepancies", label: "Weight Discrepancy" },
              { key: "freezes", label: "Weight Freeze" },
            ]}
          />
        )}
        <div style={{ marginBottom: 16 }}>
          <Space wrap>
            <Input.Search
              allowClear
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={
                section === "discrepancies"
                  ? "Search AWB, order or product"
                  : "Search AWB, order, product or SKU"
              }
              style={{ width: 300 }}
            />{" "}
            <select value={datePreset} onChange={(e) => { setDatePreset(e.target.value); setPage(1); }} className="rounded-lg border border-gray-300 px-3 py-2 text-sm"><option value="all">All Dates</option><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="last7">Last 7 days</option><option value="last30">Last 30 days</option><option value="last90">Last 90 days</option><option value="custom">Custom Date</option></select>
            {datePreset === "custom" && <><input type="date" value={customFrom} onChange={(e) => { setCustomFrom(e.target.value); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-2 text-sm" /><input type="date" value={customTo} onChange={(e) => { setCustomTo(e.target.value); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-2 text-sm" /></>}
            {section === "discrepancies" && (
              <>
                <Button
                  icon={<Plus size={15} />}
                  type="primary"
                  onClick={() => setCreateOpen(true)}
                >
                  Add discrepancy
                </Button>
            <a className="text-primary underline" download="weights.csv" href={"data:text/csv;charset=utf-8,"+encodeURIComponent("User ID,AWB,Applied Weight,Courier Charged Weight,Excess Amount\r\n")}>Sample CSV</a>
                <Upload
                  {...uploadProps}
                  showUploadList={false}
                  accept=".csv,.xlsx"
                >
                  <Button icon={<UploadIcon size={15} />}>Import CSV</Button>
                </Upload>
                <Button icon={<Download size={15} />} onClick={exportReport}>
                  Export
                </Button>
              </>
            )}
          </Space>
          <Tabs
            className="weight-status-tabs"
            activeKey={status}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            items={(section === "discrepancies"
              ? statusOptions
              : freezeOptions
            ).map((value) => ({ key: value, label: pretty(value) }))}
          />
        </div>
        {section === "discrepancies" ? (
          <Table
            rowKey="id"
            loading={disc.isLoading}
            dataSource={dRows}
            onRow={(row: any) => ({ tabIndex: 0, style: { cursor: "pointer" }, onClick: (e) => { if (!(e.target as HTMLElement).closest("button,a,input")) setDetailId(row.id); }, onKeyDown: (e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setDetailId(row.id); } } })}
            pagination={{
              current: page,
              total: disc.data?.pagination?.total ?? 0,
              pageSize: 20,
              onChange: setPage,
            }}
            columns={[
              {
                title: "AWB / Order",
                render: (_: unknown, r: any) => (
                  <>
                    <div className="font-mono">{r.awb}</div>
                    <div>{r.orderNumber || "-"}</div>
                  </>
                ),
              },
              {
                title: "Seller",
                render: (_: unknown, r: any) => (
                  <>
                    <div>{r.userName || "-"}</div>
                    <div className="text-xs text-gray-500">{r.sellerCode || "-"}</div>
                  </>
                ),
              },
              {
                title: "Product",
                render: (_: unknown, r: any) => (
                  <>
                    <div>{r.productName || "-"}</div>
                    <div className="text-xs text-gray-500">
                      {r.sku || "No SKU"} · Qty {r.quantity}
                    </div>
                    <div className="text-xs text-gray-500">
                      {r.dimensions
                        ? `${r.dimensions.length ?? "-"} × ${r.dimensions.breadth ?? "-"} × ${r.dimensions.height ?? "-"} cm`
                        : "No dimensions"}
                    </div>
                  </>
                ),
              },
              {
                title: "Weights",
                render: (_: unknown, r: any) => (
                  <>
                    {r.appliedWeight ?? "-"} / {r.courierChargedWeight ?? "-"}{" "}
                    kg
                  </>
                ),
              },
              {
                title: "Wallet adjustment",
                render: (_: unknown, r: any) => r.metadata?.pricingCalculation?.status === "review_required" ? "Pricing review required" : `₹${Math.abs(Number(r.excessCharge || 0)).toFixed(2)} ${Number(r.excessCharge) < 0 ? "credit" : Number(r.excessCharge) > 0 ? "debit" : ""}`,
              },
              {
                title: "Auto submit",
                render: (_: unknown, r: any) =>
                  r.autoSubmitAt
                    ? dayjs(r.autoSubmitAt).format("DD MMM YYYY")
                    : "-",
              },
              {
                title: "Status",
                dataIndex: "status",
                render: (value: string) => (
                  <Tag
                    color={
                      value === "accepted"
                        ? "green"
                        : value === "dispute_raised"
                          ? "red"
                          : "orange"
                    }
                  >
                    {pretty(value)}
                  </Tag>
                ),
              },
              {
                title: "Actions",
                render: (_: unknown, r: any) => (
                  <Space>
                    {["new", "dispute_raised"].includes(r.status) && <>
                      <Button
                        size="small"
                        onClick={() => setDetailId(r.id)}
                      >
                        Accept
                      </Button>
                      <Button
                        size="small"
                        danger
                        onClick={() =>
                          weightManagementApi
                            .action(r.id, { action: "reject" })
                            .then(reload)
                        }
                      >
                        Reject
                      </Button>
                    </>}
                      <Button size="small" icon={<FileImage size={14} />} onClick={() => setEvidenceRecord({ kind: "discrepancies", row: r })}>
                        Evidence
                      </Button>
                  </Space>
                ),
              },
            ]}
          />
        ) : (
          <Table
            rowKey="id"
            loading={freeze.isLoading}
            dataSource={fRows}
            pagination={{
              current: page,
              total: freeze.data?.pagination?.total ?? 0,
              pageSize: 20,
              onChange: setPage,
            }}
            columns={[
              { title: "Order ID", dataIndex: "productId" },
              { title: "Seller", render: (_: unknown, r: any) => <><div>{r.userName || "-"}</div><div className="text-xs text-gray-500">{r.sellerCode || "-"}</div></> },
              { title: "Product", dataIndex: "productName" },
              { title: "Channel", dataIndex: "channel" },
              { title: "Orders", dataIndex: "orderCount" },
              {
                title: "Weight",
                render: (_: unknown, r: any) => `${r.currentWeight ?? "-"} kg`,
              },
              {
                title: "Status",
                dataIndex: "status",
                render: (value: string) => (
                  <Tag color="blue">{pretty(value)}</Tag>
                ),
              },
              {
                title: "Actions",
                render: (_: unknown, r: any) => (
                  <Space>
                    {r.status === "not_requested" && (
                      <Button
                        type="primary"
                        size="small"
                        onClick={() => setFreezeRequest(r)}
                      >
                        Request Freeze
                      </Button>
                    )}
                    {r.status === "request_raised" && (
                      <Button
                        size="small"
                        onClick={() => setClaimRow(r)}
                      >
                        View Claim
                      </Button>
                    )}
                    {r.status === "request_accepted" && (
                      <Button
                        size="small"
                        danger
                        onClick={() =>
                          openDecision(r, "defreeze")
                        }
                      >
                        Defreeze
                      </Button>
                    )}
                    <Button size="small" icon={<FileImage size={14} />} onClick={() => setEvidenceRecord({ kind: "freezes", row: r })}>Evidence</Button>
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Card>
      {evidenceRecord && <WeightEvidenceModal key={`${evidenceRecord.kind}-${evidenceRecord.row.id}`} record={evidenceRecord.row} onClose={() => setEvidenceRecord(null)} loadImage={weightManagementApi.loadEvidenceImage} onSave={async (payload) => {
        await weightManagementApi.saveEvidencePackage(evidenceRecord.kind, evidenceRecord.row.id, payload);
        message.success("Evidence saved");
        reload();
      }} />}
      {detailId && <WeightDiscrepancyDetails key={detailId} id={detailId} loadDetail={weightManagementApi.detail} onClose={() => setDetailId(null)} onAccept={async (id) => { await weightManagementApi.action(id, { action: "accept" }); await reload(); }} />}
      <Modal
        title="Add weight discrepancy"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={() => form.submit()}
        okText="Create"
      >
        <Form form={form} layout="vertical" onFinish={create}>
          <Form.Item
            name="userId"
            label="Seller (optional with a valid AWB or system order number)"
          >
            <Input placeholder="Seller UUID, seller code, or email" />
          </Form.Item>
          <Form.Item name="awb" label="AWB">
            <Input />
          </Form.Item>
          <Form.Item name="orderNumber" label="Order">
            <Input />
          </Form.Item>
          <Space>
            <Form.Item name="appliedWeight" label="Applied weight (kg)">
              <InputNumber min={0} step={0.01} />
            </Form.Item>
            <Form.Item
              name="courierChargedWeight"
              label="Courier charged weight (kg)"
            >
              <InputNumber min={0} step={0.01} />
            </Form.Item>
          </Space>
          <Space>
            <Form.Item name={["dimensions", "length"]} label="Length (cm)">
              <InputNumber min={0} step={0.1} />
            </Form.Item>
            <Form.Item name={["dimensions", "breadth"]} label="Breadth (cm)">
              <InputNumber min={0} step={0.1} />
            </Form.Item>
            <Form.Item name={["dimensions", "height"]} label="Height (cm)">
              <InputNumber min={0} step={0.1} />
            </Form.Item>
          </Space>
          <Form.Item name="autoSubmitAt" label="Auto-submit date">
            <DatePicker showTime />
          </Form.Item>
          <div className="text-xs text-muted">
            The adjustment is calculated from the original booking-time plan and
            saved rate card. Missing historical pricing requires review.
          </div>
        </Form>
      </Modal>
      <Modal
        title="Review Weight Freeze Claim"
        open={Boolean(claimRow)}
        onCancel={() => setClaimRow(null)}
        footer={
          claimRow ? [
            <Button key="reject" danger onClick={() => { setClaimRow(null); openDecision(claimRow, "reject"); }}>Reject</Button>,
            <Button key="accept" type="primary" onClick={acceptClaim}>Accept</Button>,
          ] : null
        }
      >
        {claimRow && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-gray-50 p-3">
              <div><b>Order ID:</b> {claimRow.productId || "-"}</div>
              <div><b>Seller:</b> {claimRow.userName || "-"} ({claimRow.sellerCode || "-"})</div>
              <div><b>Product:</b> {claimRow.productName || "-"}</div>
              <div><b>SKU:</b> {claimRow.sku || "-"}</div>
              <div><b>Channel:</b> {claimRow.channel || "-"}</div>
              <div><b>Orders:</b> {claimRow.orderCount ?? "-"}</div>
              <div><b>Current weight:</b> {claimRow.currentWeight ?? "-"} kg</div>
              <div><b>Requested:</b> {claimRow.requestedAt ? dayjs(claimRow.requestedAt).format("DD MMM YYYY, hh:mm A") : "-"}</div>
            </div>
            {!!claimRow.metadata && (
              <div>
                <div className="mb-1 font-semibold">Shipment details</div>
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-gray-200 p-3 text-xs">
                  {Object.entries(claimRow.metadata).map(([key, value]) => (
                    <div key={key}><b>{pretty(key)}:</b> {typeof value === "object" ? JSON.stringify(value) : String(value ?? "-")}</div>
                  ))}
                </div>
              </div>
            )}
            <div>
              <div className="mb-1 font-semibold">Shared evidence</div>
              {(claimRow.evidenceKeys ?? []).length ? <Button size="small" icon={<FileImage size={14} />} onClick={() => setEvidenceRecord({ kind: "freezes", row: claimRow })}>View Evidence</Button> : <span className="text-gray-500">No evidence shared.</span>}
            </div>
          </div>
        )}
      </Modal>
      <Modal
        title={decisionKind === "reject" ? "Reject Weight Freeze Claim" : "Request Weight Defreeze"}
        open={Boolean(decisionRow && decisionKind)}
        onCancel={() => { setDecisionRow(null); setDecisionKind(null); setDecisionFile(null); }}
        onOk={() => decisionForm.submit()}
        okText={decisionKind === "reject" ? "Reject Claim" : "Request Defreeze"}
      >
        <Form form={decisionForm} layout="vertical" onFinish={submitDecision}>
          <Form.Item name="reason" label={decisionKind === "reject" ? "Rejection reason" : "Why is defreeze required?"} rules={[{ required: true, message: "Reason is required" }]}>
            <Input.TextArea rows={4} placeholder="Enter a clear reason" />
          </Form.Item>
          <Form.Item label="Photo evidence (Optional)">
            <Upload beforeUpload={(file) => { setDecisionFile(file); return false; }} showUploadList={Boolean(decisionFile)} accept="image/*" maxCount={1}>
              <Button icon={<UploadIcon size={14} />}>Upload photo</Button>
            </Upload>
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={
          <>
            Add Product &amp; Package Details For Order ID:{" "}
            <span className="font-mono">{freezeRequest?.productId}</span>
          </>
        }
        open={Boolean(freezeRequest)}
        width={980}
        onCancel={() => setFreezeRequest(null)}
        onOk={() => freezeForm.submit()}
        okText="Request Weight Freeze"
      >
        <Form form={freezeForm} layout="vertical" onFinish={submitFreeze}>
          <h3>Add Product Details</h3>
          <Space style={{ display: "flex" }} align="start">
            <Form.Item label="Product Name" style={{ flex: 1 }}>
              <Input value={freezeRequest?.productName || ""} readOnly />
            </Form.Item>
            <Form.Item
              name="productCategory"
              label="Product Category (Optional)"
              style={{ flex: 1 }}
            >
              <Input placeholder="Enter Product Category" />
            </Form.Item>
            <Form.Item
              name="productUrl"
              label="Product URL (Optional)"
              style={{ flex: 1 }}
            >
              <Input placeholder="Enter Product URL" />
            </Form.Item>
          </Space>
          <Space>
            <Upload {...freezeUpload("product_front")}>
              <Button icon={<UploadIcon size={14} />}>
                Product Image From Front
              </Button>
            </Upload>
            <Upload {...freezeUpload("product_back")}>
              <Button icon={<UploadIcon size={14} />}>
                Product Image From Back
              </Button>
            </Upload>
          </Space>
          <h3 className="mt-4">Package Details</h3>
          <Space style={{ display: "flex" }} align="start">
            <Form.Item name="length" label="Length (cm)">
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item name="width" label="Width (cm)">
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item name="height" label="Height (cm)">
              <InputNumber min={0} />
            </Form.Item>
            <Form.Item name="actualWeight" label="Actual Weight (kg)">
              <InputNumber min={0} step={0.001} />
            </Form.Item>
            <Form.Item label="Chargeable Weight (kg)">
              <Form.Item noStyle shouldUpdate>
                {() => {
                  const v = freezeForm.getFieldsValue();
                  const chargeable = Math.max(
                    Number(v.actualWeight) || 0,
                    ((Number(v.length) || 0) *
                      (Number(v.width) || 0) *
                      (Number(v.height) || 0)) /
                      5000,
                  );
                  return <Input value={chargeable.toFixed(3)} readOnly />;
                }}
              </Form.Item>
            </Form.Item>
          </Space>
          <div className="mb-2">Upload Sample Package Images</div>
          <Space wrap>
            <Upload {...freezeUpload("package_length")}>
              <Button icon={<UploadIcon size={14} />}>Length Image</Button>
            </Upload>
            <Upload {...freezeUpload("package_width")}>
              <Button icon={<UploadIcon size={14} />}>Width Image</Button>
            </Upload>
            <Upload {...freezeUpload("package_height")}>
              <Button icon={<UploadIcon size={14} />}>Height Image</Button>
            </Upload>
            <Upload {...freezeUpload("scale")}>
              <Button icon={<UploadIcon size={14} />}>Scale Image</Button>
            </Upload>
            <Upload {...freezeUpload("package_label")}>
              <Button icon={<UploadIcon size={14} />}>Label Image</Button>
            </Upload>
          </Space>
          <div className="mt-4 rounded-lg bg-amber-50 p-3 text-xs">
            Volumetric weight is calculated from dimensions. Chargeable weight
            is the higher of actual and volumetric weight.
          </div>
        </Form>
      </Modal>
    </div>
  );
}
