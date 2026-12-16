import {Areas} from "../international-pricing/Areas";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Input,
  Select,
  Table,
  Tag,
  Button,
  Modal,
  Form,
  message,
} from "antd";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/useDebounce";

const coverageLabels: Record<string, string> = {
  available: "Available source data",
  partial: "Partial source coverage",
  not_loaded: "No directory data loaded",
  manual: "Manually added addresses",
};
export function InternationalPostcodes() {
  const qc = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [form] = Form.useForm();
  const create = useMutation({
    mutationFn: async (values: any) =>
      (await api.post("/global-postcodes", values)).data,
    onSuccess: (data) => {
      message.success(
        data.created ? "Postcode added" : "This address record already exists",
      );
      setAddOpen(false);
      setPage(1);
      qc.invalidateQueries({ queryKey: ["global-postcodes"] });
      qc.invalidateQueries({ queryKey: ["global-postcode-countries"] });
    },
    onError: (error: any) =>
      message.error(
        error?.response?.data?.error || "Unable to add postcode. Retry.",
      ),
  });
  const [country, setCountry] = useState("US"),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(1);
  const query = useDebounce(search, 350);
  const countries = useQuery({
    queryKey: ["global-postcode-countries"],
    queryFn: async () => (await api.get("/global-postcodes/countries")).data,
  });
  const rows = useQuery({
    queryKey: ["global-postcodes", country, query, page],
    queryFn: async () =>
      (
        await api.get("/global-postcodes", {
          params: { country, search: query, page, limit: 50 },
        })
      ).data,
  });
  const selected = countries.data?.countries.find(
    (c: any) => c.code === country,
  );
  return (
    <section
      className="space-y-4"
      aria-label="International postcode directory"
    >
      <Alert
        type="info"
        showIcon
        message="Worldwide address directory"
        description="These are address records, not delivery guarantees. Courier partners confirm coverage for the shipment. A missing postcode does not mean the destination is unserviceable; some destinations do not use postcodes."
      />
      <div className="rounded-xl bg-background-elevated border border-border-light p-5 space-y-4">
        <div className="flex flex-wrap gap-4">
          <label className="flex flex-col gap-2 w-full sm:w-80">
            <span>Country / territory</span>
            <Select
              showSearch
              optionFilterProp="label"
              value={country}
              loading={countries.isLoading}
              onChange={(value) => {
                setCountry(value);
                setPage(1);
                setSearch("");
              }}
              options={countries.data?.countries.map((c: any) => ({
                value: c.code,
                label: `${c.name} (${c.code})`,
              }))}
            />
          </label>
          <label className="flex flex-col gap-2 w-full sm:w-80">
            <span>Postcode, locality or region</span>
            <Input
              allowClear
              value={search}
              placeholder="Search within the selected country"
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <Areas/>
          <Button
            type="primary"
            className="self-end"
            onClick={() => {
              form.resetFields();
              form.setFieldsValue({ country });
              setAddOpen(true);
            }}
          >
            Add postcode
          </Button>
        </div>
        {selected && (
          <p>
            <Tag
              color={
                selected.coverage === "partial"
                  ? "orange"
                  : selected.coverage === "available"
                    ? "blue"
                    : "default"
              }
            >
              {coverageLabels[selected.coverage]}
            </Tag>{" "}
            {Number(selected.count).toLocaleString()} locality records{" "}
            {selected.updatedAt &&
              `· Imported ${new Date(selected.updatedAt).toLocaleDateString()}`}
          </p>
        )}
        {selected?.coverage === "not_loaded" && (
          <p role="status">
            This country remains selectable for booking. No postcode dataset is
            loaded here; verify the address and coverage with the courier.
          </p>
        )}
        {selected?.coverage === "partial" && (
          <p>
            Some records are postcode prefixes or locality-level codes. They
            must not be treated as complete delivery postcodes.
          </p>
        )}
      </div>
      {(countries.error || rows.error) && (
        <Alert
          type="error"
          showIcon
          message="Unable to load the directory. Refresh and retry."
        />
      )}
      <div className="themed-table rounded-xl border border-border-light overflow-hidden bg-background-elevated">
        <Table
          loading={rows.isLoading}
          dataSource={rows.data?.records || []}
          rowKey={(r: any) =>
            JSON.stringify([r.postcode, r.locality, r.region, r.district])
          }
          scroll={{ x: 750 }}
          columns={[
            { title: "Postcode", dataIndex: "postcode" },
            { title: "City / locality", dataIndex: "locality" },
            { title: "State / province", dataIndex: "region" },
            { title: "District", dataIndex: "district" },
            {
              title: "Source",
              dataIndex: "source",
              render: (v: string) => (
                <Tag color={v === "Manual" ? "purple" : "default"}>{v}</Tag>
              ),
            },
            {
              title: "Record type",
              dataIndex: "precision",
              render: (v: string) =>
                v === "prefix" ? (
                  <Tag color="orange">Partial code / prefix</Tag>
                ) : (
                  "Postcode"
                ),
            },
          ]}
          locale={{
            emptyText:
              "No matching directory records. Confirm the address with the courier.",
          }}
          pagination={{
            current: page,
            pageSize: 50,
            total: rows.data?.pagination.total || 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
        />
      </div>
      <Modal
        title="Add international postcode"
        open={addOpen}
        onCancel={() => setAddOpen(false)}
        onOk={() => form.submit()}
        confirmLoading={create.isPending}
        destroyOnClose
        okText="Add postcode"
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => create.mutate(values)}
        >
          <Form.Item
            name="country"
            label="Country / territory"
            rules={[{ required: true }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              options={countries.data?.countries.map((c: any) => ({
                value: c.code,
                label: c.name,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="postcode"
            label="Postcode"
            rules={[{ required: true, whitespace: true }]}
          >
            <Input
              maxLength={32}
              placeholder="Preserve leading zeros, letters and spaces"
            />
          </Form.Item>
          <Form.Item
            name="locality"
            label="City / locality"
            rules={[{ required: true, whitespace: true }]}
          >
            <Input maxLength={300} />
          </Form.Item>
          <Form.Item name="region" label="State / province (optional)">
            <Input maxLength={300} />
          </Form.Item>
          <Form.Item name="district" label="District (optional)">
            <Input maxLength={300} />
          </Form.Item>
        </Form>
        <p className="text-xs text-muted">
          Saved as a manual address record. Courier coverage is checked
          separately. Directory imports preserve manual entries.
        </p>
      </Modal>
      <p className="text-sm text-muted">
        Postcode and country data:{" "}
        <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
          GeoNames
        </a>
        , CC BY 4.0. GB full codes contain Royal Mail data © 2022. Coverage and
        accuracy depend on the source; the directory is updated through the
        postcode import job.
      </p>
    </section>
  );
}
