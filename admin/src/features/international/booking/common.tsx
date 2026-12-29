// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { HelpCircle } from "lucide-react";
import { api } from "./api";

export const carrierNames: Record<string, string> = {
  shipmozo: "International courier services",
  skynet: "International courier services",
  m5c: "International courier services",
  aramex: "Aramex",
  dhl: "DHL Express",
  fedex: "FedEx",
};
export const currencies = [
  "INR",
  "USD",
  "GBP",
  "EUR",
  "AUD",
  "CAD",
  "SAR",
  "AED",
  "SGD",
];
// ISO country selection uses the browser's localized display names.
const codes =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW".split(
    " ",
  );
const display = new Intl.DisplayNames(["en"], { type: "region" });
export const countries = codes
  .map((code) => ({ code, name: display.of(code) || code }))
  .sort((a, b) => a.name.localeCompare(b.name));
export function Guide({ children }: { children: ReactNode }) {
  const id = useId();
  return (
    <span className="wow-guide">
      <button type="button" aria-label="Field guidance" aria-describedby={id}>
        <HelpCircle size={15} />
      </button>
      <span role="tooltip" id={id}>
        {children}
      </span>
    </span>
  );
}
export function Field({
  label,
  hint,
  children,
  optional = false,
  required,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  optional?: boolean;
  required?: boolean;
}) {
  const unique = useId();
  const anchor = `field-${label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-$/, "")}-${unique}`;
  return (
    <label className="wow-field" data-field-label={label} id={anchor}>
      <span>
        {label}
        {(required ?? !optional) && <span className="wow-required-mark" aria-label="required"> *</span>}
        {optional && !required && <small> (Optional)</small>}
        {hint && <Guide>{hint}</Guide>}
      </span>
      {children}
    </label>
  );
}
export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      className="wow-section"
      id={`section-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
    >
      <h2>{title}</h2>
      {description && <p className="wow-description">{description}</p>}
      <div className="wow-section-body">{children}</div>
    </section>
  );
}
export function Notice({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return (
    <div
      role={error ? "alert" : "status"}
      className={`wow-notice ${error ? "wow-error" : ""}`}
    >
      {children}
    </div>
  );
}
export function ShippingTabs({
  international = false,
  orders = false,
}: {
  international?: boolean;
  orders?: boolean;
}) {
  return (
    <nav className="wow-tabs" aria-label="Shipping type">
      <Link
        aria-current={!international ? "page" : undefined}
        to={orders ? "/orders" : "/orders/create"}
      >
        Domestic {orders ? "Orders" : "Order"}
      </Link>
      <Link
        aria-current={international ? "page" : undefined}
        to={orders ? "/orders/international" : "/international/bookings/create"}
      >
        International {orders ? "Orders" : "Order"}
      </Link>
    </nav>
  );
}
export async function downloadInternationalDocument(
  id: string,
  name: string,
  admin = false,
) {
  const { data } = await api.get(
    `${admin ? "/admin" : ""}/international/documents/${id}`,
    { responseType: "blob" },
  );
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function errorMessage(error: any) {
  return (
    error?.response?.data?.error ||
    error?.message ||
    "Something went wrong. Please try again."
  ).replace(/Shipmozo|M5C|SkyNet/gi, "courier");
}
export function CarrierLogo({
  carrier,
  name,
  logo,
}: {
  carrier: string;
  name?: string;
  logo?: string;
}) {
  if (name)
    return (
      <span className="inline-flex items-center gap-2">
        {logo && <img src={logo} alt="" className="h-8 w-16 object-contain" />}
        <strong>{name}</strong>
      </span>
    );
  if (carrier === "shipmozo")
    return <strong>International courier services</strong>;
  if (carrier === "skynet")
    return <strong>International courier services</strong>;
  if (carrier === "m5c") return <strong>International courier services</strong>;
  return (
    <img
      src={`/brand/${carrier}.svg`}
      alt={carrierNames[carrier] || carrier}
      className="wow-carrier-logo"
    />
  );
}
