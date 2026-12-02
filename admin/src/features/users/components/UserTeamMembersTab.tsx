import { useState } from "react";
import {
  Button,
  Modal,
  Form,
  Input,
  Checkbox,
  Popconfirm,
  Tag,
  message,
  Empty,
} from "antd";
import { UserPlus, Trash2, KeyRound, ShieldCheck } from "lucide-react";
import {
  useUserTeamMembers,
  useCreateUserTeamMember,
  useDeleteUserTeamMember,
  useUpdateUserTeamMemberPermissions,
} from "../queries";
import type { TeamMember, CreateTeamMemberPayload } from "../types";
import { TempPasswordModal } from "./TempPasswordModal";
import { usersApi } from "../api";
import ResponsiveTable from "@/components/common/ResponsiveTable";
import { formatDateTime } from "@/lib/utils";

interface UserTeamMembersTabProps {
  userId: string;
  ownerName: string;
}

const permissionGroups = [
  {
    title: "Orders",
    items: [
      { key: "orders.view", label: "View orders" },
      { key: "orders.create", label: "Create orders" },
      { key: "orders.manage", label: "Cancel/manage" },
      { key: "orders.b2c", label: "B2C orders" },
      { key: "orders.b2b", label: "B2B orders" },
    ],
  },
  {
    title: "Finance",
    items: [
      { key: "wallet.view", label: "Wallet" },
      { key: "cod.view", label: "COD remittance" },
      { key: "billing.view", label: "Billings" },
    ],
  },
  {
    title: "Visibility",
    items: [
      { key: "channels.view", label: "Channels" },
      { key: "analytics.view", label: "Analytics" },
      { key: "reports.view", label: "Reports" },
      { key: "ndr.view", label: "NDR" },
      { key: "rto.view", label: "RTO" },
      { key: "tools.view", label: "Tools" },
      { key: "support.view", label: "Support" },
      { key: "settings.view", label: "Settings" },
    ],
  },
] as const;

const defaultPermissions = permissionGroups.flatMap((group) =>
  group.items.map((item) => item.key),
);

export function UserTeamMembersTab({ userId, ownerName }: UserTeamMembersTabProps) {
  const { data, isLoading } = useUserTeamMembers(userId);
  const createMutation = useCreateUserTeamMember(userId);
  const deleteMutation = useDeleteUserTeamMember(userId);
  const updatePermissionsMutation = useUpdateUserTeamMemberPermissions(userId);

  const [addOpen, setAddOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [tempPwd, setTempPwd] = useState<{
    member: TeamMember;
    password: string;
  } | null>(null);
  const [form] = Form.useForm<CreateTeamMemberPayload>();
  const [permissionForm] = Form.useForm<{ permissions: string[] }>();

  const members = data?.members ?? [];

  async function handleCreate(values: CreateTeamMemberPayload) {
    try {
      const result = await createMutation.mutateAsync({
        ...values,
        phone: values.phone || undefined,
        permissions: values.permissions ?? [],
      });
      message.success("Team member added");
      // Reveal the password the admin just set so they can share it
      setTempPwd({ member: result.member, password: values.password });
      form.resetFields();
      setAddOpen(false);
    } catch (err) {
      message.error((err as { message?: string })?.message ?? "Failed to add member");
    }
  }

  async function handleResetMember(member: TeamMember) {
    try {
      const result = await usersApi.resetPassword(member.id);
      setTempPwd({ member, password: result.tempPassword });
    } catch (err) {
      message.error((err as { message?: string })?.message ?? "Failed to reset password");
    }
  }

  async function handleDelete(member: TeamMember) {
    try {
      await deleteMutation.mutateAsync(member.id);
      message.success("Team member removed");
    } catch (err) {
      message.error((err as { message?: string })?.message ?? "Failed to remove member");
    }
  }

  function openPermissionEditor(member: TeamMember) {
    setEditingMember(member);
    permissionForm.setFieldsValue({ permissions: member.permissions ?? [] });
  }

  async function handleUpdatePermissions(values: { permissions: string[] }) {
    if (!editingMember) return;
    try {
      await updatePermissionsMutation.mutateAsync({
        memberId: editingMember.id,
        permissions: values.permissions ?? [],
      });
      message.success("Permissions updated");
      setEditingMember(null);
      permissionForm.resetFields();
    } catch (err) {
      message.error((err as { message?: string })?.message ?? "Failed to update permissions");
    }
  }

  return (
    <div className="pt-1 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-foreground">Team Members</h3>
          <p className="text-xs text-muted mt-0.5">
            Sub-accounts under <span className="font-medium">{ownerName}</span>. They share the
            same orders, wallet, and settings.
          </p>
        </div>
        <Button
          type="primary"
          icon={<UserPlus size={14} />}
          onClick={() => setAddOpen(true)}
        >
          Add member
        </Button>
      </div>

      <ResponsiveTable<TeamMember>
        rowKey="id"
        loading={isLoading}
        dataSource={members}
        pagination={false}
        size="middle"
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="No team members yet"
            />
          ),
        }}
        columns={[
          {
            title: "Name",
            dataIndex: "name",
            render: (_, m) => (
              <div>
                <div className="font-medium text-foreground">
                  {m.name || `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || "—"}
                </div>
                <div className="text-xs text-muted">{m.email ?? "—"}</div>
              </div>
            ),
          },
          {
            title: "Phone",
            dataIndex: "phone",
            render: (v) => v ?? <span className="text-muted">—</span>,
          },
          {
            title: "Role",
            dataIndex: "teamRole",
            render: (v) => <Tag color="blue">{v}</Tag>,
          },
          {
            title: "Permissions",
            dataIndex: "permissions",
            render: (v: string[] | undefined) => (
              <Tag bordered={false}>{v?.length ?? 0} selected</Tag>
            ),
          },
          {
            title: "Last login",
            dataIndex: "lastLogin",
            render: (v) =>
              v ? (
                formatDateTime(v)
              ) : (
                <span className="text-muted">Never</span>
              ),
          },
          {
            title: "Actions",
            key: "actions",
            align: "right",
            render: (_, m) => (
              <div className="flex items-center justify-end gap-1">
                <Button
                  size="small"
                  icon={<ShieldCheck size={12} />}
                  onClick={() => openPermissionEditor(m)}
                >
                  Edit permissions
                </Button>
                <Button
                  size="small"
                  icon={<KeyRound size={12} />}
                  onClick={() => handleResetMember(m)}
                >
                  Reset password
                </Button>
                <Popconfirm
                  title="Remove this team member?"
                  okText="Remove"
                  okButtonProps={{ danger: true }}
                  onConfirm={() => handleDelete(m)}
                >
                  <Button
                    size="small"
                    danger
                    icon={<Trash2 size={12} />}
                  />
                </Popconfirm>
              </div>
            ),
          },
        ]}
      />

      <Modal
        title="Add team member"
        open={addOpen}
        onCancel={() => {
          setAddOpen(false);
          form.resetFields();
        }}
        onOk={() => form.submit()}
        okText="Add member"
        confirmLoading={createMutation.isPending}
        destroyOnClose
        width={760}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleCreate}
          requiredMark={false}
          className="pt-2"
          initialValues={{ permissions: defaultPermissions }}
        >
          <div className="grid grid-cols-2 gap-x-3">
            <Form.Item
              label="First name"
              name="firstName"
              rules={[{ required: true, message: "Required" }]}
            >
              <Input placeholder="Anita" />
            </Form.Item>
            <Form.Item
              label="Last name"
              name="lastName"
              rules={[{ required: true, message: "Required" }]}
            >
              <Input placeholder="Sharma" />
            </Form.Item>
          </div>
          <Form.Item
            label="Email"
            name="email"
            rules={[
              { required: true, message: "Required" },
              { type: "email", message: "Valid email required" },
            ]}
          >
            <Input placeholder="anita@example.com" />
          </Form.Item>
          <Form.Item
            label="Phone (optional)"
            name="phone"
            rules={[
              {
                pattern: /^\d{10}$/,
                message: "Enter a valid 10-digit phone",
              },
            ]}
          >
            <Input placeholder="9876543210" />
          </Form.Item>
          <Form.Item
            label="Initial password"
            name="password"
            rules={[
              { required: true, message: "Required" },
              { min: 8, message: "Min 8 characters" },
            ]}
            extra="Share this with the team member. They can change it later from Settings → Change Password."
          >
            <Input placeholder="Min 8 characters" />
          </Form.Item>
          <Form.Item
            label="Permission and visibility scope"
            name="permissions"
            rules={[{ type: "array" }]}
          >
            <Checkbox.Group className="w-full">
              <div className="grid gap-3 md:grid-cols-3">
                {permissionGroups.map((group) => (
                  <div key={group.title} className="rounded-lg border border-border-light bg-background-elevated p-3">
                    <p className="mb-2 text-[11px] font-semibold uppercase text-muted">
                      {group.title}
                    </p>
                    <div className="space-y-1.5">
                      {group.items.map((item) => (
                        <Checkbox key={item.key} value={item.key} className="!ml-0 block text-xs">
                          {item.label}
                        </Checkbox>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Checkbox.Group>
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="Edit permissions"
        open={!!editingMember}
        onCancel={() => {
          setEditingMember(null);
          permissionForm.resetFields();
        }}
        onOk={() => permissionForm.submit()}
        okText="Save permissions"
        confirmLoading={updatePermissionsMutation.isPending}
        destroyOnClose
        width={760}
      >
        <div className="mb-3 rounded-lg border border-border-light bg-background-muted/40 px-3 py-2 text-sm">
          <span className="font-medium text-foreground">
            {editingMember?.name ?? editingMember?.email ?? "Team member"}
          </span>
          <span className="ml-2 text-xs text-muted">
            {(editingMember?.permissions ?? []).length} currently selected
          </span>
        </div>
        <Form
          form={permissionForm}
          layout="vertical"
          onFinish={handleUpdatePermissions}
          requiredMark={false}
          initialValues={{ permissions: editingMember?.permissions ?? [] }}
        >
          <Form.Item
            label="Permission and visibility scope"
            name="permissions"
            rules={[{ type: "array" }]}
          >
            <Checkbox.Group className="w-full">
              <div className="grid gap-3 md:grid-cols-3">
                {permissionGroups.map((group) => (
                  <div key={group.title} className="rounded-lg border border-border-light bg-background-elevated p-3">
                    <p className="mb-2 text-[11px] font-semibold uppercase text-muted">
                      {group.title}
                    </p>
                    <div className="space-y-1.5">
                      {group.items.map((item) => (
                        <Checkbox key={item.key} value={item.key} className="!ml-0 block text-xs">
                          {item.label}
                        </Checkbox>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Checkbox.Group>
          </Form.Item>
        </Form>
      </Modal>

      {tempPwd && (
        <TempPasswordModal
          open
          onClose={() => setTempPwd(null)}
          targetName={tempPwd.member.name ?? tempPwd.member.email ?? "team member"}
          password={tempPwd.password}
        />
      )}
    </div>
  );
}
