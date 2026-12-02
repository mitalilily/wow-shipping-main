import { useState } from "react";
import { Button, Popconfirm, Switch, Tag, Typography, message } from "antd";
import { BadgeCheck, Package, Pencil, Plus, Trash2, Truck } from "lucide-react";
import PageHeader from "@/components/common/PageHeader";
import CourierBrandLogo from "@/components/common/CourierBrandLogo";
import ResponsiveTable, { type ResponsiveColumnsType } from "@/components/common/ResponsiveTable";
import { useCourierBrands, useDeleteCourierBrand, useUpdateCourierBrand } from "./queries";
import type { CourierBrandListItem } from "./types";
import BrandModal from "./components/BrandModal";

const { Text } = Typography;

export default function CourierBrandsPage() {
  const { data, isLoading } = useCourierBrands();
  const updateBrand = useUpdateCourierBrand();
  const deleteBrand = useDeleteCourierBrand();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CourierBrandListItem | null>(null);

  const brands = data?.brands ?? [];
  const activeCount = brands.filter((b) => b.isActive).length;
  const mappedCouriers = brands.reduce((sum, b) => sum + b.courierCount, 0);

  function openCreate() {
    setEditing(null);
    setModalOpen(true);
  }

  function openEdit(brand: CourierBrandListItem) {
    setEditing(brand);
    setModalOpen(true);
  }

  function handleToggle(brand: CourierBrandListItem) {
    updateBrand.mutate({ id: brand.id, payload: { isActive: !brand.isActive } });
  }

  function handleDelete(brand: CourierBrandListItem) {
    deleteBrand.mutate(brand.id, {
      onSuccess: (res) => message.success(res.message),
    });
  }

  const columns: ResponsiveColumnsType<CourierBrandListItem> = [
    {
      title: "Brand",
      dataIndex: "name",
      key: "name",
      mobileTitle: true,
      render: (name: string, record) => (
        <div className="flex items-center gap-3">
          <CourierBrandLogo name={name} logoUrl={record.logoUrl} />
          <div className="min-w-0">
            <Text strong className="!text-foreground block text-sm leading-tight">{name}</Text>
            <Text type="secondary" className="text-xs">{record.slug}</Text>
          </div>
        </div>
      ),
    },
    {
      title: "Couriers",
      key: "courierCount",
      align: "center",
      width: 120,
      render: (_, record) => (
        <Tag bordered={false} color={record.courierCount ? "blue" : undefined}>
          {record.courierCount}
        </Tag>
      ),
    },
    {
      title: "Logo URL",
      dataIndex: "logoUrl",
      key: "logoUrl",
      render: (logoUrl: string | null) =>
        logoUrl ? (
          <a
            href={logoUrl}
            target="_blank"
            rel="noreferrer"
            className="text-xs break-all line-clamp-1"
          >
            {logoUrl}
          </a>
        ) : (
          <Text type="secondary" className="text-xs">Not set</Text>
        ),
    },
    {
      title: "Status",
      key: "isActive",
      align: "center",
      width: 130,
      render: (_, record) => (
        <Switch
          checked={record.isActive}
          onChange={() => handleToggle(record)}
          loading={updateBrand.isPending}
          checkedChildren="Active"
          unCheckedChildren="Inactive"
        />
      ),
    },
    {
      title: "Action",
      key: "actions",
      align: "right",
      width: 100,
      render: (_, record) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            type="text"
            size="small"
            icon={<Pencil size={14} />}
            onClick={() => openEdit(record)}
          />
          <Popconfirm
            title="Delete brand?"
            description={
              record.courierCount
                ? `${record.courierCount} courier(s) will be left without a brand.`
                : `Delete "${record.name}"?`
            }
            onConfirm={() => handleDelete(record)}
            okText="Delete"
            okButtonProps={{ danger: true }}
          >
            <Button type="text" danger size="small" icon={<Trash2 size={14} />} loading={deleteBrand.isPending} />
          </Popconfirm>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={BadgeCheck}
        title="Courier Brands"
        subtitle="Brand name and logo shown for couriers across the admin and seller panels"
        size="default"
        stats={[
          { icon: BadgeCheck, iconColor: "text-indigo-500", value: brands.length, label: "brands" },
          { icon: Truck, iconColor: "text-emerald-500", value: activeCount, label: "active" },
          { icon: Package, iconColor: "text-blue-500", value: mappedCouriers, label: "couriers mapped" },
        ]}
        titleExtra={
          <Button type="primary" icon={<Plus size={16} />} onClick={openCreate}>
            Add Brand
          </Button>
        }
      />

      <ResponsiveTable
        columns={columns}
        dataSource={brands}
        rowKey="id"
        loading={isLoading}
        pagination={false}
        locale={{ emptyText: "No courier brands yet" }}
      />

      <BrandModal open={modalOpen} brand={editing} onClose={() => setModalOpen(false)} />
    </div>
  );
}
