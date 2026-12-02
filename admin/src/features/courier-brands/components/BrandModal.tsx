import { useEffect } from "react";
import { Modal, Form, Input, Switch, message } from "antd";
import CourierBrandLogo from "@/components/common/CourierBrandLogo";
import { useCreateCourierBrand, useUpdateCourierBrand } from "../queries";
import type { CourierBrandListItem } from "../types";

interface Props {
  open: boolean;
  /** Null → create mode. */
  brand: CourierBrandListItem | null;
  onClose: () => void;
}

interface FormValues {
  name: string;
  slug?: string;
  logoUrl?: string;
  isActive: boolean;
}

export default function BrandModal({ open, brand, onClose }: Props) {
  const [form] = Form.useForm<FormValues>();
  const createBrand = useCreateCourierBrand();
  const updateBrand = useUpdateCourierBrand();
  const isEdit = Boolean(brand);

  // Live preview of whatever URL is currently typed.
  const logoUrl = Form.useWatch("logoUrl", form);
  const name = Form.useWatch("name", form);

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      name: brand?.name ?? "",
      slug: brand?.slug ?? "",
      logoUrl: brand?.logoUrl ?? "",
      isActive: brand?.isActive ?? true,
    });
    // Keyed on the brand id, not the object: a list refetch hands back a new
    // object and would otherwise reset the fields mid-edit.
  }, [open, brand?.id, form]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleSubmit() {
    form.validateFields().then((values) => {
      const payload = {
        name: values.name,
        logoUrl: values.logoUrl?.trim() || null,
        isActive: values.isActive,
      };

      if (isEdit && brand) {
        updateBrand.mutate(
          { id: brand.id, payload },
          {
            onSuccess: () => {
              message.success("Brand updated");
              handleClose();
            },
          },
        );
      } else {
        createBrand.mutate(
          { ...payload, slug: values.slug?.trim() || undefined },
          {
            onSuccess: () => {
              message.success("Brand added");
              handleClose();
            },
          },
        );
      }
    });
  }

  function handleClose() {
    form.resetFields();
    onClose();
  }

  return (
    <Modal
      title={isEdit ? "Edit Courier Brand" : "Add Courier Brand"}
      open={open}
      onCancel={handleClose}
      onOk={handleSubmit}
      confirmLoading={createBrand.isPending || updateBrand.isPending}
      okText={isEdit ? "Save" : "Add Brand"}
      width={480}
      destroyOnClose
    >
      <Form form={form} layout="vertical" className="pt-2" initialValues={{ isActive: true }}>
        <Form.Item
          name="name"
          label="Brand Name"
          rules={[{ required: true, message: "Brand name is required" }]}
        >
          <Input placeholder="e.g. Blue Dart" />
        </Form.Item>

        {!isEdit && (
          <Form.Item
            name="slug"
            label="Slug"
            extra="Optional — derived from the name when left blank. Cannot be changed later."
          >
            <Input placeholder="e.g. bluedart" />
          </Form.Item>
        )}

        <Form.Item name="logoUrl" label="Logo URL" extra="Public image URL, square works best.">
          <Input placeholder="https://…" />
        </Form.Item>

        <div className="flex items-center gap-3 mb-4 -mt-2">
          <CourierBrandLogo name={name} logoUrl={logoUrl} />
          <span className="text-xs text-muted">Preview</span>
        </div>

        <Form.Item
          name="isActive"
          label="Active"
          valuePropName="checked"
          extra="Inactive brands stay mapped but are hidden from the brand picker."
        >
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}
