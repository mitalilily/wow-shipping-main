import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Drawer, Dropdown, Modal, Switch } from "antd";
import { Upload, Download, Search, Plus, MoreHorizontal } from "lucide-react";
import { api } from "@/lib/api";
import { SellerSelect } from "@/components/dashboard/SellerControls";
const empty = {
  nickname: "",
  contactName: "",
  phone: "",
  email: "",
  addressLine1: "",
  addressLine2: "",
  landmark: "",
  city: "New Delhi",
  state: "Delhi",
  pincode: "110001",
  country: "India",
  isSameAsRto: true,
};
function csv(name: string, rows: any[]) {
  const keys = Object.keys(rows[0] || empty),
    quote = (v: any) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const url = URL.createObjectURL(
    new Blob(
      [
        "\ufeff" +
          [
            keys.map(quote).join(","),
            ...rows.map((row) => keys.map((key) => quote(row[key])).join(",")),
          ].join("\r\n"),
      ],
      { type: "text/csv" },
    ),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function DemoPickupAddresses() {
  const qc = useQueryClient(),
    files = useRef<HTMLInputElement>(null),
    query = useQuery({
      queryKey: ["pickup-addresses"],
      queryFn: async () =>
        (await api.get("/pickup-addresses")).data.addresses as any[],
    });
  const [term, setTerm] = useState(""),
    [searchBy, setSearchBy] = useState("Phone Number"),
    [verification, setVerification] = useState("Verification Status"),
    [status, setStatus] = useState("Address Status"),
    [kind, setKind] = useState("All Addresses"),
    [form, setForm] = useState<any>(),
    [location, setLocation] = useState(""),
    [located, setLocated] = useState(false),
    [tag, setTag] = useState("Home"),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [importing, setImporting] = useState(false),
    [page, setPage] = useState(1),
    [size, setSize] = useState(15);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["pickup-addresses"] });
  };
  const act = async (method: string, path: string, data?: any) => {
    setBusy(true);
    setNotice("");
    try {
      await api.request({ method, url: path, data });
      await refresh();
      setNotice(
        "Sample pickup address saved. No courier registration or pickup was requested.",
      );
      return true;
    } catch (e) {
      setNotice(
        e instanceof Error ? e.message : "Unable to update the sample address",
      );
      return false;
    } finally {
      setBusy(false);
    }
  };
  const addresses = (query.data || []).filter(
    (row) =>
      verification !== "Unverified" &&
      (status !== "Active" || row.isActive) &&
      (status !== "Inactive" || !row.isActive) &&
      (kind !== "Primary Address" || row.isPrimary) &&
      (!term ||
        String(
          searchBy === "Phone Number"
            ? row.phone
            : searchBy === "Pincode"
              ? row.pincode
              : searchBy === "Address"
                ? row.addressLine1
                : row.nickname,
        )
          .toLowerCase()
          .includes(term.toLowerCase())),
  );
  const begin = (row?: any) => {
    setForm(row ? { ...empty, ...row } : { ...empty });
    setLocated(!!row);
    setLocation(row?.addressLine1 || "");
    setTag(row?.addressTag || "Home");
  };
  const field = (
    key: string,
    title: string,
    type = "text",
    required = true,
  ) => (
    <label className="wow-field">
      <span>{title}</span>
      <input
        type={type}
        required={required}
        pattern={
          key === "pincode"
            ? "[0-9]{6}"
            : key === "phone"
              ? "[0-9]{10}"
              : undefined
        }
        value={form?.[key] || ""}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <>
      <div className="seller-section-heading">
        <div>
          <h2>Pick Up Addresses</h2>
          <p>Manage all your pickup addresses from here</p>
        </div>
        <div className="demo-row-actions">
          <button
            type="button"
            className="seller-button"
            aria-label="Upload addresses"
            onClick={() => setImporting(true)}
          >
            <Upload size={16} />
          </button>
          <button
            type="button"
            className="seller-button"
            aria-label="Download addresses"
            onClick={() =>
              csv("WOW-sample-pickup-addresses.csv", query.data || [])
            }
          >
            <Download size={16} />
          </button>
          <button className="wow-primary" type="button" onClick={() => begin()}>
            <Plus size={16} />
            Add Pickup Address
          </button>
        </div>
      </div>
      <div className="seller-filter-row">
        <SellerSelect
          label="Search by"
          value={searchBy}
          options={["Phone Number", "Name", "Address", "Pincode"]}
          onChange={setSearchBy}
        />
        <label className="demo-search">
          <Search size={15} />
          <input
            placeholder="Search..."
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <SellerSelect
          label="Verification Status"
          value={verification}
          options={["Verification Status", "Verified", "Unverified"]}
          onChange={setVerification}
        />
        <SellerSelect
          label="Address Status"
          value={status}
          options={["Address Status", "Active", "Inactive"]}
          onChange={setStatus}
        />
        <SellerSelect
          label="Address kind"
          value={kind}
          options={["All Addresses", "Primary Address"]}
          onChange={setKind}
        />
      </div>
      <p className="seller-count">{addresses.length} Addresses</p>
      {notice && <p role="status">{notice}</p>}
      {query.isError && <p role="alert">Unable to load sample addresses.</p>}
      <div className="seller-settings-table">
        <table>
          <thead>
            <tr>
              {[
                "Pickup Address",
                "Verification Status",
                "Address Status",
                "Action",
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {addresses.slice((page - 1) * size, page * size).map((row) => (
              <tr key={row.id}>
                <td>
                  <strong>{row.nickname}</strong>
                  {row.isPrimary && <span className="demo-badge">PRIMARY</span>}
                  <p>
                    {row.addressLine1}, {row.addressLine2} {row.city},{" "}
                    {row.state}, India, {row.pincode}
                  </p>
                  <p>
                    Warehouse SPOC Details: {row.contactName} | {row.phone}
                  </p>
                </td>
                <td>
                  <span className="demo-badge status-approved">VERIFIED</span>
                </td>
                <td>
                  <Switch
                    aria-label={`Active ${row.nickname}`}
                    checked={row.isActive}
                    disabled={row.isPrimary || busy}
                    onChange={(isActive) =>
                      void act("patch", `/pickup-addresses/${row.id}/active`, {
                        isActive,
                      })
                    }
                  />
                </td>
                <td>
                  <div className="demo-row-actions">
                    <button
                      className="seller-button"
                      type="button"
                      onClick={() => begin(row)}
                    >
                      Edit
                    </button>
                    <Dropdown
                      trigger={["click"]}
                      menu={{
                        items: [
                          {
                            key: "primary",
                            label: "Set as Primary",
                            disabled: row.isPrimary,
                          },
                          {
                            key: "delete",
                            label: "Delete",
                            disabled: row.isPrimary,
                            danger: true,
                          },
                        ],
                        onClick: ({ key }) => {
                          if (key === "primary")
                            void act(
                              "patch",
                              `/pickup-addresses/${row.id}/primary`,
                            );
                          else
                            Modal.confirm({
                              title: "Delete sample pickup address?",
                              content: row.nickname,
                              onOk: () =>
                                act("delete", `/pickup-addresses/${row.id}`),
                            });
                        },
                      }}
                    >
                      <button
                        className="seller-button"
                        aria-label={`More Action ${row.nickname}`}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </Dropdown>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!addresses.length && (
          <div className="seller-empty">
            <p>No addresses found</p>
          </div>
        )}
      </div>
      <div className="demo-pagination">
        <label>
          Items per page:{" "}
          <select
            aria-label="Addresses per page"
            value={size}
            onChange={(e) => {
              setSize(Number(e.target.value));
              setPage(1);
            }}
          >
            {[15, 30, 50].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          PREV
        </button>
        <span>{page}</span>
        <button
          disabled={page * size >= addresses.length}
          onClick={() => setPage(page + 1)}
        >
          NEXT
        </button>
      </div>
      <Drawer
        width="80vw"
        title={form?.id ? "Edit Pickup Address" : "Add New Pickup Address"}
        open={!!form}
        onClose={() => setForm(undefined)}
        footer={
          <div className="demo-row-actions">
            <button
              type="button"
              className="seller-button"
              onClick={() => setForm(undefined)}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="sample-pickup-form"
              className="wow-primary"
              disabled={busy || !located}
            >
              Verify and Save Address
            </button>
          </div>
        }
        className="seller-pickup-drawer"
      >
        {form && (
          <form
            id="sample-pickup-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await act(
                  form.id ? "put" : "post",
                  form.id
                    ? `/pickup-addresses/${form.id}`
                    : "/pickup-addresses",
                  form,
                )
              )
                setForm(undefined);
            }}
          >
            <div className="seller-pickup-steps">
              {[
                "Provide your full address and exact location for accurate pickups",
                "Share the contact details of the person handling shipment handover for smooth coordination",
                "Specify your operational hours to ensure pickups are scheduled on time",
              ].map((s, i) => (
                <div key={s}>
                  <span>{i + 1}</span>
                  <p>{s}</p>
                </div>
              ))}
            </div>
            <h3>Address Details</h3>
            <div className="seller-pickup-tag">
              <span>Tag this address as</span>
              {["Home", "Work", "Warehouse", "Other"].map((s) => (
                <button
                  type="button"
                  className={tag === s ? "active" : ""}
                  key={s}
                  onClick={() => {
                    setTag(s);
                    setForm({ ...form, addressTag: s });
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
            <h3>Are you at this address right now?</h3>
            <div className="seller-radio-row">
              <label>
                <input
                  type="radio"
                  name="locationSource"
                  onChange={() =>
                    setNotice(
                      "Present-location lookup is simulated. Select a sample location below.",
                    )
                  }
                />
                Yes, Use my present location for address
              </label>
              <label>
                <input type="radio" name="locationSource" defaultChecked />
                No, I will add the location manually
              </label>
            </div>
            <section className="seller-pickup-location">
              <h3>
                Search for your pickup address location/building
                name/area/landmark
              </h3>
              <p>Please add minimum 5 characters</p>
              <input
                aria-label="Search Location"
                placeholder="Search Location"
                value={location}
                onChange={(e) => {
                  setLocation(e.target.value);
                  setLocated(false);
                }}
              />
              {location.length >= 5 && !located && (
                <button
                  type="button"
                  className="seller-button"
                  onClick={() => {
                    setForm({
                      ...form,
                      addressLine1: location,
                      nickname: form.nickname || tag,
                    });
                    setLocated(true);
                  }}
                >
                  Use this sample location
                </button>
              )}
              {located && (
                <div className="wow-field-grid">
                  {field("nickname", "Address Name")}
                  {field("addressLine1", "Complete Address")}
                  {field(
                    "addressLine2",
                    "Flat / Building / Floor",
                    "text",
                    false,
                  )}
                  {field("landmark", "Landmark", "text", false)}
                  {field("pincode", "Pincode")}
                  {field("city", "City")}
                  {field("state", "State")}
                </div>
              )}
            </section>
            <details open={located}>
              <summary>Contact Details</summary>
              <div className="wow-field-grid">
                {field("contactName", "Full Name")}
                {field("phone", "Phone Number", "tel")}
                {field("email", "Email", "email", false)}
              </div>
            </details>
            <details>
              <summary>Operational timings</summary>
              <div className="wow-field-grid">
                <label className="wow-field">
                  <span>Opening Time</span>
                  <input
                    type="time"
                    value={form.openingTime || "09:00"}
                    onChange={(e) =>
                      setForm({ ...form, openingTime: e.target.value })
                    }
                  />
                </label>
                <label className="wow-field">
                  <span>Closing Time</span>
                  <input
                    type="time"
                    value={form.closingTime || "18:00"}
                    onChange={(e) =>
                      setForm({ ...form, closingTime: e.target.value })
                    }
                  />
                </label>
              </div>
            </details>
            <details>
              <summary>+ Add RTO Address and Supplier</summary>
              <label>
                <input
                  type="checkbox"
                  checked={form.isSameAsRto}
                  onChange={(e) =>
                    setForm({ ...form, isSameAsRto: e.target.checked })
                  }
                />
                RTO address is the same as pickup address
              </label>
              {!form.isSameAsRto && (
                <label className="wow-field">
                  <span>RTO Address</span>
                  <textarea
                    value={form.rtoAddress?.addressLine1 || ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        rtoAddress: {
                          ...form.rtoAddress,
                          addressLine1: e.target.value,
                        },
                      })
                    }
                  />
                </label>
              )}
            </details>
            <small>
              Fictional sample addresses only. Verification and location
              selection are simulated.
            </small>
          </form>
        )}
      </Drawer>
      <Modal
        title="Upload Pickup Addresses"
        open={importing}
        onCancel={() => setImporting(false)}
        footer={null}
      >
        <p>Import up to 25 sample addresses from CSV or Excel.</p>
        <button
          className="seller-button"
          onClick={() =>
            csv("WOW-pickup-template.csv", [
              {
                ...empty,
                nickname: "Sample Warehouse",
                contactName: "Demo Team",
                phone: "9999999999",
                email: "dispatch@example.invalid",
                addressLine1: "Sample Business Park",
              },
            ])
          }
        >
          Download Sample File
        </button>
        <input
          ref={files}
          type="file"
          aria-label="Pickup address file"
          accept=".csv,.xlsx,.xls"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              const xlsx = await import("xlsx"),
                book = xlsx.read(await file.arrayBuffer(), { type: "array" }),
                addresses = xlsx.utils.sheet_to_json(
                  book.Sheets[book.SheetNames[0]],
                  { defval: "" },
                );
              if (await act("post", "/pickup-addresses/bulk", { addresses }))
                setImporting(false);
            } catch {
              setNotice("Choose a valid CSV or Excel sample file.");
            }
          }}
        />
        <button
          className="wow-primary"
          disabled={busy}
          onClick={() => files.current?.click()}
        >
          Upload File
        </button>
      </Modal>
    </>
  );
}
