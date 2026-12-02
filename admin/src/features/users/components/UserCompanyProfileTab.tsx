import { useEffect, useState } from "react";
import { Button, Form, Input, Modal, Select, message } from "antd";
import {
  Building2,
  Globe,
  Mail,
  Phone,
  MapPin,
  CreditCard,
  Hash,
  Pencil,
} from "lucide-react";
import { CopyButton } from "@/components/common/CopyButton";
import { usePlans } from "@/features/plans/queries";
import { useUpdateUserCompanyProfile } from "../queries";
import type { UpdateCompanyProfilePayload } from "../api";
import type { UserListItem } from "../types";

interface UserCompanyProfileTabProps {
  user: UserListItem;
}

function InfoRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 py-2.5 border-b border-border-light/60 last:border-0">
      <span className="flex items-center gap-2 text-muted text-sm w-36 shrink-0 pt-0.5">
        {icon}
        {label}
      </span>
      <span className="text-sm text-foreground min-w-0">{children}</span>
    </div>
  );
}

export function UserCompanyProfileTab({ user }: UserCompanyProfileTabProps) {
  const [editing, setEditing] = useState(false);
  const [form] = Form.useForm<UpdateCompanyProfilePayload>();
  const updateMutation = useUpdateUserCompanyProfile();
  const { data: plansData } = usePlans({ isActive: true });

  useEffect(() => {
    if (!editing) return;
    form.setFieldsValue({
      name: user.name ?? "",
      businessName: user.businessName ?? "",
      plan: user.plan ?? "basic",
      website: user.website ?? "",
      supportEmail: user.supportEmail ?? "",
      email: user.email ?? "",
      phone: user.phone ?? "",
      contactNumber: user.contactNumber ?? "",
      address: user.address ?? "",
      city: user.city ?? "",
      state: user.state ?? "",
      pincode: user.pincode ?? "",
    });
  }, [editing, form, user]);

  const planOptions = (plansData?.plans ?? []).map((plan) => ({
    value: plan.slug,
    label: `${plan.name} (${plan.slug.toUpperCase()})`,
  }));
  if (user.plan && !planOptions.some((option) => option.value === user.plan)) {
    planOptions.unshift({ value: user.plan, label: user.plan.toUpperCase() });
  }

  async function saveProfile(values: UpdateCompanyProfilePayload) {
    try {
      await updateMutation.mutateAsync({ id: user.id, payload: values });
      message.success("Seller company profile updated");
      setEditing(false);
    } catch (error: any) {
      message.error(error?.response?.data?.error ?? error?.message ?? "Failed to update seller profile");
    }
  }

  return (
    <div className="space-y-4 pt-1">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-foreground">Company Profile</h2>
          <p className="text-xs text-muted mt-0.5">Seller-facing profile data used across the platform</p>
        </div>
        <Button type="default" icon={<Pencil size={14} />} onClick={() => setEditing(true)}>
          Edit
        </Button>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Business Info */}
        <div className="bg-background-elevated border border-border-light rounded-xl p-5">
          <h3 className="text-sm font-semibold text-foreground mb-1">
            Business Information
          </h3>
          <div>
            <InfoRow icon={<Hash size={13} />} label="Company ID">
              {user.sellerCode ? (
                <span className="flex items-center gap-0.5">
                  <span className="font-mono">{user.sellerCode}</span>
                  <CopyButton text={user.sellerCode} title="Copy company ID" />
                </span>
              ) : (
                "—"
              )}
            </InfoRow>
            <InfoRow icon={<Building2 size={13} />} label="Business Name">
              {user.businessName || "—"}
            </InfoRow>
            <InfoRow icon={<Building2 size={13} />} label="Brand Name">
              {user.name || "—"}
            </InfoRow>
            <InfoRow icon={<CreditCard size={13} />} label="Plan">
              <span className="uppercase font-medium">{user.plan || "basic"}</span>
            </InfoRow>
            <InfoRow icon={<Globe size={13} />} label="Website">
              {user.website ? (
                <a
                  href={user.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline"
                >
                  {user.website}
                </a>
              ) : (
                "—"
              )}
            </InfoRow>
          </div>
        </div>

        {/* Contact Info */}
        <div className="bg-background-elevated border border-border-light rounded-xl p-5">
          <h3 className="text-sm font-semibold text-foreground mb-1">
            Contact Details
          </h3>
          <div>
            <InfoRow icon={<Mail size={13} />} label="Support Email">
              {user.supportEmail || "—"}
            </InfoRow>
            <InfoRow icon={<Phone size={13} />} label="Contact Number">
              {user.contactNumber || "—"}
            </InfoRow>
            <InfoRow icon={<Mail size={13} />} label="Account Email">
              {user.email || "—"}
            </InfoRow>
            <InfoRow icon={<Phone size={13} />} label="Account Phone">
              {user.phone || "—"}
            </InfoRow>
          </div>
        </div>
      </div>

      {/* Address */}
      <div className="bg-background-elevated border border-border-light rounded-xl p-5">
        <h3 className="text-sm font-semibold text-foreground mb-1">
          Address
        </h3>
        <div>
          <InfoRow icon={<MapPin size={13} />} label="Address">
            {user.address || "—"}
          </InfoRow>
          <InfoRow icon={<MapPin size={13} />} label="City">
            {user.city || "—"}
          </InfoRow>
          <InfoRow icon={<MapPin size={13} />} label="State">
            {user.state || "—"}
          </InfoRow>
          <InfoRow icon={<MapPin size={13} />} label="Pincode">
            {user.pincode || "—"}
          </InfoRow>
        </div>
      </div>

      <Modal
        title="Edit seller company profile"
        open={editing}
        onCancel={() => setEditing(false)}
        onOk={() => form.submit()}
        okText="Save changes"
        confirmLoading={updateMutation.isPending}
        width={760}
        destroyOnClose
      >
        <p className="text-xs text-muted mb-4">
          Company ID <span className="font-mono">{user.sellerCode ?? "—"}</span> is immutable.
          Other changes are applied from the seller record used by reports, wallet, remittance and future documents.
        </p>
        <Form form={form} layout="vertical" onFinish={saveProfile}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item name="name" label="Brand name" rules={[{ max: 200, message: "Brand name is too long" }]}>
              <Input />
            </Form.Item>
            <Form.Item name="businessName" label="Business name" rules={[{ max: 200, message: "Business name is too long" }]}>
              <Input />
            </Form.Item>
            <Form.Item name="plan" label="Plan" rules={[{ required: true, message: "Select a plan" }]}>
              <Select options={planOptions} showSearch optionFilterProp="label" />
            </Form.Item>
            <Form.Item name="website" label="Website" rules={[{ type: "url", warningOnly: false, message: "Enter a valid URL" }]}>
              <Input placeholder="https://example.com" />
            </Form.Item>
            <Form.Item name="supportEmail" label="Support email" rules={[{ type: "email", message: "Enter a valid email" }]}>
              <Input />
            </Form.Item>
            <Form.Item name="contactNumber" label="Contact number" rules={[{ pattern: /^\d{10}$/, message: "Enter a valid 10-digit phone number" }]}>
              <Input inputMode="numeric" maxLength={10} />
            </Form.Item>
            <Form.Item name="email" label="Account email" rules={[{ required: true, type: "email", message: "Enter a valid account email" }]}>
              <Input />
            </Form.Item>
            <Form.Item name="phone" label="Account phone" rules={[{ pattern: /^\d{10}$/, message: "Enter a valid 10-digit phone number" }]}>
              <Input inputMode="numeric" maxLength={10} />
            </Form.Item>
          </div>
          <Form.Item name="address" label="Address">
            <Input.TextArea rows={2} />
          </Form.Item>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4">
            <Form.Item name="city" label="City"><Input /></Form.Item>
            <Form.Item name="state" label="State"><Input /></Form.Item>
            <Form.Item name="pincode" label="Pincode" rules={[{ pattern: /^\d{6}$/, message: "Enter a valid 6-digit pincode" }]}>
              <Input inputMode="numeric" maxLength={6} />
            </Form.Item>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
