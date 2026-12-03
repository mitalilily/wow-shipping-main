import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Collapse,
  Form,
  Input,
  InputNumber,
  Table,
  Tag,
} from "antd";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { formatCurrency, formatDate } from "@/lib/utils";
export function OfflineRecharge() {
  const { user } = useAuth(),
    cache = useQueryClient(),
    [form] = Form.useForm(),
    [busy, setBusy] = useState(false),
    [expanded, setExpanded] = useState(false),
    [page, setPage] = useState(1);
  const requests = useQuery({
    queryKey: ["offline-recharges", page],
    enabled: expanded && !user?.isDemo,
    queryFn: async () =>
      (await api.get("/operations/recharges", { params: { page } })).data,
  });
  if (user?.isDemo) return null;
  async function submit(values: unknown) {
    setBusy(true);
    try {
      await api.post("/operations/recharges", values);
      form.resetFields();
      void cache.invalidateQueries({ queryKey: ["offline-recharges"] });
      toast.success("Recharge request submitted for review");
    } catch (e: any) {
      toast.error(e.response?.data?.error || "Unable to submit recharge");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Collapse
      className="mb-5 bg-background-elevated"
      onChange={(keys) => setExpanded(keys.length > 0)}
      items={[
        {
          key: "offline",
          label: "Bank Transfer Recharge Requests",
          children: (
            <div className="space-y-4">
              <Alert
                type="info"
                message="After transferring to the WOW bank account supplied by your account manager, submit the received-payment reference here. Your wallet is credited after verification."
              />
              <Form layout="vertical" form={form} onFinish={submit}>
                <div className="grid sm:grid-cols-3 gap-4">
                  <Form.Item
                    name="amount"
                    label="Amount (INR)"
                    rules={[{ required: true }]}
                  >
                    <InputNumber
                      min={1}
                      max={500000}
                      precision={2}
                      className="w-full"
                    />
                  </Form.Item>
                  <Form.Item
                    name="reference"
                    label="UTR / Bank Reference"
                    rules={[{ required: true }]}
                  >
                    <Input maxLength={100} />
                  </Form.Item>
                  <Form.Item name="notes" label="Notes">
                    <Input maxLength={1000} />
                  </Form.Item>
                </div>
                <Button type="primary" htmlType="submit" loading={busy}>
                  Submit for Review
                </Button>
              </Form>
              {requests.isError ? (
                <Alert
                  type="error"
                  message="Unable to load requests"
                  action={
                    <Button onClick={() => void requests.refetch()}>
                      Retry
                    </Button>
                  }
                />
              ) : (
                <Table
                  rowKey="id"
                  size="small"
                  dataSource={requests.data?.rows ?? []}
                  loading={requests.isFetching}
                  scroll={{ x: 550 }}
                  columns={[
                    {
                      title: "Date",
                      dataIndex: "created_at",
                      render: formatDate,
                    },
                    { title: "Reference", dataIndex: "reference" },
                    {
                      title: "Amount",
                      dataIndex: "amount",
                      render: (v) => formatCurrency(Number(v)),
                    },
                    {
                      title: "Status",
                      dataIndex: "status",
                      render: (v) => (
                        <Tag
                          color={
                            v === "paid"
                              ? "green"
                              : v === "rejected"
                                ? "red"
                                : "orange"
                          }
                        >
                          {v}
                        </Tag>
                      ),
                    },
                    { title: "Review Note", dataIndex: "review_note" },
                  ]}
                  pagination={{
                    current: page,
                    pageSize: 25,
                    total: requests.data?.pagination.total ?? 0,
                    onChange: setPage,
                    showSizeChanger: false,
                  }}
                />
              )}
            </div>
          ),
        },
      ]}
    />
  );
}
