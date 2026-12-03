import { useState } from "react";
import { Dropdown, Modal, Switch } from "antd";
import {
  SellerCheckFilter,
  SellerSelect,
} from "@/components/dashboard/SellerControls";
import { useDemoSetting } from "./useDemoSetting";
import { SettingField, SettingsTable, SettingsStatus } from "./DemoSettingsUI";
const roles = [
  "Business Owner",
  "Sales Head/Manager",
  "Sales Associate",
  "Marketing Head/Manager",
  "Marketing Associate",
  "Operations Head/Manager",
  "Operations Associate",
  "Finance Head/Manager",
  "Finance Associate",
  "Warehouse Manager",
  "Warehouse Associate",
  "Customer Support Head/Manager",
  "Customer Support Associate",
  "Developer",
  "Others",
];
const modules = [
  "Orders",
  "Billing / Finances",
  "Tools",
  "Settings",
  "Weight",
  "Dashboard",
  "Homepage",
  "Process Ndr",
  "Support",
  "Manage Couriers",
];
const apiModules = [
  "Orders(create, update)",
  "Settings",
  "Shipments",
  "Listings",
  "Courier",
];
export function DemoManageUsers({ apiUsers = false }: { apiUsers?: boolean }) {
  const { value, setValue, save, pending, notice } = useDemoSetting(
    apiUsers ? "api-integration" : "user-management",
    { users: [] as any[] },
  );
  const [term, setTerm] = useState(""),
    [module, setModule] = useState("Module"),
    [access, setAccess] = useState("Buyer Detail Access"),
    [status, setStatus] = useState("Status"),
    [form, setForm] = useState<any>(),
    [page, setPage] = useState(1);
  const rows = value.users.filter(
    (row) =>
      (!term ||
        `${row.name} ${row.email}`
          .toLowerCase()
          .includes(term.toLowerCase())) &&
      (module === "Module" || row.modules.includes(module)) &&
      (access === "Buyer Detail Access" ||
        (access === "Allowed") === row.buyerAccess) &&
      (status === "Status" || (status === "Active") === row.active),
  );
  const begin = (user?: any) =>
    setForm(
      user
        ? { ...user }
        : {
            name: "",
            email: "",
            roles: [],
            modules: [],
            buyerAccess: false,
            active: true,
            ips: "",
          },
    );
  const title = apiUsers ? "API Users" : "Manage Users",
    add = apiUsers ? "+ Add New API User" : "+ Add New User";
  const update = (row: any, active: boolean) =>
    void save({
      ...value,
      users: value.users.map((u) => (u.id === row.id ? { ...u, active } : u)),
    });
  return (
    <>
      <div className="seller-section-heading">
        <div>
          <h2>{title}</h2>
          <p>
            {apiUsers
              ? "Add or update a sample API user, reset their sample access or make them active or inactive."
              : "Create users & give them WOW access for selected functions based on their roles"}
          </p>
        </div>
        <button className="wow-primary" onClick={() => begin()}>
          {add}
        </button>
      </div>
      {!apiUsers && (
        <div className="seller-filter-row">
          <input
            aria-label="Search users"
            placeholder="Search using Name, Email ID"
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              setPage(1);
            }}
          />
          <SellerSelect
            label="Module"
            value={module}
            options={["Module", ...modules]}
            onChange={setModule}
          />
          <SellerSelect
            label="Buyer Detail Access"
            value={access}
            options={["Buyer Detail Access", "Allowed", "Not Allowed"]}
            onChange={setAccess}
          />
          <SellerSelect
            label="Status"
            value={status}
            options={["Status", "Active", "Inactive"]}
            onChange={setStatus}
          />
        </div>
      )}
      <p className="seller-count">
        {rows.length} {apiUsers ? "User" : "User Displayed"}
      </p>
      <SettingsStatus notice={notice} />
      <SettingsTable
        empty={apiUsers ? "No active User" : "No user found"}
        rows={rows.slice((page - 1) * 15, page * 15)}
        columns={[
          {
            title: "User Details",
            render: (r) => (
              <>
                <strong>{r.name || r.email}</strong>
                <small>{r.email}</small>
              </>
            ),
          },
          ...(apiUsers
            ? [
                {
                  title: "Password",
                  render: () => <span>DEMO · no login credential</span>,
                },
              ]
            : [
                { title: "Last Login", render: () => "Never" },
                { title: "Module", render: (r: any) => r.modules.join(", ") },
                {
                  title: "Buyer Detail Access",
                  render: (r: any) =>
                    r.buyerAccess ? "Allowed" : "Not Allowed",
                },
                { title: "User Role", render: (r: any) => r.roles.join(", ") },
              ]),
          {
            title: "Status",
            render: (r) => (
              <Switch
                aria-label={`Active ${r.email}`}
                checked={r.active}
                disabled={pending}
                onChange={(active) => update(r, active)}
              />
            ),
          },
          {
            title: "Action",
            render: (r) => (
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: [
                    { key: "edit", label: "Edit" },
                    { key: "delete", label: "Delete", danger: true },
                  ],
                  onClick: ({ key }) => {
                    if (key === "edit") begin(r);
                    else
                      Modal.confirm({
                        title: "Delete this sample user?",
                        content: "This removes only the sample row.",
                        onOk: () =>
                          save({
                            ...value,
                            users: value.users.filter((u) => u.id !== r.id),
                          }),
                      });
                  },
                }}
              >
                <button className="seller-button">More Action</button>
              </Dropdown>
            ),
          },
        ]}
      />
      {!rows.length && (
        <button className="wow-primary" onClick={() => begin()}>
          {add}
        </button>
      )}
      <div className="demo-pagination">
        <span>Items per page: 15</span>
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          PREV
        </button>
        <button
          disabled={page * 15 >= rows.length}
          onClick={() => setPage(page + 1)}
        >
          NEXT
        </button>
      </div>
      {apiUsers && (
        <p className="wow-notice">
          Up to 25 sample API users. These rows cannot authenticate or access
          live APIs.
        </p>
      )}
      <Modal
        title="Add New User"
        open={!!form}
        onCancel={() => setForm(undefined)}
        footer={null}
        width={620}
      >
        {form && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!apiUsers && (!form.roles.length || !form.modules.length))
                return;
              if (value.users.length >= 25 && !form.id) return;
              const user = { ...form, id: form.id || crypto.randomUUID() };
              const next = {
                ...value,
                users: form.id
                  ? value.users.map((r) => (r.id === form.id ? user : r))
                  : [...value.users, user],
              };
              if (await save(next)) {
                setValue(next);
                setForm(undefined);
              }
            }}
          >
            {!apiUsers && (
              <>
                <p>
                  Preview a team member and their selected modules. No
                  invitation or login credential is created.
                </p>
                <SettingField label="Full Name">
                  <input
                    required
                    placeholder="Enter full name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </SettingField>
              </>
            )}
            <SettingField label="Email ID">
              <input
                type="email"
                required
                placeholder={apiUsers ? "Enter mail ID" : "Enter Email ID"}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </SettingField>
            {!apiUsers && (
              <SettingField label="Select the new user's role in the company">
                <SellerCheckFilter
                  label="Select user role"
                  options={roles}
                  value={form.roles}
                  onChange={(roles) => setForm({ ...form, roles })}
                />
              </SettingField>
            )}
            <SettingField label="Select Modules to Access">
              <SellerCheckFilter
                label={apiUsers ? "Select API modules" : "Select modules"}
                options={apiUsers ? apiModules : modules}
                value={form.modules}
                onChange={(modules) => setForm({ ...form, modules })}
              />
            </SettingField>
            {apiUsers ? (
              <SettingField label="Allowed IPs for PII Access">
                <input
                  placeholder="Add comma separated IPs"
                  value={form.ips}
                  onChange={(e) => setForm({ ...form, ips: e.target.value })}
                />
              </SettingField>
            ) : (
              <SettingField label="Buyer Detail Access">
                <div className="seller-radio-row">
                  <label>
                    <input
                      type="radio"
                      name="buyerAccess"
                      checked={form.buyerAccess}
                      onChange={() => setForm({ ...form, buyerAccess: true })}
                    />
                    Allowed
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="buyerAccess"
                      checked={!form.buyerAccess}
                      onChange={() => setForm({ ...form, buyerAccess: false })}
                    />
                    Not Allowed
                  </label>
                </div>
              </SettingField>
            )}
            <div className="demo-row-actions">
              <button
                type="button"
                className="wow-secondary"
                onClick={() => setForm(undefined)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="wow-primary"
                disabled={
                  pending ||
                  !form.email ||
                  !form.modules.length ||
                  (!apiUsers && (!form.name || !form.roles.length))
                }
              >
                {apiUsers ? "Create User" : "Add User"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
