import { useState } from "react";
const formats = [
  ["A4", "Format suitable for standard desktop printer"],
  ["4x6", "Format Suitable for thermal label printers"],
  [
    "4x6-full",
    "Format suitable for thermal label printers along with full product list and price details",
  ],
];
const options = [
  [
    "showPrice",
    "Display Order value in COD and Prepaid label",
    "For couriers Fedex, Bluedart, Delhivery, Wow, DotZot, Professional, Gati and Shadowfax Order value for COD shipments will be displayed even if this setting is disabled.",
  ],
  [
    "showShipperPhone",
    "Display Shipper's Mobile No. and Alternate Mobile No. in Label",
    "For couriers Fedex, Ekart and Bluedart Shipper's Mobile No. will be displayed even if this setting is disabled.",
  ],
  [
    "showShipperAddress",
    "Display Shipper's Address in Label",
    "For courier India Post Shipper's address will be displayed even if this setting is disabled.",
  ],
  [
    "hideProduct",
    "Hide Product Name in Label",
    "This setting will only be applicable for XpressBees, Ekart, Delhivery, Bluedart, and Ecom Express shipping labels.",
  ],
  [
    "hideSku",
    "Hide SKU Name in Label",
    "This setting will only be applicable for XpressBees, Ekart, Delhivery, Bluedart, and Ecom Express shipping labels.",
  ],
  [
    "hideConsigneePhone",
    "Hide Consignee’s Contact Number in Label",
    "This setting will only be applicable for XpressBees, Kerry Indev, DTDC, Delhivery, Bluedart, Udaan and ShadowFax shipping labels.",
  ],
  [
    "showSupport",
    "Display Your Support Number & Email in Label",
    "This setting will apply to all couriers except FedEx and Ekart.",
  ],
];
export function DemoLabelPreferences({
  values,
  setValues,
  save,
  pending,
}: {
  values: any;
  setValues: (v: any) => void;
  save: () => Promise<unknown>;
  pending: boolean;
}) {
  const [notice, setNotice] = useState("");
  return (
    <>
      <h2>Label Preference</h2>
      <p>Select the label format best suited for your business</p>
      <section className="seller-label-format">
        <div>
          <h3>Choose Label Format</h3>
          {formats.map(([value, title]) => (
            <label key={value}>
              <input
                type="radio"
                name="labelFormat"
                value={value}
                checked={values.format === value}
                onChange={() => setValues({ ...values, format: value })}
              />
              {title}
            </label>
          ))}
        </div>
        <div>
          <h3>Preview</h3>
          <div
            className={`seller-label-sample ${values.format === "A4" ? "a4" : ""}`}
          >
            <strong>WOW SHIPPINGS</strong>
            <small>DEMO · {values.format}</small>
            <hr />
            <b>Delhivery · PREPAID</b>
            <div className="demo-barcode" />
            <small>DEMO-DOM-830101</small>
            <p>
              Alex Demo
              <br />
              24 Sample Avenue
              <br />
              Mumbai – 400001
            </p>
            {!values.hideConsigneePhone && <small>9999999999</small>}
            {!values.hideProduct && <p>Cotton T-shirt × 1</p>}
            {!values.hideSku && <small>SKU: WOW-SKU-101</small>}
            {values.showPrice && <p>Order value: ₹1,299</p>}
            {values.showShipperAddress !== false && (
              <p>
                From: WOW Demo Studio
                <br />
                New Delhi – 110001
              </p>
            )}
            {values.showShipperPhone && <small>Dispatch: 9999999999</small>}
            {values.showSupport !== false && (
              <small>support@example.invalid</small>
            )}
          </div>
        </div>
      </section>
      <section className="seller-label-options">
        <h3>Details to show on label</h3>
        <div>
          {options.map(([key, title, note]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={
                  values[key] ??
                  ["showPrice", "showShipperAddress", "showSupport"].includes(
                    key,
                  )
                }
                onChange={(e) =>
                  setValues({ ...values, [key]: e.target.checked })
                }
              />
              <span>
                {title}
                <small>Note: {note}</small>
              </span>
            </label>
          ))}
        </div>
      </section>
      <button
        type="button"
        className="wow-primary"
        disabled={pending}
        onClick={async () => {
          if (await save()) setNotice("Label preferences saved.");
        }}
      >
        Save
      </button>
      {notice && <p role="status">{notice}</p>}
    </>
  );
}
