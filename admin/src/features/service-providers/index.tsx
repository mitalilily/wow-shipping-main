import { providerLogos } from "@/lib/providerLogos";
import M5cCredentialCard from "./components/M5cCredentialCard";
import SkynetCredentialCard from "./components/SkynetCredentialCard";
import ShipmozoCredentialCard from "./components/ShipmozoCredentialCard";
import { useEffect, useState } from "react";
import { Button, Switch, Tooltip, Typography, Empty } from "antd";
import {
  Truck,
  CheckCircle2,
  XCircle,
  Plus,
  ShieldCheck,
  ShieldX,
  Info,
  RefreshCw,
  Webhook,
} from "lucide-react";
import ServiceProviderBadge from "@/components/common/ServiceProviderBadge";
import PageHeader from "@/components/common/PageHeader";
import ResponsiveTable, {
  type ResponsiveColumnsType,
} from "@/components/common/ResponsiveTable";
import { useServiceProviders, useUpdateProvider } from "./queries";
import type { ProviderListItem } from "./types";
import { resolveLogoUrl } from "./config";
import ProviderCredentialsExpanded from "./components/ProviderCredentialsExpanded";
import AddProviderModal from "./components/AddProviderModal";

const DEV_MODE_KEY = "devMode";

function useDevMode(): boolean {
  const [enabled, setEnabled] = useState<boolean>(
    () =>
      typeof window !== "undefined" &&
      window.localStorage.getItem(DEV_MODE_KEY) === "true",
  );

  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key === DEV_MODE_KEY) setEnabled(e.newValue === "true");
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return enabled;
}

const { Text } = Typography;

function ProviderLogo({
  name,
  logoUrl,
  slug,
}: {
  name: string;
  logoUrl?: string;
  slug: string;
}) {
  const [failed, setFailed] = useState(false);
  const resolvedUrl = resolveLogoUrl(logoUrl) || providerLogos[slug];

  return (
    <div className="w-9 h-9 rounded-full bg-surface-muted border border-border-light flex items-center justify-center shrink-0 overflow-hidden">
      {resolvedUrl && !failed ? (
        <img
          src={resolvedUrl}
          alt={name}
          className="w-full h-full object-contain bg-white p-1"
          onError={() => setFailed(true)}
        />
      ) : (
        <Truck size={16} className="text-muted" />
      )}
    </div>
  );
}

function CredentialBadge({
  configured,
  label,
}: {
  configured: boolean;
  label: string;
}) {
  if (configured) {
    return (
      <span className="badge-success inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md">
        <ShieldCheck size={13} />
        {label}
      </span>
    );
  }
  return (
    <span className="badge-muted inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md">
      <ShieldX size={13} />
      Not set
    </span>
  );
}

export default function ServiceProvidersPage() {
  const [page, setPage] = useState(1);
  const [addOpen, setAddOpen] = useState(false);
  const devMode = useDevMode();
  const { data, isLoading } = useServiceProviders(page);
  const updateProvider = useUpdateProvider();

  // Which individual switch is mid-flight. Keyed by row + field because a row
  // now has two of them, and `mutation.isPending` alone would spin every
  // switch on the page for one click.
  const [pendingToggle, setPendingToggle] = useState<string | null>(null);

  const providers = data?.providers ?? [];
  const pagination = data?.pagination;

  function handleStatusToggle(provider: ProviderListItem) {
    const newStatus = provider.status === "active" ? "inactive" : "active";
    setPendingToggle(`${provider.id}:status`);
    updateProvider.mutate(
      { id: provider.id, status: newStatus },
      { onSettled: () => setPendingToggle(null) },
    );
  }

  function handlePollToggle(provider: ProviderListItem) {
    setPendingToggle(`${provider.id}:poll`);
    updateProvider.mutate(
      { id: provider.id, pollTracking: !provider.pollTracking },
      { onSettled: () => setPendingToggle(null) },
    );
  }

  const columns: ResponsiveColumnsType<ProviderListItem> = [
    {
      title: "Provider",
      dataIndex: "displayName",
      key: "displayName",
      render: (name: string, record) => (
        <div className="flex items-center gap-3">
          <ProviderLogo
            name={name}
            logoUrl={record.logoUrl}
            slug={record.serviceProvider}
          />
          <div className="min-w-0">
            <Text
              strong
              className="!text-foreground block text-sm leading-tight"
            >
              {name}
            </Text>
            <ServiceProviderBadge
              slug={record.serviceProvider}
              label={record.serviceProviderDisplayName}
            />
          </div>
        </div>
      ),
    },
    {
      title: "Couriers",
      key: "couriers",
      align: "center",
      width: 140,
      render: (_, record) => (
        <div className="text-center">
          <Text strong className="!text-foreground text-sm">
            {record.enabledCouriers}
          </Text>
          <Text className="text-muted text-xs"> / {record.totalCouriers}</Text>
        </div>
      ),
    },
    {
      title: "Credentials",
      key: "credentials",
      render: (_, record) => (
        <div className="space-y-1">
          <CredentialBadge
            configured={!!record.savedCredentials}
            label="Saved securely"
          />
          <div className="text-xs text-muted">
            {["m5c", "skynet"].includes(record.serviceProvider)
              ? "International"
              : record.serviceProvider === "shipmozo"
                ? "Domestic / International"
                : "B2C / B2B"}
          </div>
        </div>
      ),
    },
    {
      // Not every integration needs the poller. Providers that push reliable
      // webhooks are better left alone — polling them just burns rate limit and
      // races the push for the same scan. Off = webhook-only.
      title: "Tracking Updates",
      key: "pollTracking",
      align: "center",
      width: 190,
      render: (_, record) =>
        ["m5c", "skynet"].includes(record.serviceProvider) ? (
          <Tooltip title="Booked international shipments are checked automatically. You can also request live tracking from an order.">
            <span className="badge-primary inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md">
              <RefreshCw size={13} /> Automatic · 5 min
            </span>
          </Tooltip>
        ) : (
          <Tooltip
            title={
              record.pollTracking
                ? "We pull this provider's tracking API every 30 minutes, on top of any webhooks it sends. Turn off once its webhooks are proven."
                : "Webhooks only — the tracking cron skips this provider entirely and makes no API calls for it."
            }
          >
            <div className="inline-flex items-center gap-2">
              <Switch
                size="small"
                checked={record.pollTracking}
                onChange={() => handlePollToggle(record)}
                loading={pendingToggle === `${record.id}:poll`}
              />
              {record.pollTracking ? (
                <span className="badge-primary inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md">
                  <RefreshCw size={13} />
                  Poller + webhooks
                </span>
              ) : (
                <span className="badge-muted inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md">
                  <Webhook size={13} />
                  Webhooks only
                </span>
              )}
            </div>
          </Tooltip>
        ),
    },
    {
      title: "Status",
      key: "status",
      align: "center",
      width: 140,
      render: (_, record) => (
        <div className="flex items-center justify-center gap-2">
          {record.status === "active" ? (
            <span className="badge-success inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md">
              <CheckCircle2 size={14} />
              Active
            </span>
          ) : (
            <span className="badge-muted inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-md">
              <XCircle size={14} />
              Inactive
            </span>
          )}
        </div>
      ),
    },
    {
      title: "Action",
      key: "toggle",
      mobileActions: true,
      align: "right",
      width: 80,
      render: (_, record) => (
        <Switch
          size="small"
          checked={record.status === "active"}
          onChange={() => handleStatusToggle(record)}
          loading={pendingToggle === `${record.id}:status`}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Truck}
        title="Service Providers"
        subtitle="Manage courier integrations and API credentials"
        size="default"
        card={false}
        titleExtra={
          devMode ? (
            <Button
              type="primary"
              icon={<Plus size={14} />}
              onClick={() => setAddOpen(true)}
            >
              Add Provider
            </Button>
          ) : undefined
        }
      />

      <div className="flex items-center gap-2 text-sm text-muted bg-primary-bg border border-primary/10 rounded-lg px-3.5 py-2.5">
        <Info size={15} className="text-primary shrink-0" />
        <span className="hidden sm:inline">
          Expand a row to view or edit credentials (API keys, tokens,
          passwords). Switch
          <strong className="text-foreground"> Tracking Updates </strong>
          off for providers whose webhooks you trust — the tracking cron will
          skip them.
        </span>
        <span className="sm:hidden">
          Tap "View details" to edit credentials. Turn Tracking Updates off for
          webhook-only providers.
        </span>
      </div>

      <ResponsiveTable
        columns={columns}
        dataSource={providers}
        rowKey="id"
        loading={isLoading}
        pagination={
          pagination && pagination.totalPages > 1
            ? {
                current: pagination.page,
                pageSize: pagination.limit,
                total: pagination.total,
                onChange: setPage,
                showSizeChanger: false,
              }
            : false
        }
        locale={{
          emptyText: (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                <span className="text-muted">No service providers found</span>
              }
            />
          ),
        }}
        expandable={{
          expandedRowRender: (record) =>
            record.serviceProvider === "shipmozo" ? (
              <ShipmozoCredentialCard compact />
            ) : record.serviceProvider === "m5c" ? (
              <M5cCredentialCard
                compact
                accountCode={record.credentialAccountCode}
              />
            ) : record.serviceProvider === "skynet" ? (
              <SkynetCredentialCard compact />
            ) : (
              <ProviderCredentialsExpanded provider={record} />
            ),
          rowExpandable: () => true,
        }}
      />

      {devMode && (
        <AddProviderModal open={addOpen} onClose={() => setAddOpen(false)} />
      )}
    </div>
  );
}
