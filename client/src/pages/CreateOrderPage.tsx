import { BookingErrorSummary, type BookingErrorItem } from "@/components/common/BookingErrorSummary";
import { Guide, Section, ShippingTabs } from "@/pages/international/common";
import { useState, useRef, useCallback, useEffect } from "react";
import { useForm, useFormContext, FormProvider, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Loader2,
  Save,
} from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useKyc } from "@/pages/settings/kyc/queries";
import { usePickupAddresses } from "@/pages/settings/pickup-addresses/queries";

import { orderFormSchema, type OrderFormValues } from "@/schemas/orderSchema";
import {
  generateOrderId,
  generateInvoiceNumber,
  getTodayDate,
  toDateInputValue,
  formatCurrency,
  calcSubtotal,
} from "@/utils/orderHelpers";
import { calculateOrderAmounts } from "@/utils/orderAmounts";
import { normalizeQuantity, totalBoxCount, totalDeadWeightKg } from "@/utils/b2bBoxes";
import { useCreateOrder, useSaveDraft, useShipDraft, useOrder } from "@/queries/useOrders";
import { FormInput } from "@/components/forms";
import type { AvailableCourier } from "@/lib/ratesApi";
import type { CreateOrderPayload, DraftOrderPayload, Order } from "@/lib/ordersApi";
import { DRAFT_ORDERS_ROUTE } from "@/lib/ordersConfig";
import { ordersReturnTo, withOrdersReturnTo } from "@/lib/ordersView";
import {
  OrderDetailsSection,
  DeliveryDetailsSection,
  ProductsSection,
  PackageDetailsSection,
  B2bPackagesSection,
  InvoiceDetailsSection,
  ChargesSummarySection,
  PickupLocationSection,
  CourierSelectionSection,
  type Step,
} from "@/components/orders";

const STEPS: Step[] = [
  { label: "Order Details", shortLabel: "Order" },
  { label: "Courier Selection", shortLabel: "Courier" },
];

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text ? text : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function safeNumber(value: unknown, fallback: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function normalizeOrderProducts(
  products: OrderFormValues["products"] | undefined,
): OrderFormValues["products"] {
  const rows = products && products.length > 0 ? products : [{ name: "", unitPrice: 0, quantity: 1 }];
  return rows.map((product) => {
    const taxRate = optionalNumber(product.taxRate);
    const variantOptions = Array.isArray(product.variantOptions)
      ? product.variantOptions.map(optionalString).filter((value): value is string => Boolean(value))
      : undefined;
    const properties = Array.isArray(product.properties)
      ? product.properties
          .map((property) => ({
            name: optionalString(property?.name) ?? "",
            value: optionalString(property?.value) ?? "",
          }))
          .filter((property) => property.name || property.value)
      : undefined;

    return {
      ...product,
      name: optionalString(product.name) ?? "",
      unitPrice: safeNumber(product.unitPrice, 0),
      quantity: Math.max(1, Math.trunc(safeNumber(product.quantity, 1))),
      description: optionalString(product.description) ?? "",
      sku: optionalString(product.sku) ?? "",
      size: optionalString(product.size) ?? "",
      color: optionalString(product.color) ?? "",
      variantTitle: optionalString(product.variantTitle),
      variantId: optionalString(product.variantId),
      productId: optionalString(product.productId),
      variantOptions,
      properties,
      hsn: optionalString(product.hsn) ?? "",
      taxRate,
    };
  });
}

/** Map a saved draft order back into form values so it can be edited/shipped. */
function orderToFormValues(order: Order): OrderFormValues {
  const d = order.deliveryAddress;
  const paymentType = (order.paymentType as "prepaid" | "cod") || "prepaid";
  const totalOrderValue = Number(order.orderAmount) || 0;
  const storedCodAmount = Number(order.codAmount) || 0;
  const storeOrder = (order.metadata?.storeOrder ?? {}) as Record<string, unknown>;
  const financialSnapshot = (order.metadata?.financialSnapshot ?? {}) as Record<string, unknown>;
  const snapshotTotal = optionalNumber(financialSnapshot.total);
  const snapshotCod = optionalNumber(financialSnapshot.cod);
  const snapshotSubtotal = optionalNumber(financialSnapshot.productSubtotal);
  const isShopifyOrder = order.source?.platform === "shopify";
  const storeSubtotal = snapshotTotal != null
    ? snapshotSubtotal ?? calcSubtotal(normalizeOrderProducts(order.products))
    : isShopifyOrder
      ? optionalNumber(storeOrder.subtotal)
      : undefined;
  // Imported Shopify partial-COD drafts store the full order value separately
  // from the outstanding COD amount. Hydrate the paid portion so the summary
  // and the eventual booking payload keep using the outstanding balance.
  const effectiveTotal = snapshotTotal ?? totalOrderValue;
  const effectiveCod = snapshotCod ?? storedCodAmount;
  const prepaidAmount =
    paymentType === "cod" && effectiveCod > 0 && effectiveCod < effectiveTotal
      ? effectiveTotal - effectiveCod
      : 0;
  return {
    orderType: (order.orderType?.toUpperCase() === "B2B" ? "B2B" : "B2C") as "B2B" | "B2C",
    orderId: order.orderId,
    orderDate: toDateInputValue(order.orderDate) || getTodayDate(),
    paymentType,
    buyerName: d?.contactName || "",
    buyerPhone: d?.phone || "",
    buyerEmail: d?.email || "",
    pincode: d?.pincode || "",
    city: d?.city || "",
    state: d?.state || "",
    address: d?.addressLine1 || "",
    address2: d?.addressLine2 || "",
    companyName: order.companyName || "",
    gstin: order.companyGst || "",
    invoices:
      order.invoices && order.invoices.length > 0
        ? order.invoices.map((inv) => ({
            invoiceNumber: inv.invoiceNumber || generateInvoiceNumber(),
            invoiceDate: toDateInputValue(inv.invoiceDate) || getTodayDate(),
            invoiceValue: Number(inv.invoiceValue) || 0,
            ebnNumber: inv.ebn || "",
            ebnExpiry: inv.ebnExpiry || "",
            invoiceFile: null,
            fileUrl: inv.fileUrl || "",
          }))
        : [
            {
              invoiceNumber: generateInvoiceNumber(),
              invoiceDate: getTodayDate(),
              invoiceValue: 0,
              ebnNumber: "",
              ebnExpiry: "",
              invoiceFile: null,
              fileUrl: "",
            },
          ],
    packages:
      order.packages && order.packages.length > 0
        ? order.packages.map((p, i) => ({
            boxId: p.boxId || `BOX-${i + 1}`,
            quantity: p.quantity ?? 1,
            weight: Number(p.weight) || 0,
            length: Number(p.length) || 0,
            breadth: Number(p.breadth) || 0,
            height: Number(p.height) || 0,
          }))
        : [{ boxId: "BOX-1", quantity: 1, weight: 0, length: 0, breadth: 0, height: 0 }],
    products: normalizeOrderProducts(order.products),
    weight: Number(order.weight) || 0,
    length: Number(order.length) || 0,
    breadth: Number(order.breadth) || 0,
    height: Number(order.height) || 0,
    transactionFee: 0,
    discount: 0,
    prepaidAmount,
    storeSubtotal,
    storeDiscountAmount: snapshotTotal != null
      ? 0
      : isShopifyOrder
        ? optionalNumber(storeOrder.discountAmount)
        : undefined,
    storeShippingAmount: snapshotTotal != null
      ? Math.max(effectiveTotal - (storeSubtotal ?? 0), 0)
      : isShopifyOrder
        ? optionalNumber(storeOrder.shippingAmount)
        : undefined,
    storeTotalAmount: snapshotTotal ?? (isShopifyOrder ? totalOrderValue : undefined),
    storeOutstandingAmount: snapshotTotal != null
      ? effectiveCod
      : isShopifyOrder && paymentType === "cod"
        ? storedCodAmount
        : undefined,
    pickupAddressId: order.pickupAddressId || "",
    preferredPickupDate: order.preferredPickupDate || getTodayDate(),
    preferredPickupTime: order.preferredPickupTime || "10:00",
    selectedCourierId: "",
  };
}

/** Build a (partial-tolerant) draft payload from the current form values. */
function buildDraftPayload(data: OrderFormValues): DraftOrderPayload {
  const products = normalizeOrderProducts(data.products);
  const { totalOrderValue, codAmount } = calculateOrderAmounts(data, products);

  let topWeight = data.weight ?? 0;
  let topLength = data.length ?? 0;
  let topBreadth = data.breadth ?? 0;
  let topHeight = data.height ?? 0;
  const boxes = completedBoxes(data);
  if (boxes.length > 0 && (data.orderType === "B2B" || totalBoxCount(boxes) > 1)) {
    topWeight = Math.ceil(totalDeadWeightKg(boxes) * 1000);
    topLength = Math.max(...boxes.map((p) => p.length ?? 0));
    topBreadth = Math.max(...boxes.map((p) => p.breadth ?? 0));
    topHeight = Math.max(...boxes.map((p) => p.height ?? 0));
  }

  return {
    orderId: data.orderId,
    orderType: data.orderType,
    orderDate: data.orderDate || undefined,
    paymentType: data.paymentType,
    buyerName: data.buyerName || undefined,
    buyerPhone: data.buyerPhone || undefined,
    buyerEmail: data.buyerEmail || undefined,
    address: data.address || undefined,
    address2: data.address2 || undefined,
    city: data.city || undefined,
    state: data.state || undefined,
    pincode: data.pincode || undefined,
    weight: topWeight || undefined,
    length: topLength || undefined,
    breadth: topBreadth || undefined,
    height: topHeight || undefined,
    products,
    orderAmount: totalOrderValue || undefined,
    codAmount,
    discount: data.discount > 0 ? data.discount : undefined,
    pickupAddressId: data.pickupAddressId || undefined,
    preferredPickupDate: data.preferredPickupDate || undefined,
    preferredPickupTime: data.preferredPickupTime || undefined,
    ...(totalBoxCount(boxes) > 1 || data.orderType === "B2B" ? { packages: boxes.map((p, i) => ({
      boxId: p.boxId || `BOX-${i + 1}`, quantity: normalizeQuantity(p.quantity),
      weight: p.weight ?? 0, length: p.length ?? 0, breadth: p.breadth ?? 0, height: p.height ?? 0,
    })) } : {}),
    ...(data.orderType === "B2B" && {
      companyName: data.companyName || undefined,
      companyGst: data.gstin || undefined,
    }),
    ...((data.orderType === "B2B" || data.invoices?.some((inv) => inv.ebnNumber)) && {
      invoices: data.invoices?.map((inv) => ({
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        invoiceValue: inv.invoiceValue,
        ebn: inv.ebnNumber || undefined,
        ebnExpiry: inv.ebnExpiry || undefined,
        fileUrl: inv.fileUrl || undefined,
      })),
    }),
  };
}

function completedBoxes(data: OrderFormValues) {
  return (data.packages ?? []).filter((p) =>
    Number(p.weight) > 0 && Number(p.length) > 0 && Number(p.breadth) > 0 && Number(p.height) > 0,
  );
}

function MobileBottomBar({
  isSubmitting,
  currentStep,
  totalSteps,
  onNext,
  onSubmit,
  onBack,
  nextLabel = "Next Step",
  submitLabel = "Create Order",
  onSaveDraft,
  isSavingDraft,
}: {
  isSubmitting: boolean;
  currentStep: number;
  totalSteps: number;
  onNext: () => void;
  onSubmit: () => void;
  onBack?: () => void;
  nextLabel?: string;
  submitLabel?: string;
  onSaveDraft?: () => void;
  isSavingDraft?: boolean;
}) {
  const { watch } = useFormContext<OrderFormValues>();
  const products = watch("products") || [];
  const { totalOrderValue } = calculateOrderAmounts(watch(), products);

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 lg:hidden bg-background-elevated border-t border-border-light px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] text-muted">Total Order Value</p>
          <p className="text-base font-bold text-foreground truncate">
            {formatCurrency(totalOrderValue)}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onSaveDraft && (
            <button
              type="button"
              onClick={onSaveDraft}
              disabled={isSavingDraft || isSubmitting}
              className="flex items-center justify-center gap-1.5 h-10 px-3 rounded-xl border border-dashed border-border-light text-xs font-semibold text-muted hover:text-primary hover:border-primary/30 transition-all disabled:opacity-60"
            >
              {isSavingDraft ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              Draft
            </button>
          )}
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="flex items-center justify-center w-10 h-10 rounded-xl border border-border-light text-muted hover:text-primary hover:border-primary/20 transition-all"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}

          {currentStep < totalSteps ? (
            <button
              key="next"
              type="button"
              onClick={onNext}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-accent to-accent-hover shadow-lg shadow-orange-500/20"
            >
              {nextLabel}
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              key="submit"
              type="button"
              onClick={onSubmit}
              disabled={isSubmitting}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-accent to-accent-hover shadow-lg shadow-orange-500/20 disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  {submitLabel}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function CreateOrderPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { data: kyc } = useKyc();
  const createOrderMutation = useCreateOrder();
  const saveDraftMutation = useSaveDraft();
  const shipDraftMutation = useShipDraft();

  // Draft mode: /orders/create?draft=<id> loads a saved draft to edit/ship.
  const initialDraftId = searchParams.get("draft") ?? undefined;
  const returnTo = ordersReturnTo(searchParams.get("returnTo"), initialDraftId ? DRAFT_ORDERS_ROUTE : "/orders");
  const initialStep = Math.min(Math.max(Number(searchParams.get("step")) || 1, 1), STEPS.length);
  const [draftId, setDraftId] = useState<string | undefined>(initialDraftId);
  const { data: draftOrder } = useOrder(initialDraftId ?? "");
  const didHydrateRef = useRef(false);

  const [bookingIssues, setBookingIssues] = useState<BookingErrorItem[]>([]);
  const [currentStep, setCurrentStep] = useState(initialStep);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const availableCouriersRef = useRef<AvailableCourier[]>([]);
  const isDirtyRef = useRef(false);
  const [isRatesLoading, setIsRatesLoading] = useState(false);
  const [businessDetailsOpen, setBusinessDetailsOpen] = useState(false);

  const handleCouriersLoaded = useCallback((couriers: AvailableCourier[]) => {
    availableCouriersRef.current = couriers;
  }, []);

  const methods = useForm<OrderFormValues>({
    resolver: zodResolver(orderFormSchema),
    defaultValues: {
      orderType: "B2C",
      orderId: generateOrderId(),
      orderDate: getTodayDate(),
      paymentType: "prepaid",
      buyerName: "",
      buyerPhone: "",
      buyerEmail: "",
      pincode: "",
      city: "",
      state: "",
      address: "",
      address2: "",
      companyName: "",
      gstin: "",
      invoices: [
        {
          invoiceNumber: generateInvoiceNumber(),
          invoiceDate: getTodayDate(),
          invoiceValue: 0,
          ebnNumber: "",
          ebnExpiry: "",
          invoiceFile: null,
          fileUrl: "",
        },
      ],
      packages: [{ boxId: "BOX-1", quantity: 1, weight: 0, length: 0, breadth: 0, height: 0 }],
      products: [{ name: "", unitPrice: 0, quantity: 1 }],
      weight: 0,
      length: 0,
      breadth: 0,
      height: 0,
      transactionFee: 0,
      discount: 0,
      prepaidAmount: 0,
      storeSubtotal: undefined,
      storeDiscountAmount: undefined,
      storeShippingAmount: undefined,
      storeTotalAmount: undefined,
      storeOutstandingAmount: undefined,
      pickupAddressId: "",
      preferredPickupDate: getTodayDate(),
      preferredPickupTime: "10:00",
      selectedCourierId: "",
    },
    mode: "onBlur",
  });

  const {
    handleSubmit,
    trigger,
    formState: { isSubmitting },
  } = methods;


  // Hydrate the form once from a loaded draft.
  useEffect(() => {
    if (draftOrder && !didHydrateRef.current) {
      didHydrateRef.current = true;
      methods.reset(orderToFormValues(draftOrder));
      if (draftOrder.orderType?.toUpperCase() === "B2B") setBusinessDetailsOpen(true);
    }
  }, [draftOrder, methods]);

  /**
   * Default the pickup address to the seller's primary.
   *
   * This lives on the page rather than inside PickupLocationSection because the
   * steps render one at a time: shipping a draft deep-links straight to step 3,
   * so step 2 never mounts and the seller lands on courier selection being told
   * to "select a pickup address" they were never shown. Re-runs after draft
   * hydration resets the form, and no-ops once anything is selected — including
   * a draft that already carries its own pickup address.
   */
  const { data: pickupAddresses = [] } = usePickupAddresses();
  const selectedPickupId = methods.watch("pickupAddressId");
  useEffect(() => {
    if (selectedPickupId || !pickupAddresses.length) return;
    const primary = pickupAddresses.find((a) => a.isPrimary);
    if (primary) methods.setValue("pickupAddressId", primary.id, { shouldValidate: true });
  }, [pickupAddresses, selectedPickupId, methods]);

  // Keep a live ref of the dirty flag for the native unload guard.
  isDirtyRef.current = methods.formState.isDirty;

  // Warn on browser close/refresh/tab-nav when there are unsaved changes.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  // Save the current form as a draft (create or update). Returns the saved
  // order, or undefined on failure. Clears the dirty flag so the leave-guard
  // won't re-prompt.
  const handleSaveDraft = async (): Promise<Order | undefined> => {
    const data = methods.getValues();
    if (!data.orderId) {
      toast.error("Order ID is required to save a draft");
      return undefined;
    }
    try {
      const order = await saveDraftMutation.mutateAsync({
        id: draftId,
        payload: buildDraftPayload(data),
      });
      setDraftId(order.id);
      methods.reset(methods.getValues()); // reset the dirty baseline (also disarms the leave-guard)
      // A saved draft belongs in Draft Orders — staying on the form left the
      // seller wondering whether it saved at all.
      navigate(returnTo);
      return order;
    } catch {
      return undefined; // toast handled in the hook
    }
  };

  // Attempt to leave the form — prompt to save if there are unsaved changes.
  const attemptLeave = () => {
    if (methods.formState.isDirty) {
      setLeaveOpen(true);
    } else {
      navigate(returnTo);
    }
  };

  const handleSaveAndLeave = async () => {
    // handleSaveDraft already routes to Draft Orders on success.
    if (await handleSaveDraft()) setLeaveOpen(false);
  };

  const handleDiscardAndLeave = () => {
    setLeaveOpen(false);
    navigate(returnTo);
  };

  const onSubmit = async (data: OrderFormValues) => {
    // Find selected courier from fetched list
    const selectedCourier = availableCouriersRef.current.find(
      (c) => (c._selectionKey ?? c.courierId) === data.selectedCourierId,
    );

    if (!selectedCourier) {
      // Never fail silently — land the seller on the courier step and say why,
      // otherwise "Ship Order" looks like a dead button.
      setCurrentStep(STEPS.length);
      window.scrollTo({ top: 0, behavior: "smooth" });
      toast.error(
        isRatesLoading
          ? "Still fetching courier rates — please try again in a moment"
          : "Please select a courier partner",
      );
      return;
    }

    if (selectedCourier._orderType === "B2B" && selectedCourier.requiresInvoicePdf &&
        data.invoices?.some((invoice) => !invoice.fileUrl)) {
      setBusinessDetailsOpen(true);
      setCurrentStep(1);
      toast.error("This courier needs a PDF for each B2B invoice. Upload it under B2B / heavy shipment details.");
      return;
    }

    if (!data.pickupAddressId) {
      toast.error("Please select a pickup address");
      return;
    }

    const products = normalizeOrderProducts(data.products);
    const { totalOrderValue, codAmount } = calculateOrderAmounts(data, products);
    if (selectedCourier.serviceProvider === "shipmozo" && totalOrderValue > 50000 && !data.invoices?.some((inv) => inv.ebnNumber?.trim())) {
      setBusinessDetailsOpen(true);
      setCurrentStep(1);
      toast.error("Add an e-way bill number for this high-value shipment");
      return;
    }

    // For B2B, derive aggregate top-level dimensions/weight from packages[].
    // Server still uses these for serviceability checks and order persistence.
    // weight: sum of package weights (kg → grams). dimensions: max across boxes.
    let topWeight = data.weight ?? 0;
    let topLength = data.length ?? 0;
    let topBreadth = data.breadth ?? 0;
    let topHeight = data.height ?? 0;
    const boxes = completedBoxes(data);
    if (boxes.length > 0 && (data.orderType === "B2B" || totalBoxCount(boxes) > 1)) {
      // Σ (per-box weight × qty), then convert kg → grams for the legacy top-level field.
      topWeight = Math.ceil(totalDeadWeightKg(boxes) * 1000);
      topLength = Math.max(...boxes.map((p) => p.length ?? 0));
      topBreadth = Math.max(...boxes.map((p) => p.breadth ?? 0));
      topHeight = Math.max(...boxes.map((p) => p.height ?? 0));
    }

    const payload: CreateOrderPayload = {
      orderId: data.orderId,
      orderDate: data.orderDate,
      orderType: data.orderType,
      paymentType: data.paymentType,
      buyerName: data.buyerName,
      buyerPhone: data.buyerPhone,
      buyerEmail: data.buyerEmail || undefined,
      address: data.address,
      address2: data.address2 || undefined,
      city: data.city,
      state: data.state,
      pincode: data.pincode,
      weight: topWeight,
      length: topLength,
      breadth: topBreadth,
      height: topHeight,
      chargeableWeight: selectedCourier.chargeableWeight,
      products,
      orderAmount: totalOrderValue,
      codAmount,
      discount: data.discount > 0 ? data.discount : undefined,
        courierId: selectedCourier.courierId,
      pickupAddressId: data.pickupAddressId,
      preferredPickupDate: data.preferredPickupDate,
      preferredPickupTime: data.preferredPickupTime || undefined,
      rate: {
        forward: selectedCourier.rate.forward,
        rto: selectedCourier.rate.rto,
        codCharges: selectedCourier.rate.codCharges,
        otherCharges: selectedCourier.rate.otherCharges,
        freightCharge: selectedCourier.rate.freightCharge,
        totalCharge: selectedCourier.rate.totalCharge,
        zone: selectedCourier.zone.code,
      },

      // B2B-specific fields
      ...(totalBoxCount(boxes) > 1 || data.orderType === "B2B" ? { packages: boxes.map((p, i) => ({
        boxId: p.boxId || `BOX-${i + 1}`, quantity: normalizeQuantity(p.quantity),
        weight: p.weight ?? 0, length: p.length ?? 0, breadth: p.breadth ?? 0, height: p.height ?? 0,
      })) } : {}),
      ...(data.orderType === "B2B" && {
        companyName: data.companyName,
        companyGst: data.gstin,
        chargesBreakdown: (selectedCourier as any)._b2bRate
          ? {
              baseFreight: (selectedCourier as any)._b2bRate.baseFreight,
              overheads: (selectedCourier as any)._b2bRate.overheads,
              total: (selectedCourier as any)._b2bRate.total,
            }
          : undefined,
      }),
      ...((data.orderType === "B2B" || data.invoices?.some((inv) => inv.ebnNumber)) && {
        invoices: data.invoices?.map((inv) => ({
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: inv.invoiceDate,
          invoiceValue: inv.invoiceValue,
          ebn: inv.ebnNumber || undefined,
          ebnExpiry: inv.ebnExpiry || undefined,
          fileUrl: inv.fileUrl || undefined,
        })),
      }),
    };

    try {
      // Shipping a saved draft promotes it in place; otherwise create anew.
      const order = draftId
        ? await shipDraftMutation.mutateAsync({ id: draftId, payload })
        : await createOrderMutation.mutateAsync(payload);
      navigate(searchParams.has("returnTo") ? returnTo : withOrdersReturnTo(`/orders/${order.id}`, returnTo));
    } catch {
      // Error handled by mutation onError
    }
  };

  // Fields that belong to each step — used to route validation errors & per-step validation
  const STEP1_FIELDS = [
    "orderType", "orderId", "orderDate", "paymentType",
    "buyerName", "buyerPhone", "buyerEmail", "pincode", "city", "state", "address", "address2",
    "companyName", "gstin", "invoices", "packages",
    "products", "weight", "length", "breadth", "height",
    "transactionFee", "discount", "prepaidAmount", "pickupAddressId", "preferredPickupDate", "preferredPickupTime",
  ] as const;
  const STEP2_FIELDS = ["selectedCourierId"] as const;
  const STEP1_SET = new Set<string>(STEP1_FIELDS);
  const STEP2_SET = new Set<string>(STEP2_FIELDS);

  const FIELD_LABELS: Record<string, string> = {
    orderType: "Order Type",
    orderId: "Order ID",
    orderDate: "Order Date",
    paymentType: "Payment Type",
    buyerName: "Buyer Name",
    buyerPhone: "Buyer Phone",
    buyerEmail: "Buyer Email",
    pincode: "Pincode",
    city: "City",
    state: "State",
    address: "Address",
    address2: "Apartment, suite, landmark",
    companyName: "Company Name",
    gstin: "GSTIN",
    invoices: "Invoices",
    packages: "Packages",
    products: "Products",
    weight: "Weight",
    length: "Length",
    breadth: "Breadth",
    height: "Height",
    transactionFee: "Transaction Fee",
    discount: "Discount",
    prepaidAmount: "Prepaid Amount",
    pickupAddressId: "Pickup Address",
    preferredPickupDate: "Pickup Date",
    preferredPickupTime: "Pickup Time",
    selectedCourierId: "Courier",
  };

  // Collect labeled fields that currently have errors, in the order given.
  // For array fields (products/packages/invoices), include the row indices
  // of the items that actually have errors so the user knows which row to fix.
  const getErroredLabels = (
    errors: FieldErrors<OrderFormValues>,
    fields: readonly string[],
  ): string[] => {
    const seen = new Set<string>();
    const labels: string[] = [];
    for (const f of fields) {
      const err = errors[f as keyof OrderFormValues] as unknown;
      if (!err) continue;
      const baseLabel = FIELD_LABELS[f] || f;
      let label = baseLabel;
      if (Array.isArray(err)) {
        const indices = err
          .map((item, i) => (item ? i + 1 : null))
          .filter((v): v is number => v !== null);
        if (indices.length > 0) {
          label = `${baseLabel} (row ${indices.join(", ")})`;
        }
      }
      if (!seen.has(label)) {
        seen.add(label);
        labels.push(label);
      }
    }
    return labels;
  };

  const makeBookingIssues = (errors: FieldErrors<OrderFormValues>, fields: readonly string[]) => {
    const messages = (value: any): string[] => {
      if (!value || typeof value !== "object") return [];
      if (typeof value.message === "string") return [value.message];
      return Object.entries(value).filter(([key]) => !["ref", "type", "types"].includes(key)).flatMap(([, child]) => messages(child));
    };
    return getErroredLabels(errors, fields).map(label => {
      const key = Object.keys(FIELD_LABELS).find(k => label.startsWith(FIELD_LABELS[k])) || fields[0];
      const details = [...new Set(messages(errors[key as keyof OrderFormValues]))].join("; ");
      return { label, message: `${label}${details ? `: ${details}` : ": check this field."}`, onFix: () => {
        setCurrentStep(STEP2_SET.has(key) ? 2 : 1);
        requestAnimationFrame(() => {
          const row = label.match(/row (\d+)/)?.[1];
          const prefix = row ? `${key}.${Number(row) - 1}.` : `${key}.`;
          const target = [...document.querySelectorAll<HTMLElement>("[name]")].find(e => e.getAttribute("name") === key || e.getAttribute("name")?.startsWith(prefix));
          target?.scrollIntoView({ behavior: "smooth", block: "center" }); target?.focus({ preventScroll: true });
        });
      } };
    });
  };

  const onError = (errors: FieldErrors<OrderFormValues>) => {
    const errorKeys = Object.keys(errors);
    if (errorKeys.length === 0) return;
    if (errorKeys.some((key) => ["companyName", "gstin", "invoices", "packages"].includes(key))) setBusinessDetailsOpen(true);

    // Determine which step owns the first error and navigate there
    const firstKey = errorKeys.find((k) => STEP1_SET.has(k) || STEP2_SET.has(k)) ?? errorKeys[0];
    if (STEP1_SET.has(firstKey)) {
      setCurrentStep(1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (STEP2_SET.has(firstKey)) {
      setCurrentStep(2);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    // List every errored field across all steps so the user knows what to fix
    const allLabels = getErroredLabels(errors, [
      ...STEP1_FIELDS,
      ...STEP2_FIELDS,
      "selectedCourierId",
    ]);
    const description =
      allLabels.length > 0
        ? `Check: ${allLabels.join(", ")}`
        : "Please review the form and try again";

    setBookingIssues(makeBookingIssues(errors, [...STEP1_FIELDS, ...STEP2_FIELDS, "selectedCourierId"]));
    toast.error("Please fix form errors", { description });
  };

  const goToStep = async (step: number) => {
    // Validate current step fields when moving forward
    if (step > currentStep) {
      const fieldsToValidate =
        currentStep === 1 ? STEP1_FIELDS : currentStep === 2 ? STEP2_FIELDS : [];
      const isValid = await trigger([...fieldsToValidate]);
      if (!isValid) {
        const labels = getErroredLabels(methods.formState.errors, fieldsToValidate);
        setBookingIssues(makeBookingIssues(methods.formState.errors, fieldsToValidate));
        window.scrollTo({ top: 0, behavior: "smooth" });
        toast.error("Please fix the errors before proceeding", {
          description:
            labels.length > 0
              ? `Check: ${labels.join(", ")}`
              : undefined,
        });
        return;
      }
    }
    setCurrentStep(step);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleNext = () => goToStep(Math.min(currentStep + 1, STEPS.length));
  const handleBack = () => goToStep(Math.max(currentStep - 1, 1));

  // The ONLY way an order gets created: an explicit click on the final CTA while
  // standing on the last step. The <form> itself never submits (see onSubmit below),
  // so neither a phantom native submit nor an Enter keypress in some step-1 input
  // can ship an order behind the seller's back.
  const handleCreateOrder = () => {
    if (currentStep !== STEPS.length) return;
    void handleSubmit(onSubmit, onError)();
  };

  const nextLabel = currentStep === 1 ? "Select Courier & Ship" : undefined;

  return (
    <FormProvider {...methods}>
      <div className="wow-domestic-order">
        <ShippingTabs />
        <BookingErrorSummary issues={bookingIssues} />
        {kyc?.status !== "approved" && <div className="wow-notice" style={{marginBottom:20}}>KYC verification is required before booking. You can prepare and save an order now. <Link to="/settings/kyc">Complete KYC</Link></div>}
        {/* Page Header */}
        <div className="bg-background-elevated rounded-2xl border border-border-light mb-5 overflow-hidden">
          {/* Row 1: Title + Order Type */}
          <div className="flex items-center justify-between px-4 py-3 sm:px-5">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={attemptLeave}
                className="p-2 rounded-xl text-muted hover:text-primary hover:bg-primary/[0.06] border border-border-light hover:border-primary/20 transition-all"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h1 className="text-sm font-bold text-foreground leading-tight">
                  {draftId ? "Edit Draft Order" : "Add Order"}
                </h1>
                <p className="text-[11px] text-muted mt-0.5 hidden sm:block">
                  {draftId
                    ? "Update the details, then ship it whenever you're ready"
                    : "Fill in the details to create a shipping order"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={saveDraftMutation.isPending}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-muted border border-border-light hover:text-primary hover:border-primary/20 hover:bg-primary/[0.04] transition-all disabled:opacity-60"
              >
                {saveDraftMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">Save as Draft</span>
                <span className="sm:hidden">Draft</span>
              </button>

            </div>
          </div>

          {/* Divider */}
          <div className="mx-4 sm:mx-5 border-t border-border-light" />

        </div>

        {/* Form — grid is OUTSIDE motion containers so sticky works */}
        {/* Native submits are always swallowed — creating an order goes through
            handleCreateOrder only. Keeps implicit submission (Enter in a field,
            or a button whose `type` flips during a click) from shipping an order. */}
        <form onSubmit={(e) => e.preventDefault()} className="w-full pb-24 lg:pb-0">
          <div className="grid grid-cols-1 lg:grid-cols-10 gap-5 items-start w-full">
            {/* Left column: step content (animated) */}
            <div className="lg:col-span-7 min-w-0 min-h-[calc(100vh-12rem)]">
              <AnimatePresence mode="wait">
                {currentStep === 1 && (
                  <motion.div
                    key="step1"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.25 }}
                    className="space-y-4"
                  >
                    <PickupLocationSection />
                    <DeliveryDetailsSection />
                    <DomesticPaymentSection />
                    <ProductsSection />
                    <PackageDetailsSection />
                    <section className="rounded-2xl border border-slate-300 bg-white shadow-sm overflow-hidden">
                      <button type="button" aria-expanded={businessDetailsOpen} onClick={() => setBusinessDetailsOpen((open) => !open)} className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left font-semibold text-slate-900 hover:bg-slate-50">
                        <span>B2B / heavy load: company, boxes and invoice <span className="font-normal text-slate-600">{methods.watch("orderType") === "B2B" ? "(required for this courier)" : "(add when needed)"}</span></span>
                        <ChevronDown className={`h-4 w-4 transition-transform ${businessDetailsOpen ? "rotate-180" : ""}`} />
                      </button>
                      {businessDetailsOpen && <div className="space-y-4 border-t border-slate-200 p-4 sm:p-5">
                        <p className="text-sm text-slate-600">Add business details and separate box weights when needed. A business freight service requires these details before booking.</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <FormInput label="Company name" registration={methods.register("companyName")} error={methods.formState.errors.companyName?.message} />
                          <FormInput label="GSTIN" registration={methods.register("gstin")} error={methods.formState.errors.gstin?.message} />
                        </div>
                        <B2bPackagesSection />
                        <InvoiceDetailsSection />
                      </div>}
                    </section>
                    <details className="wow-details"><summary>Other Details (Optional)</summary><OrderDetailsSection hidePayment /></details>
                  </motion.div>
                )}

                {currentStep === 2 && (
                  <motion.div
                    key="step3"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.25 }}
                    className="space-y-4"
                  >
                    <CourierSelectionSection
                      onCouriersLoaded={handleCouriersLoaded}
                      onRatesLoadingChange={setIsRatesLoading}
                      onBusinessSelected={() => {
                        setBusinessDetailsOpen(true);
                        const values = methods.getValues();
                        if (completedBoxes(values).length === 0 && Number(values.weight) > 0) {
                          methods.setValue("packages", [{
                            boxId: "BOX-1", quantity: 1, weight: Number(values.weight) / 1000,
                            length: Number(values.length), breadth: Number(values.breadth), height: Number(values.height),
                          }]);
                        }
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Right column: sticky summary — OUTSIDE all motion.div containers */}
            <div className="hidden lg:block lg:col-span-3 min-w-0">
              <div className="sticky top-5 max-h-[calc(100vh-2.5rem)] overflow-y-auto scrollbar-thin">
                <ChargesSummarySection
                  isSubmitting={isSubmitting}
                  currentStep={currentStep}
                  totalSteps={STEPS.length}
                  onNext={handleNext}
                  onSubmit={handleCreateOrder}
                  onBack={currentStep > 1 ? handleBack : undefined}
                  nextLabel={nextLabel}
                  submitLabel="Ship Now"
                  onSaveDraft={handleSaveDraft}
                  isSavingDraft={saveDraftMutation.isPending}
                />
              </div>
            </div>
          </div>

          {/* Mobile fixed bottom bar */}
          <MobileBottomBar
            isSubmitting={isSubmitting}
            currentStep={currentStep}
            totalSteps={STEPS.length}
            onNext={handleNext}
            onSubmit={handleCreateOrder}
            onBack={currentStep > 1 ? handleBack : undefined}
            nextLabel={nextLabel}
            submitLabel="Ship Now"
            onSaveDraft={handleSaveDraft}
            isSavingDraft={saveDraftMutation.isPending}
          />
        </form>

        {/* Save-as-draft prompt when leaving with unsaved changes */}
        <AnimatePresence>
          {leaveOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
              onClick={() => setLeaveOpen(false)}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm bg-background-elevated rounded-2xl border border-border-light shadow-xl p-5"
              >
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/10 flex items-center justify-center shrink-0">
                    <Save className="w-5 h-5 text-amber-600" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-foreground">Save as draft?</h3>
                    <p className="text-xs text-muted mt-0.5">
                      You have unsaved changes. Save this order as a draft to finish it later.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 mt-4">
                  <button
                    type="button"
                    onClick={handleDiscardAndLeave}
                    className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-red-500 border border-red-200 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveAndLeave}
                    disabled={saveDraftMutation.isPending}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold text-white bg-primary hover:bg-primary-hover transition-colors disabled:opacity-60"
                  >
                    {saveDraftMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Draft
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setLeaveOpen(false)}
                  className="w-full mt-2 py-2 text-xs font-medium text-muted hover:text-foreground transition-colors"
                >
                  Keep editing
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </FormProvider>
  );
}

function DomesticPaymentSection() {
  const { watch, setValue } = useFormContext<OrderFormValues>();
  const payment = watch("paymentType");
  return <Section title="Payment Method" description="Select the payment mode chosen by the buyer for this order."><fieldset className="wow-radio-field"><legend className="sr-only">Payment Method</legend><label><input type="radio" name="domestic-payment" checked={payment === "cod"} onChange={() => setValue("paymentType", "cod", { shouldDirty: true })} />Cash on Delivery <Guide>The courier collects the outstanding COD amount from the buyer. Your agreed COD collection charges apply.</Guide></label><label><input type="radio" name="domestic-payment" checked={payment === "prepaid"} onChange={() => setValue("paymentType", "prepaid", { shouldDirty: true })} />Prepaid <Guide>The buyer has already paid. No payment is collected by the delivery courier.</Guide></label></fieldset></Section>;
}

