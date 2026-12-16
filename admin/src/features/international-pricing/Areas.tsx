import { useState } from "react";
import {
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Table,
  message,
  Alert,
} from "antd";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useDebounce } from "@/hooks/useDebounce";
import { base, csv, ImportCsv, Help, useOptions, fail } from "./Purchase";
const kinds = [
  "remote",
  "super",
  "island",
  "congestion",
  "blocked",
  "review",
  "zone",
];
const headers = ["country", "code", "locality", "kind", "mode", "zone"];
const options = (values: string[]) =>
  values.map((value) => ({
    value,
    label: value.charAt(0).toUpperCase() + value.slice(1),
  }));
const required = [{ required: true }];
export function Areas() {
  const [open, show] = useState(false),
    [filters, filter] = useState<any>({ page: 1 }),
    [edit, change] = useState<any>(),
    [busy, wait] = useState(false);
  const [form] = Form.useForm();
  const opts = useOptions();
  const params = { ...filters, q: useDebounce(filters.q, 300) };
  const list = useQuery({
    enabled: open,
    queryKey: ["purchase-areas", params],
    queryFn: async () => (await api.get(base + "/areas", { params })).data,
  });
  const set = (key: string, value: any) =>
    filter({ ...filters, [key]: value, page: 1 });
  const countries = opts.data?.countries.map((x: any) => ({
    value: x.code,
    label: x.name + " · " + x.code,
  }));
  const couriers = opts.data?.couriers.map((x: any) => ({
    value: x.id,
    label: x.name + " · " + x.accountName,
  }));
  function start(row?: any) {
    form.resetFields();
    form.setFieldsValue(
      row
        ? { ...row, courier: row.courier_id }
        : {
            courier: filters.courier,
            country: filters.country,
            kind: filters.kind || "remote",
            mode: "exact",
          },
    );
    change(row || {});
  }
  async function apply(fn: () => Promise<any>) {
    wait(true);
    try {
      const r = await fn();
      message.success(
        r.data.count ? r.data.count + " area rules updated" : "Area removed",
      );
      change(undefined);
      await list.refetch();
    } catch (e) {
      fail(e);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Button className="self-end" onClick={() => show(true)}>
        Remote pincode list
      </Button>
      <Modal
        open={open}
        onCancel={() => show(false)}
        width={1100}
        footer={null}
        title={
          <>
            Remote pincodes & zones{" "}
            <Help text="Rules belong to one courier account and service across plans. Choose Zone to see postcode pricing groups." />
          </>
        }
      >
        <div className="flex gap-2 flex-wrap items-center my-4">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: 200 }}
            placeholder="All countries"
            options={countries}
            onChange={(v) => set("country", v)}
          />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            style={{ width: 285 }}
            placeholder="All M5C services"
            options={couriers}
            onChange={(v) => set("courier", v)}
          />
          <Select
            allowClear
            style={{ width: 155 }}
            placeholder="All exceptions"
            options={options(kinds)}
            onChange={(v) => set("kind", v)}
          />
          <Input
            allowClear
            style={{ width: 200 }}
            placeholder="Postcode, city or zone"
            onChange={(e) => set("q", e.target.value)}
          />
          <Button type="primary" onClick={() => start()}>
            Add area
          </Button>
          <Button
            onClick={() =>
              csv("area-template", [
                headers,
                ["GB", "SW1A1AA", "London", "remote", "exact", ""],
              ])
            }
          >
            Sample CSV
          </Button>
          <ImportCsv
            onRead={async ([head, ...body]) => {
              if (!filters.courier)
                throw Error("Select the courier for this upload first");
              if (
                head.join() !== headers.join() ||
                body.some((r) => r.length !== head.length)
              )
                throw Error("Use the sample CSV headers");
              const rows = body.map(
                ([country, code, locality, kind, mode, zone]) => ({
                  country: country.toUpperCase(),
                  code,
                  locality,
                  kind: kind.toLowerCase(),
                  mode: mode.toLowerCase(),
                  zone,
                }),
              );
              Modal.confirm({
                title: "Add " + rows.length + " areas?",
                content: couriers.find((x: any) => x.value === filters.courier)
                  ?.label,
                onOk: () =>
                  apply(() =>
                    api.post(base + "/areas", {
                      courier: filters.courier,
                      rows,
                    }),
                  ),
              });
            }}
          />
          <Help text="Select a courier before importing. Use ISO country codes and keep leading zeros. Duplicate rows stop the full import." />
        </div>
        {(list.error || opts.error) && (
          <Alert type="error" message="Could not load area rules" />
        )}
        <Table
          rowKey="id"
          loading={list.isLoading || busy}
          size="small"
          scroll={{ x: 900, y: 410 }}
          dataSource={list.data?.rows}
          pagination={{
            current: filters.page,
            pageSize: 50,
            total: list.data?.total,
            showSizeChanger: false,
            onChange: (page) => filter({ ...filters, page }),
            showTotal: (t) => t + " areas",
          }}
          columns={[
            { title: "Country", dataIndex: "country" },
            { title: "Postcode", dataIndex: "code" },
            { title: "City", dataIndex: "locality" },
            {
              title: "Courier",
              render: (_, r: any) => r.name + " · " + r.account,
            },
            { title: "Match", dataIndex: "mode" },
            { title: "Rule", render: (_, r: any) => r.kind + " " + r.zone },
            {
              title: "Actions",
              render: (_, r: any) => (
                <>
                  <Button size="small" onClick={() => start(r)}>
                    Edit
                  </Button>{" "}
                  <Popconfirm
                    title="Remove this courier’s rule?"
                    onConfirm={() =>
                      apply(() =>
                        api.delete(base + "/areas/" + r.id, {
                          params: { courier: r.courier_id, version: r.version },
                        }),
                      )
                    }
                  >
                    <Button size="small" danger>
                      Delete
                    </Button>
                  </Popconfirm>
                </>
              ),
            },
          ]}
        />
      </Modal>
      <Modal
        open={!!edit}
        title={edit?.id ? "Edit area" : "Add area"}
        onCancel={() => change(undefined)}
        confirmLoading={busy}
        okText={edit?.id ? "Update" : "Add"}
        onOk={() => form.submit()}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={({ courier, ...row }) =>
            apply(() =>
              api.post(base + "/areas", {
                courier,
                rows: [row],
                original: edit?.id ? edit : undefined,
              }),
            )
          }
        >
          <Form.Item
            name="courier"
            label="Courier & account"
            rules={required}
            tooltip="Change this to transfer the rule to a different service."
          >
            <Select showSearch options={couriers} optionFilterProp="label" />
          </Form.Item>
          <Form.Item
            name="country"
            label="Country"
            rules={required}
            tooltip="Destination country"
          >
            <Select showSearch options={countries} optionFilterProp="label" />
          </Form.Item>
          <div className="grid grid-cols-2 gap-3">
            <Form.Item
              name="code"
              label="Postcode"
              rules={required}
              tooltip="Spaces and hyphens are ignored."
            >
              <Input />
            </Form.Item>
            <Form.Item
              name="locality"
              label="City or suburb"
              tooltip="Used to distinguish zones sharing a postcode."
            >
              <Input />
            </Form.Item>
            <Form.Item
              name="mode"
              label="Match"
              rules={required}
              tooltip="Exact matches the full code. Prefix matches the start. District matches UK postcode districts. Use ? for one character in a pattern."
            >
              <Select
                options={options(["exact", "prefix", "district", "pattern"])}
              />
            </Form.Item>
            <Form.Item
              name="kind"
              label="Rule"
              rules={required}
              tooltip="Zone selects a matrix column. Other rules apply area charges or stop pricing."
            >
              <Select options={options(kinds)} />
            </Form.Item>
          </div>
          <Form.Item noStyle shouldUpdate>
            {() =>
              form.getFieldValue("kind") === "zone" ? (
                <Form.Item
                  name="zone"
                  label="Zone"
                  rules={required}
                  tooltip="Use the exact matrix column name."
                >
                  <Input />
                </Form.Item>
              ) : null
            }
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
