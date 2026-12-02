import { Modal, Form, Input, Select, message } from "antd";
import { useCreateCourier } from "../queries";
import { useServiceProviders } from "../../service-providers/queries";
import { useCourierBrands } from "../../courier-brands/queries";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function AddCourierModal({ open, onClose }: Props) {
  const [form] = Form.useForm();
  const createCourier = useCreateCourier();
  const { data: spData } = useServiceProviders();
  const { data: brandData } = useCourierBrands({ activeOnly: true });
  const providers = spData?.providers ?? [];
  const brands = brandData?.brands ?? [];

  function handleSubmit() {
    form.validateFields().then((values) => {
      createCourier.mutate(
        {
          name: values.name,
          serviceProvider: values.serviceProvider,
          courierType: "delivery",
          brandId: values.brandId ?? null,
          businessType: [values.businessType],
        },
        {
          onSuccess: () => {
            message.success("Courier added successfully");
            handleClose();
          },
        },
      );
    });
  }

  function handleClose() {
    form.resetFields();
    onClose();
  }

  return (
    <Modal
      title="Add Courier"
      open={open}
      onCancel={handleClose}
      onOk={handleSubmit}
      confirmLoading={createCourier.isPending}
      okText="Add Courier"
      width={480}
      destroyOnClose
    >
      <Form
        form={form}
        layout="vertical"
        className="pt-2"
        initialValues={{
          businessType: "b2c",
        }}
      >
        <Form.Item
          name="name"
          label="Courier Name"
          rules={[{ required: true, message: "Courier name is required" }]}
        >
          <Input placeholder="e.g. Delhivery Surface" />
        </Form.Item>

        <Form.Item
          name="serviceProvider"
          label="Service Provider"
          rules={[{ required: true, message: "Service provider is required" }]}
        >
          <Select
            showSearch
            placeholder="Select a provider"
            filterOption={(input, option) =>
              (option?.label ?? "")
                .toLowerCase()
                .includes(input.toLowerCase())
            }
            options={providers.map((p) => ({
              label: p.displayName,
              value: p.serviceProvider,
            }))}
          />
        </Form.Item>

        <Form.Item
          name="brandId"
          label="Courier Brand"
          extra="Decides the logo shown for this courier on the admin and seller panels."
        >
          <Select
            allowClear
            showSearch
            placeholder="Select a brand (optional)"
            filterOption={(input, option) =>
              (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
            }
            options={brands.map((b) => ({ label: b.name, value: b.id }))}
          />
        </Form.Item>

        <Form.Item
          name="businessType"
          label="Business Type"
          rules={[{ required: true, message: "Business type is required" }]}
        >
          <Select
            placeholder="Select business type"
            options={[
              { label: "B2C", value: "b2c" },
              { label: "B2B", value: "b2b" },
            ]}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
