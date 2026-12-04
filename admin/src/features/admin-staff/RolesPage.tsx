import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Space,
  Table,
  Tag,
  message,
} from "antd";
import { ArrowLeft, Pencil, Plus, Search, Trash2 } from "lucide-react";
import {
  useRolePresets,
  useCreatePreset,
  useUpdatePreset,
  useDeletePreset,
} from "./queries";
import PermissionPicker from "./components/PermissionPicker";
import type { RolePreset } from "./types";
export default function RolesPage() {
  const query = useRolePresets(),
    create = useCreatePreset(),
    update = useUpdatePreset(),
    remove = useDeletePreset();
  const [params, setParams] = useSearchParams(),
    [search, setSearch] = useState(""),
    [form] = Form.useForm();
  const editing = query.data?.items.find((r) => r.id === params.get("edit"));
  const open = params.has("create") || !!params.get("edit");
  const [permissions, setPermissions] = useState<string[]>([]);
  useEffect(() => {
    form.resetFields();
    form.setFieldsValue(editing ?? {});
    setPermissions(editing?.permissions ?? []);
  }, [editing, open, form]);
  async function save() {
    try {
      const values = await form.validateFields();
      if (editing)
        await update.mutateAsync({
          id: editing.id,
          payload: { ...values, permissions },
        });
      else await create.mutateAsync({ ...values, permissions });
      setParams({});
      message.success("Role saved");
    } catch (e: any) {
      if (!e.errorFields)
        message.error(e.response?.data?.error || "Unable to save role");
    }
  }
  return open ? (
    <>
      <Button
        icon={<ArrowLeft size={14} />}
        className="mb-5"
        onClick={() => setParams({})}
      >
        Back
      </Button>
      <div className="portal-form-section">
        <h2>{editing ? "Edit Role" : "Create Role"}</h2>
        <Form form={form} layout="vertical" disabled={editing?.isBuiltIn}>
          <div className="grid sm:grid-cols-2 gap-4">
            <Form.Item
              name="name"
              label="Role Name"
              rules={[{ required: true }]}
            >
              <Input />
            </Form.Item>
            <Form.Item name="description" label="Description">
              <Input />
            </Form.Item>
          </div>
        </Form>
        <PermissionPicker
          value={permissions}
          onChange={editing?.isBuiltIn ? () => {} : setPermissions}
        />
        {editing?.isBuiltIn && (
          <Alert
            type="info"
            message="Built-in roles retain their original permissions."
          />
        )}
      </div>
      <div className="portal-form-actions">
        <Button
          type="primary"
          disabled={editing?.isBuiltIn}
          loading={create.isPending || update.isPending}
          onClick={() => void save()}
        >
          Submit
        </Button>
      </div>
    </>
  ) : (
    <section className="portal-panel">
      <div className="portal-toolbar">
        <Button
          type="primary"
          icon={<Plus size={14} />}
          onClick={() => setParams({ create: "1" })}
        >
          Create Role
        </Button>
      </div>
      <div className="portal-table-search">
        <Input
          prefix={<Search size={15} />}
          placeholder="Search records…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <Table
        className="portal-data-table"
        rowKey="id"
        loading={query.isLoading}
        dataSource={(query.data?.items ?? []).filter((r) =>
          r.name.toLowerCase().includes(search.toLowerCase()),
        )}
        columns={[
          {
            title: "#",
            render: (_: unknown, __: RolePreset, i: number) => i + 1,
          },
          { title: "Role Name", dataIndex: "name" },
          { title: "Description", dataIndex: "description" },
          {
            title: "Permissions",
            render: (_: unknown, r: RolePreset) => (
              <Tag>{r.permissions.length}</Tag>
            ),
          },
          {
            title: "Action",
            render: (_: unknown, r: RolePreset) => (
              <Space>
                <Button
                  aria-label={`Edit ${r.name}`}
                  icon={<Pencil size={14} />}
                  onClick={() => setParams({ edit: r.id })}
                />
                <Button
                  aria-label={`Delete ${r.name}`}
                  disabled={r.isBuiltIn}
                  icon={<Trash2 size={14} />}
                  onClick={() =>
                    Modal.confirm({
                      title: "Delete this role?",
                      onOk: () => remove.mutateAsync(r.id),
                    })
                  }
                />
              </Space>
            ),
          },
        ]}
        pagination={{ pageSize: 25 }}
      />
    </section>
  );
}
