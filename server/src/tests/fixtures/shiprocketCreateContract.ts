/** Independent, documented domestic create/adhoc address contract. Do not
 * derive this list from the production mapper: that would hide missing keys.
 * This is a local test double, not a claim of live provider acceptance.
 */
export function shiprocketCreateContractErrors(body: Record<string, any>): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const prefix = body.is_order_revamp === 1 ? "shipping" : "billing";
  const required = ["customer_name", "address", "city", "country", "state", "pincode", "phone"];
  // Live revamp validation requires the last-name key. It may be empty for a
  // single-name buyer; never manufacture a surname to pass this test double.
  if (body.is_order_revamp === 1 && (!Object.hasOwn(body, "shipping_last_name") || typeof body.shipping_last_name !== "string")) errors.shipping_last_name = ["The last-name field must be present."];
  for (const field of required) {
    const key = `${prefix}_${field}`;
    if (typeof body[key] !== "string" || !body[key].trim()) errors[key] = ["This field is required."];
  }
  if (body.shipping_is_billing === false || body.shipping_is_billing === 0) {
    const other = prefix === "shipping" ? "billing" : "shipping";
    for (const field of required) {
      const key = `${other}_${field}`;
      if (typeof body[key] !== "string" || !body[key].trim()) errors[key] = ["This field is required."];
    }
  }
  if (body.partial_cod_collected != null &&
      (body.is_order_revamp !== 1 || body.payment_method !== "COD" || !Number.isFinite(body.partial_cod_collected) ||
       body.partial_cod_collected < 0 || body.partial_cod_collected >= body.sub_total)) {
    errors.partial_cod_collected = ["Invalid partial COD split."];
  }
  return errors;
}
