import type { OrderFormValues } from "@/schemas/orderSchema";
import { calcSubtotal } from "./orderHelpers";

export function calculateOrderAmounts(
  data: OrderFormValues,
  products: OrderFormValues["products"],
) {
  const subtotal = calcSubtotal(products);
  // Shopify can expose either the net subtotal (after discount) or the line
  // item subtotal (before discount), depending on the age of the imported
  // order and the metadata available on the draft. Accept both forms, but
  // only trust the store total when the current products still match one of
  // them. This keeps manual product edits from reusing stale Shopify totals.
  const storeSubtotalMatches =
    data.storeSubtotal != null &&
    (Math.abs(subtotal - data.storeSubtotal) <= 0.01 ||
      (data.storeDiscountAmount != null &&
        Math.abs(subtotal - (data.storeSubtotal + data.storeDiscountAmount)) <= 0.01));
  const localChargesUnchanged =
    (data.transactionFee || 0) === 0 && (data.discount || 0) === 0;
  const storeTotalsAreCurrent =
    data.storeTotalAmount != null && storeSubtotalMatches && localChargesUnchanged;
  const totalOrderValue = storeTotalsAreCurrent
    ? data.storeTotalAmount!
    : subtotal + (data.transactionFee || 0) - (data.discount || 0);
  const codAmount =
    data.paymentType === "cod"
      ? storeTotalsAreCurrent && data.storeOutstandingAmount != null
        ? Math.max(data.storeOutstandingAmount, 0)
        : Math.max(totalOrderValue - (data.prepaidAmount || 0), 0)
      : 0;

  return { subtotal, totalOrderValue, codAmount, storeTotalsAreCurrent };
}
