import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Tag,
  Button,
  Switch,
  Typography,
  Select,
  Popconfirm,
  message,
  Modal,
  Input,
} from "antd";
import {
  Plus,
  Trash2,
  Truck,
  CheckCircle2,
  XCircle,
  PackageCheck,
  Pencil,
} from "lucide-react";
import ServiceProviderBadge from "@/components/common/ServiceProviderBadge";
import CourierBrandLogo from "@/components/common/CourierBrandLogo";
import PageHeader from "@/components/common/PageHeader";
import CollapsibleFilters from "@/components/common/CollapsibleFilters";
import ResponsiveTable, {
  type ResponsiveColumnsType,
} from "@/components/common/ResponsiveTable";
import { useDeferredFilters } from "@/hooks/useDeferredFilters";
import {
  useCouriers,
  useDeleteCourier,
  useToggleCourier,
  useUpdateCourier,
  COURIERS_KEY,
} from "./queries";
import { couriersApi } from "./api";
import { useCourierBrands } from "../courier-brands/queries";
import type { CourierListItem } from "./types";
import AddCourierModal from "./components/AddCourierModal";

const { Text } = Typography;

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

export default function CouriersPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const filters = useDeferredFilters(
    {
      serviceProvider: undefined as string | undefined,
      businessType: undefined as string | undefined,
      isEnabled: undefined as string | undefined,
      brandId: undefined as string | undefined,
    },
    () => setPage(1),
  );

  const { data, isLoading } = useCouriers({
    serviceProvider: filters.applied.serviceProvider,
    businessType: filters.applied.businessType,
    isEnabled: filters.applied.isEnabled,
    brandId: filters.applied.brandId,
    page,
    limit: pageSize,
  });
  const { data: brandData } = useCourierBrands({ activeOnly: true });
  const deleteCourier = useDeleteCourier();
  const toggleCourier = useToggleCourier();
  const updateCourier = useUpdateCourier();
  const queryClient = useQueryClient();

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editing, setEditing] = useState<CourierListItem | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [requiresInvoicePdf, setRequiresInvoicePdf] = useState(false);
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  async function saveEdit() {
    if (!editing) return;
    setSavingEdit(true);
    try {
      await updateCourier.mutateAsync({ id: editing.id, payload: { displayName: displayName.trim() || null, requiresInvoicePdf } });
      if (iconFile) await couriersApi.uploadIcon(editing.id, iconFile);
      await queryClient.invalidateQueries({ queryKey: COURIERS_KEY });
      message.success("Courier display updated");
      setEditing(null);
      setIconFile(null);
    } catch (error: any) {
      message.error(error?.response?.data?.error || error?.message || "Could not update courier");
    } finally { setSavingEdit(false); }
  }

  const couriers = data?.couriers ?? [];
  const pagination = data?.pagination;
  const stats = data?.stats;
  const brands = brandData?.brands ?? [];
  const brandOptions = brands.map((b) => ({ label: b.name, value: b.id }));

  function handleToggle(courier: CourierListItem) {
    toggleCourier.mutate(courier.id);
  }

  function handleBrandChange(
    courier: CourierListItem,
    brandId: string | undefined,
  ) {
    updateCourier.mutate(
      { id: courier.id, payload: { brandId: brandId ?? null } },
      {
        onSuccess: () =>
          message.success(brandId ? "Brand updated" : "Brand cleared"),
      },
    );
  }

  function handleDelete(id: string) {
    deleteCourier.mutate(id, {
      onSuccess: () => message.success("Courier deleted"),
    });
  }

  const columns: ResponsiveColumnsType<CourierListItem> = [
    {
      title: "Courier Name",
      dataIndex: "name",
      key: "name",
      render: (name: string, record) => (
        <div className="flex items-center gap-3">
          <CourierBrandLogo
            name={record.brandName ?? name}
            originalName={`${name} ${record.originalName}`}
            logoUrl={record.logo}
          />
          <div className="min-w-0"><Text strong className="!text-foreground">{name}</Text>
            {record.originalName !== name && <div className="text-xs text-slate-500">({record.originalName})</div>}
          </div>
        </div>
      ),
    },
    {
      title: "Brand",
      key: "brand",
      width: 190,
      render: (_, record) => (
        <Select
          allowClear
          showSearch
          size="small"
          className="w-full"
          placeholder="Unmapped"
          value={record.brandId ?? undefined}
          onChange={(val) => handleBrandChange(record, val || undefined)}
          filterOption={(input, option) =>
            (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
          }
          options={brandOptions}
        />
      ),
    },
    {
      title: "Service Provider",
      key: "serviceProvider",
      render: (_, record) => (
        <ServiceProviderBadge
          slug={record.serviceProvider}
          label={record.serviceProviderDisplayName}
        />
      ),
    },
    {
      title: "Business Type",
      dataIndex: "businessType",
      key: "businessType",
      render: (types: string[]) => (
        <div className="flex gap-1">
          {types.map((t) => (
            <Tag key={t} bordered={false}>
              {t.toUpperCase()}
            </Tag>
          ))}
        </div>
      ),
    },
    {
      title: "Status",
      key: "isEnabled",
      align: "center",
      render: (_, record) => (
        <Switch
          checked={record.isEnabled}
          onChange={() => handleToggle(record)}
          loading={toggleCourier.isPending}
          checkedChildren="Enabled"
          unCheckedChildren="Disabled"
        />
      ),
    },
    {
      title: "Action",
      key: "actions",
      align: "right",
      width: 120,
      render: (_, record) => (
        <div className="flex items-center justify-end gap-1">
        <Button size="small" aria-label={`Edit ${record.name}`} icon={<Pencil size={14} />} onClick={() => {
          setEditing(record);
          setDisplayName(record.name === record.originalName ? "" : record.name);
          setRequiresInvoicePdf(record.requiresInvoicePdf);
          setIconFile(null);
        }} />
        <Popconfirm
          title="Delete courier?"
          description={`Are you sure you want to delete "${record.name}"?`}
          onConfirm={() => handleDelete(record.id)}
          okText="Delete"
          okButtonProps={{ danger: true }}
        >
          <Button
            type="text"
            danger
            size="small"
            icon={<Trash2 size={14} />}
            loading={deleteCourier.isPending}
          />
        </Popconfirm>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Truck}
        title="Couriers"
        subtitle="Manage individual courier services across providers"
        size="default"
        stats={
          stats
            ? [
                {
                  icon: Truck,
                  iconColor: "text-indigo-500",
                  value: stats.total,
                  label: "total",
                },
                {
                  icon: CheckCircle2,
                  iconColor: "text-emerald-500",
                  value: stats.enabled,
                  label: "enabled",
                },
                {
                  icon: XCircle,
                  iconColor: "text-red-400",
                  value: stats.disabled,
                  label: "disabled",
                },
                {
                  icon: PackageCheck,
                  iconColor: "text-blue-500",
                  value: stats.delivery,
                  label: "delivery",
                },
              ]
            : undefined
        }
        titleExtra={
          <Button
            type="primary"
            icon={<Plus size={16} />}
            onClick={() => setAddModalOpen(true)}
          >
            Add Courier
          </Button>
        }
        filters={
          <CollapsibleFilters
            activeCount={
              [
                filters.draft.serviceProvider,
                filters.draft.businessType,
                filters.draft.isEnabled,
                filters.draft.brandId,
              ].filter(Boolean).length
            }
            onApply={filters.apply}
            onClearAll={filters.clearAll}
            primary={[
              {
                key: "brandId",
                label: "Brand",
                width: "180px",
                render: (
                  <Select
                    allowClear
                    showSearch
                    placeholder="All brands"
                    value={filters.draft.brandId}
                    onChange={(val) =>
                      filters.setFilter("brandId", val || undefined)
                    }
                    className="w-full"
                    size="middle"
                    filterOption={(input, option) =>
                      (option?.label ?? "")
                        .toLowerCase()
                        .includes(input.toLowerCase())
                    }
                    options={[
                      ...(data?.filters?.unmapped
                        ? [{ label: "Unmapped", value: "unmapped" }]
                        : []),
                      ...(data?.filters?.brands || []).map((b) => ({
                        label: b.name,
                        value: b.id,
                      })),
                    ]}
                  />
                ),
              },
              {
                key: "serviceProvider",
                label: "Provider",
                width: "170px",
                render: (
                  <Select
                    allowClear
                    placeholder="All providers"
                    value={filters.draft.serviceProvider}
                    onChange={(val) =>
                      filters.setFilter("serviceProvider", val || undefined)
                    }
                    className="w-full"
                    size="middle"
                    options={(data?.filters?.providers || []).map((p) => ({
                      label: p.name,
                      value: p.id,
                    }))}
                  />
                ),
              },
              {
                key: "businessType",
                label: "Business Type",
                width: "140px",
                render: (
                  <Select
                    allowClear
                    placeholder="All"
                    value={filters.draft.businessType}
                    onChange={(val) =>
                      filters.setFilter("businessType", val || undefined)
                    }
                    className="w-full"
                    size="middle"
                    options={[
                      { label: "B2C", value: "b2c" },
                      { label: "B2B", value: "b2b" },
                      { label: "International", value: "international" },
                    ]}
                  />
                ),
              },
              {
                key: "isEnabled",
                label: "Status",
                width: "140px",
                render: (
                  <Select
                    allowClear
                    placeholder="All statuses"
                    value={filters.draft.isEnabled}
                    onChange={(val) =>
                      filters.setFilter("isEnabled", val || undefined)
                    }
                    className="w-full"
                    size="middle"
                    options={[
                      { label: "Enabled", value: "true" },
                      { label: "Disabled", value: "false" },
                    ]}
                  />
                ),
              },
            ]}
          />
        }
      />

      <ResponsiveTable
        columns={columns}
        dataSource={couriers}
        rowKey="id"
        loading={isLoading}
        pagination={
          pagination
            ? {
                current: pagination.page,
                pageSize: pagination.limit,
                total: pagination.total,
                onChange: (p, size) => {
                  if (size !== pageSize) {
                    setPageSize(size);
                    setPage(1);
                  } else {
                    setPage(p);
                  }
                },
                showSizeChanger: true,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                showTotal: (total, range) =>
                  `${range[0]}–${range[1]} of ${total}`,
              }
            : false
        }
        locale={{ emptyText: "No couriers found" }}
      />

      <AddCourierModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
      />
      <Modal title="Edit courier display" open={!!editing} onOk={() => void saveEdit()}
        okText="Save changes" okButtonProps={{ loading: savingEdit }}
        onCancel={() => { if (!savingEdit) setEditing(null); }}>
        {editing && <div className="space-y-4 py-3">
          <p className="text-sm text-slate-600">Original service: <strong>{editing.originalName}</strong>. Booking still uses this service.</p>
          <label className="block text-sm font-medium text-slate-800">Name shown to sellers
            <Input className="mt-1" maxLength={100} value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder={editing.originalName} />
          </label>
          <label className="block text-sm font-medium text-slate-800">Courier icon (PNG, JPEG or WebP; max 2 MB)
            <input type="file" accept="image/png,image/jpeg,image/webp" className="mt-2 block w-full text-sm"
              onChange={(event) => setIconFile(event.target.files?.[0] || null)} />
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-800"><input type="checkbox" className="mt-1" checked={requiresInvoicePdf}
            onChange={(event) => setRequiresInvoicePdf(event.target.checked)} />
            Require an invoice PDF when booking B2B with this courier
          </label>
          {editing.logo && <img src={editing.logo} alt="Current courier icon" className="h-12 w-12 rounded-lg object-contain" />}
        </div>}
      </Modal>
    </div>
  );
}
