import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Modal, Switch } from "antd";
import { SellerSelect } from "@/components/dashboard/SellerControls";
import { useDemoSetting } from "./useDemoSetting";
import {
  SettingField,
  SettingToggle,
  SettingsTable,
  SettingsStatus,
} from "./DemoSettingsUI";
const couriers = ["Delhivery", "DTDC", "Blue Dart"];
const params = [
  "Payment Mode",
  "Shipping fee payment mode",
  "Order Value",
  "Product SKU",
  "Order Quantity",
  "Product Category",
  "Order Tags",
  "Order Channel",
  "Weight",
  "Dangerous Goods",
  "Order Journey Type",
  "Pickup Location",
  "Pincodes",
  "City",
  "State",
  "Zone",
  "Shipping Distance",
  "AWB Assigned Time",
  "Block Next Rules",
];
const groups = [
  { name: "ORDER RELATED", items: params.slice(0, 11) },
  { name: "PICKUP AND DELIVERY LOCATION RELATED", items: params.slice(11, 17) },
  { name: "OTHER PARAMETERS", items: params.slice(17) },
];
const descriptions: Record<string, string> = {
  "courier-priority":
    "Set your courier priority ranking on basis of which they will be assigned to orders during bulk courier assignment. The same preference appears when shipping single orders.",
  "courier-selection":
    "Activate or deactivate couriers as per business preferences. Inactive couriers will be excluded from single or bulk shipping options.",
  "courier-rules":
    "Gain more shipping control by creating custom courier rules which will be auto-applied during bulk shipments",
  "courier-activity-logs":
    "Records of courier activation & deactivation actions",
  "courier-auto-assignment":
    "When an order is self created or synced from the integration channel it will be auto assigned with the serviceable courier partners as per courier priority in courier management settings.",
  "pincode-block-list":
    "Block delivery to specific pincodes across your entire account. Blocked pincodes prevent sample order creation and courier assignment.",
};
export function DemoCourierSettings({ section }: { section: string }) {
  const qc = useQueryClient(),
    { value, setValue, save, pending, notice, setNotice } = useDemoSetting<
      Record<string, any>
    >(section, {
      mode: "Recommended",
      ranking: couriers,
      enabled: false,
      pincodes: [],
      rules: [],
      couriers: Object.fromEntries(couriers.map((c) => [c, true])),
      logs: [],
    });
  const [term, setTerm] = useState(""),
    [status, setStatus] = useState(
      section === "courier-rules" ? "Active" : "All Couriers",
    ),
    [sort, setSort] = useState("Alphabetical"),
    [filtering, setFiltering] = useState(false),
    [region, setRegion] = useState("All Regions"),
    [weight, setWeight] = useState("All Weights"),
    [mode, setMode] = useState("All Modes"),
    [rule, setRule] = useState<any>(),
    [step, setStep] = useState(1),
    [archive, setArchive] = useState(false),
    [pin, setPin] = useState(""),
    [help, setHelp] = useState(false);
  const selection = qc.getQueryData<any>(["demo-workspace"])?.settings?.[
    "courier-selection"
  ];
  const title =
    section === "courier-auto-assignment"
      ? "Auto Assignment of Orders"
      : section
          .split("-")
          .map((s) => s[0].toUpperCase() + s.slice(1))
          .join(" ");
  const rank = (ranking: string[], set: (v: string[]) => void) => (
    <div className="seller-courier-ranking">
      {ranking.map((name, i) => (
        <div
          key={name}
          draggable
          onDragStart={(e) => e.dataTransfer.setData("text/plain", name)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const dragged = e.dataTransfer.getData("text/plain");
            if (!ranking.includes(dragged)) return;
            const next = ranking.filter((c) => c !== dragged);
            next.splice(i, 0, dragged);
            set(next);
          }}
        >
          <span>{i + 1}</span>
          <strong>{name}</strong>
          <small>Min. weight 0.50 kg</small>
          <button
            type="button"
            aria-label={`Move ${name} up`}
            disabled={i === 0}
            onClick={() => {
              const next = [...ranking];
              [next[i - 1], next[i]] = [next[i], next[i - 1]];
              set(next);
            }}
          >
            ↑
          </button>
          <button
            type="button"
            aria-label={`Move ${name} down`}
            disabled={i === ranking.length - 1}
            onClick={() => {
              const next = [...ranking];
              [next[i + 1], next[i]] = [next[i], next[i + 1]];
              set(next);
            }}
          >
            ↓
          </button>
        </div>
      ))}
    </div>
  );
  const modes = (
    selected: string,
    onSelect: (s: string) => void,
    options = ["Fastest", "Cheapest", "Recommended", "Best Rated", "Custom"],
  ) => (
    <div className="seller-courier-modes">
      {options.map((name, i) => (
        <button
          type="button"
          className={selected === name ? "selected" : ""}
          key={name}
          onClick={() => onSelect(name)}
        >
          <span>{["⚡", "₹", "★", "✓", "☷"][i]}</span>
          {name}
        </button>
      ))}
    </div>
  );
  const addPins = (values: string[]) => {
    const next = [
      ...new Set([
        ...value.pincodes,
        ...values.map((s) => s.trim()).filter(Boolean),
      ]),
    ];
    if (next.some((s) => !/^\d{6}$/.test(s))) {
      setNotice("Enter valid six-digit pincodes.");
      return;
    }
    void save({ ...value, pincodes: next });
    setPin("");
  };
  const beginRule = () => {
    setRule({
      name: "",
      shippingType: "Domestic",
      schedule: false,
      starts: "",
      ends: "",
      parameters: {},
      mode: "Custom",
      ranking: [],
      restricted: [],
      active: true,
    });
    setStep(1);
  };
  const dismissRule = () =>
    Modal.confirm({
      title: "Are you sure you want to leave this page?",
      content: "You will lose any unsaved data.",
      okText: "Yes, Leave",
      cancelText: "Don't Leave",
      onOk: () => setRule(undefined),
    });
  const body = () => {
    if (section === "courier-priority")
      return (
        <>
          {modes(value.mode, (mode) => setValue({ ...value, mode }))}
          {value.mode === "Custom" ? (
            rank(value.ranking, (ranking) => setValue({ ...value, ranking }))
          ) : (
            <p className="seller-courier-mode-note">
              {value.mode === "Recommended"
                ? "Recommended: Allow the AI to choose the best couriers based on ratings, pricing, pickup and delivery performance."
                : `${value.mode}: Use the corresponding sample courier priority.`}
            </p>
          )}
          <button
            className="wow-primary"
            disabled={pending}
            onClick={() => void save()}
          >
            Save
          </button>
        </>
      );
    if (section === "courier-selection") {
      const rows = couriers
        .filter(
          (c) =>
            (mode === "All Modes" || mode === "Surface") &&
            (weight === "All Weights" || weight === "0.5 kg") &&
            c.toLowerCase().includes(term.toLowerCase()) &&
            (status === "All Couriers" ||
              (status === "Active") === value.couriers[c]),
        )
        .sort((a, b) =>
          sort === "Alphabetical" ? a.localeCompare(b) : b.localeCompare(a),
        );
      return (
        <>
          <div className="seller-filter-row">
            <input
              placeholder="Search Courier"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
            <SellerSelect
              label="Courier status"
              value={status}
              options={["All Couriers", "Active", "Inactive"]}
              onChange={setStatus}
            />
            <button
              className="seller-button"
              onClick={() => setFiltering(true)}
            >
              More Filters
            </button>
            <SellerSelect
              label="Sort By"
              value={sort}
              options={["Alphabetical", "Reverse Alphabetical"]}
              onChange={setSort}
            />
          </div>
          <p>
            {region !== "All Regions" && region !== "Domestic"
              ? 0
              : rows.length}{" "}
            Courier Found
          </p>
          <SettingsTable
            rows={region !== "All Regions" && region !== "Domestic" ? [] : rows}
            columns={[
              {
                title: "Courier Name",
                render: (c) => (
                  <strong>
                    {c}
                    <small>Surface · Min. weight 0.50 kg</small>
                  </strong>
                ),
              },
              { title: "Region", render: () => "Domestic" },
              {
                title: "Status",
                render: (c) => (
                  <span
                    className={`demo-badge ${value.couriers[c] ? "status-approved" : ""}`}
                  >
                    {value.couriers[c] ? "ACTIVE" : "INACTIVE"}
                  </span>
                ),
              },
              {
                title: "Action",
                render: (c) => (
                  <div className="demo-row-actions">
                    <Switch
                      aria-label={`Enable ${c}`}
                      checked={value.couriers[c]}
                      disabled={pending}
                      onChange={(enabled) =>
                        void save({
                          ...value,
                          couriers: { ...value.couriers, [c]: enabled },
                          logs: [
                            {
                              id: crypto.randomUUID(),
                              courier: c,
                              action: enabled ? "ENABLED" : "DISABLED",
                              at: new Date().toISOString(),
                              user: "Demo Seller",
                            },
                            ...value.logs,
                          ],
                        })
                      }
                    />
                    <button
                      className="seller-button"
                      onClick={() =>
                        Modal.info({
                          title: c,
                          content:
                            "Sample domestic courier. Live booking is disabled.",
                        })
                      }
                    >
                      View Details
                    </button>
                  </div>
                ),
              },
            ]}
          />
          <Modal
            title="Filters"
            open={filtering}
            onCancel={() => setFiltering(false)}
            onOk={() => setFiltering(false)}
            okText="Apply Filter"
          >
            <div className="wow-field-grid">
              <SellerSelect
                label="Region"
                value={region}
                options={["All Regions", "Domestic", "International"]}
                onChange={setRegion}
              />
              <SellerSelect
                label="Mode"
                value={mode}
                options={["All Modes", "Surface", "Air"]}
                onChange={setMode}
              />
              <SellerSelect
                label="Weight"
                value={weight}
                options={["All Weights", "0.5 kg", "1 kg", "2 kg"]}
                onChange={setWeight}
              />
            </div>
          </Modal>
        </>
      );
    }
    if (section === "courier-activity-logs")
      return (
        <SettingsTable
          rows={selection?.logs || []}
          columns={[
            { title: "Courier Name", render: (r) => r.courier },
            {
              title: "Created at",
              render: (r) => new Date(r.at).toLocaleString("en-IN"),
            },
            { title: "Action", render: (r) => r.action },
            { title: "User", render: (r) => r.user },
          ]}
        />
      );
    if (section === "courier-auto-assignment")
      return (
        <>
          <SettingToggle
            label="Enable Auto Assignment of Orders"
            checked={value.enabled}
            onChange={(enabled) => setValue({ ...value, enabled })}
          />
          <button className="seller-button" onClick={() => setHelp(true)}>
            How does it work?
          </button>
          <button
            className="wow-primary"
            disabled={pending}
            onClick={() => void save()}
          >
            Save
          </button>
        </>
      );
    if (section === "pincode-block-list")
      return (
        <>
          <SettingToggle
            label="Enable Pincode Blocking"
            checked={value.enabled}
            onChange={(enabled) => void save({ ...value, enabled })}
          />
          <section className="seller-setting-section">
            <h3>Manage Blocked Pincodes</h3>
            <p>Upload via CSV</p>
            <div className="demo-row-actions">
              <label className="seller-button">
                ↑ Upload Blocked Pincodes
                <input
                  className="sr-only"
                  type="file"
                  accept=".csv"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file)
                      addPins(
                        (await file.text())
                          .split(/[,\r\n]+/)
                          .filter((s) => !/^pincode$/i.test(s.trim())),
                      );
                  }}
                />
              </label>
              <button
                className="seller-button"
                onClick={() => {
                  const url = URL.createObjectURL(
                      new Blob(["Pincode\n110030\n"], { type: "text/csv" }),
                    ),
                    a = document.createElement("a");
                  a.href = url;
                  a.download = "sample-blocked-pincodes.csv";
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                ↓ Download sample CSV
              </button>
            </div>
            <p>OR</p>
            <h3>Add Pincode Manually</h3>
            <div className="seller-filter-row">
              <input
                placeholder="Enter 6-digit pincode (e.g. 110030)"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
              <button
                className="wow-primary"
                disabled={!pin.trim() || pending}
                onClick={() => addPins(pin.split(","))}
              >
                Add Pincode
              </button>
            </div>
            <p>You can also paste multiple comma-separated pincodes</p>
            <div className="seller-pincode-chips">
              {value.pincodes.map((p: string) => (
                <button
                  className="seller-button"
                  key={p}
                  onClick={() =>
                    void save({
                      ...value,
                      pincodes: value.pincodes.filter((s: string) => s !== p),
                    })
                  }
                >
                  {p} ×
                </button>
              ))}
            </div>
          </section>
          <button className="seller-button" onClick={() => setHelp(true)}>
            How does it work?
          </button>
        </>
      );
    if (section === "courier-rules") {
      const rows = value.rules.filter(
        (r: any) =>
          r.name.toLowerCase().includes(term.toLowerCase()) &&
          (status === "All" || (status === "Active") === r.active),
      );
      return (
        <>
          <div className="demo-row-actions seller-courier-rule-actions">
            <button className="seller-button" onClick={() => setArchive(true)}>
              Archive Courier Rules
            </button>
            <button className="wow-primary" onClick={beginRule}>
              + Add New Rule
            </button>
          </div>
          <div className="seller-filter-row">
            <input
              placeholder="Search Rule"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
            <SellerSelect
              label="Rule status"
              value={status}
              options={["Active", "Inactive", "All"]}
              onChange={setStatus}
            />
          </div>
          <p>{rows.length} Rule Found</p>
          <SettingsTable
            rows={rows}
            empty="No rules found"
            columns={[
              { title: "Rule Name", render: (r) => <strong>{r.name}</strong> },
              {
                title: "Parameters",
                render: (r) =>
                  Object.entries(r.parameters)
                    .map(([key, v]) => `${key}: ${v}`)
                    .join(" · "),
              },
              {
                title: "Courier Priority",
                render: (r) =>
                  r.mode === "Custom" ? r.ranking.join(" → ") : r.mode,
              },
              {
                title: "Status",
                render: (r) => (
                  <Switch
                    aria-label={`Active ${r.name}`}
                    checked={r.active}
                    disabled={pending}
                    onChange={(active) =>
                      void save({
                        ...value,
                        rules: value.rules.map((i: any) =>
                          i.id === r.id ? { ...i, active } : i,
                        ),
                      })
                    }
                  />
                ),
              },
            ]}
          />
          <Modal
            title="Archive Courier Rules"
            open={archive}
            onCancel={() => setArchive(false)}
            footer={null}
          >
            <p>
              {value.rules.filter((r: any) => !r.active).length} inactive sample
              rules
            </p>
            {value.rules
              .filter((r: any) => !r.active)
              .map((r: any) => (
                <p key={r.id}>{r.name}</p>
              ))}
          </Modal>
        </>
      );
    }
    return null;
  };
  return (
    <>
      <h2>{title}</h2>
      <p>{descriptions[section]}</p>
      {body()}
      <SettingsStatus notice={notice} />
      <Modal
        title="How does it work?"
        open={help}
        onCancel={() => setHelp(false)}
        footer={null}
      >
        <p>{descriptions[section]}</p>
        <p>
          This applies to sample orders only. Live courier booking remains
          disabled.
        </p>
      </Modal>
      <Modal
        title="Add New Rule"
        open={!!rule}
        onCancel={dismissRule}
        width="80vw"
        footer={
          rule ? (
            <div className="demo-row-actions">
              <button
                className="seller-button"
                disabled={step === 1}
                onClick={() => setStep(step - 1)}
              >
                ← Back
              </button>
              <button className="seller-button" onClick={dismissRule}>
                Cancel
              </button>
              <button
                className="wow-primary"
                disabled={
                  pending ||
                  (step === 1 &&
                    (!rule.name.trim() ||
                      (rule.schedule && (!rule.starts || !rule.ends)))) ||
                  (step === 2 &&
                    (!Object.keys(rule.parameters).length ||
                      Object.values(rule.parameters).some(
                        (v) => !String(v).trim(),
                      )))
                }
                onClick={async () => {
                  if (step < 3) {
                    setStep(step + 1);
                    return;
                  }
                  if (rule.mode === "Custom" && !rule.ranking.length) {
                    setNotice("Choose at least one priority courier.");
                    return;
                  }
                  if (
                    await save({
                      ...value,
                      rules: [
                        ...value.rules,
                        {
                          ...rule,
                          id: crypto.randomUUID(),
                          createdAt: new Date().toISOString(),
                        },
                      ],
                    })
                  )
                    setRule(undefined);
                }}
              >
                {step === 3 ? "Create Rule" : "Next →"}
              </button>
            </div>
          ) : null
        }
      >
        {rule && (
          <>
            {step === 1 ? (
              <>
                <h3>Step 1: Add Rule Details</h3>
                <SettingField label="1. Add Rule Name">
                  <input
                    placeholder="Enter rule name"
                    value={rule.name}
                    onChange={(e) => setRule({ ...rule, name: e.target.value })}
                  />
                </SettingField>
                <SettingField label="2. Shipping Rule Type">
                  <div className="seller-radio-row">
                    {["Domestic", "International"].map((type) => (
                      <label key={type}>
                        <input
                          type="radio"
                          name="shippingRuleType"
                          checked={rule.shippingType === type}
                          onChange={() =>
                            setRule({ ...rule, shippingType: type })
                          }
                        />
                        {type}
                      </label>
                    ))}
                  </div>
                </SettingField>
                <SettingField label="3. Schedule Rule?">
                  <div className="seller-radio-row">
                    {[true, false].map((yes) => (
                      <label key={String(yes)}>
                        <input
                          type="radio"
                          name="scheduleRule"
                          checked={rule.schedule === yes}
                          onChange={() => setRule({ ...rule, schedule: yes })}
                        />
                        {yes ? "Yes" : "No"}
                      </label>
                    ))}
                  </div>
                </SettingField>
                {rule.schedule && (
                  <div className="wow-field-grid">
                    <SettingField label="Start">
                      <input
                        type="datetime-local"
                        value={rule.starts}
                        onChange={(e) =>
                          setRule({ ...rule, starts: e.target.value })
                        }
                      />
                    </SettingField>
                    <SettingField label="End">
                      <input
                        type="datetime-local"
                        min={rule.starts}
                        value={rule.ends}
                        onChange={(e) =>
                          setRule({ ...rule, ends: e.target.value })
                        }
                      />
                    </SettingField>
                  </div>
                )}
              </>
            ) : step === 2 ? (
              <>
                <h3>Step 2: Add Rule Parameters</h3>
                <p>Select Shipment Parameters to add to the rule</p>
                <div className="seller-rule-parameters">
                  <aside>
                    {groups.map((g) => (
                      <section key={g.name}>
                        <h4>{g.name}</h4>
                        {g.items.map((name) => (
                          <button
                            className={name in rule.parameters ? "active" : ""}
                            key={name}
                            onClick={() => {
                              if (!(name in rule.parameters))
                                setRule({
                                  ...rule,
                                  parameters: {
                                    ...rule.parameters,
                                    [name]: "",
                                  },
                                });
                            }}
                          >
                            {name}
                          </button>
                        ))}
                      </section>
                    ))}
                  </aside>
                  <section>
                    <h3>Rule Parameters</h3>
                    {!Object.keys(rule.parameters).length && (
                      <p>Select shipment Parameters from Left Panel</p>
                    )}
                    {Object.entries(rule.parameters).map(([name, v]) => (
                      <article className="seller-setting-section" key={name}>
                        <div className="seller-section-heading">
                          <h3>{name}</h3>
                          <button
                            aria-label={`Remove ${name}`}
                            onClick={() => {
                              const parameters = { ...rule.parameters };
                              delete parameters[name];
                              setRule({ ...rule, parameters });
                            }}
                          >
                            ×
                          </button>
                        </div>
                        <SettingField
                          label={
                            name === "Payment Mode"
                              ? "Choose payment mode"
                              : `Enter ${name}`
                          }
                        >
                          {name === "Payment Mode" ? (
                            <div className="seller-radio-row">
                              {["Prepaid", "Cash on Delivery"].map((s) => (
                                <label key={s}>
                                  <input
                                    type="radio"
                                    name="rulePayment"
                                    checked={v === s}
                                    onChange={() =>
                                      setRule({
                                        ...rule,
                                        parameters: {
                                          ...rule.parameters,
                                          [name]: s,
                                        },
                                      })
                                    }
                                  />
                                  {s}
                                </label>
                              ))}
                            </div>
                          ) : (
                            <input
                              value={String(v)}
                              onChange={(e) =>
                                setRule({
                                  ...rule,
                                  parameters: {
                                    ...rule.parameters,
                                    [name]: e.target.value,
                                  },
                                })
                              }
                            />
                          )}
                        </SettingField>
                      </article>
                    ))}
                  </section>
                </div>
              </>
            ) : (
              <>
                <div className="seller-section-heading">
                  <h3>Step 3: Set Rule Courier Priority</h3>
                  <button
                    className="seller-button"
                    onClick={() =>
                      Modal.info({
                        title: "View Parameters",
                        content: Object.entries(rule.parameters).map(
                          ([key, v]) => (
                            <p key={key}>
                              {key}: {String(v)}
                            </p>
                          ),
                        ),
                      })
                    }
                  >
                    View Parameters
                  </button>
                </div>
                {modes(rule.mode, (mode) => setRule({ ...rule, mode }), [
                  "Fastest",
                  "Cheapest",
                  "Custom",
                ])}
                {rule.mode === "Custom" && (
                  <div className="seller-rule-couriers">
                    <section>
                      <h3>Custom Courier Priority</h3>
                      <p>
                        Drag couriers from the right panel and drop here to set
                        your priority
                      </p>
                      {rank(rule.ranking, (ranking) =>
                        setRule({ ...rule, ranking }),
                      )}
                    </section>
                    <section>
                      <h3>Select couriers to set priority</h3>
                      {couriers.map((c) => (
                        <article key={c}>
                          <strong>{c}</strong>
                          <small>Min. weight 0.50 kg</small>
                          <button
                            className="seller-button"
                            disabled={
                              rule.ranking.includes(c) ||
                              rule.restricted.includes(c)
                            }
                            onClick={() =>
                              setRule({
                                ...rule,
                                ranking: [...rule.ranking, c],
                              })
                            }
                          >
                            Add to Priority
                          </button>
                          <button
                            className="seller-button"
                            disabled={
                              rule.ranking.includes(c) ||
                              rule.restricted.includes(c)
                            }
                            onClick={() =>
                              setRule({
                                ...rule,
                                restricted: [...rule.restricted, c],
                              })
                            }
                          >
                            Restrict
                          </button>
                        </article>
                      ))}
                    </section>
                    <section>
                      <h3>Restricted Couriers</h3>
                      {rule.restricted.map((c: string) => (
                        <button
                          className="seller-button"
                          key={c}
                          onClick={() =>
                            setRule({
                              ...rule,
                              restricted: rule.restricted.filter(
                                (s: string) => s !== c,
                              ),
                            })
                          }
                        >
                          {c} ×
                        </button>
                      ))}
                    </section>
                  </div>
                )}
              </>
            )}
            <p className="wow-notice">
              Note: Once you add a Rule it can’t be edited, it can only be
              deactivated.
            </p>
          </>
        )}
      </Modal>
    </>
  );
}
