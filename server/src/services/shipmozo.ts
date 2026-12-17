import axios from "axios";
import { PDFDocument } from "pdf-lib";
import { AppError } from "../utils/AppError.js";
import { reportCourierResponse, type CourierResponseObserver } from "./courierResponse.js";

export const SHIPMOZO_BASE = "https://shipping-api.com/app/api/v1";
export const SHIPMOZO_ENDPOINTS = {
  info: ["GET", "/info"],
  login: ["POST", "/login"],
  countries: ["GET", "/countries"],
  states: ["GET", "/states"],
  serviceability: ["POST", "/pincode-serviceability"],
  reasons: ["GET", "/get-return-reason"],
  warehouses: ["GET", "/get-warehouses"],
  createWarehouse: ["POST", "/create-warehouse"],
  updateWarehouse: ["POST", "/order/update-warehouse"],
  shipper: ["POST", "/create-shipper"],
  push: ["POST", "/push-order"],
  internationalPush: ["POST", "/international-push-order"],
  returnPush: ["POST", "/push-return-order"],
  rates: ["POST", "/rate-calculator"],
  internationalRates: ["POST", "/international-rate-calculator"],
  assign: ["POST", "/assign-courier"],
  autoAssign: ["POST", "/auto-assign-order"],
  pickup: ["POST", "/schedule-pickup"],
  cancel: ["POST", "/cancel-order"],
  label: ["GET", "/get-order-label/:id"],
  tracking: ["GET", "/track-order"],
  detail: ["GET", "/get-order-detail/:id"],
  generateManifest: ["GET", "/generate-manifest"],
  manifests: ["GET", "/get-manifests"],
  ndr: ["GET", "/get-ndr-all"],
  ndrAction: ["POST", "/ndr-action/:id"],
} as const;
export type ShipmozoOperation = keyof typeof SHIPMOZO_ENDPOINTS;
export type ShipmozoKeys = { publicKey: string; privateKey: string };
export type ShipmozoTransport = (request: {
  method: string;
  url: string;
  headers: Record<string, string>;
  data?: unknown;
  params?: Record<string, unknown>;
  timeout: number;
  maxRedirects: number;
  maxContentLength: number;
}) => Promise<{ data: any; status?: number; headers?: Record<string, unknown> }>;
export class ShipmozoError extends AppError {
  constructor(
    message: string,
    readonly ambiguous = false,
  ) {
    super(502, `Shipmozo: ${message}`);
  }
}
// One process/IP budget shared across all account instances. Never retry purchases.
let windowStart = Date.now(),
  requests = 0;
function budget() {
  if (Date.now() - windowStart >= 60000) {
    windowStart = Date.now();
    requests = 0;
  }
  if (++requests > 220)
    throw new AppError(
      429,
      "Courier request limit reached. Please retry after a minute.",
    );
}
export class ShipmozoClient {
  responseObserver?: CourierResponseObserver;
  constructor(
    private keys: ShipmozoKeys,
    private transport: ShipmozoTransport = (request) => axios.request(request),
  ) {
    if (!keys.publicKey?.trim() || !keys.privateKey?.trim())
      throw new AppError(503, "Configure both Shipmozo API keys first");
  }
  async call(
    operation: ShipmozoOperation,
    payload: Record<string, unknown> = {},
    id?: string,
  ): Promise<any> {
    budget();
    const [method, path] = SHIPMOZO_ENDPOINTS[operation];
    if (path.includes(":id") && (!id || !/^[A-Za-z0-9_-]{1,100}$/.test(id)))
      throw new AppError(400, "Invalid courier reference");
    const isPublic = operation === "info" || operation === "login";
    let response: any;
    try {
      response = await this.transport({
        method,
        url: SHIPMOZO_BASE + path.replace(":id", encodeURIComponent(id || "")),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "WOWShipping/1.0",
          ...(!isPublic
            ? {
                "public-key": this.keys.publicKey,
                "private-key": this.keys.privateKey,
              }
            : {}),
        },
        ...(method === "GET" ? { params: payload } : { data: payload }),
        timeout: 25000,
        maxRedirects: 0,
        maxContentLength: 16 * 1024 * 1024,
      });
    } catch (error: any) {
      const status = error?.response?.status;
      await reportCourierResponse(this.responseObserver, {
        operation,
        httpStatus: status,
        requestId: error?.response?.headers?.["x-request-id"],
        body: error?.response?.data,
        transportError: status ? undefined : "No HTTP response received",
      }, [this.keys.publicKey, this.keys.privateKey]);
      if (status === 429)
        throw new AppError(
          429,
          "Shipmozo request limit reached. Please retry later.",
        );
      throw new ShipmozoError(
        status
          ? `HTTP ${status}; check courier availability and credentials`
          : "Request outcome is unconfirmed; reconcile before retrying a live action",
        true,
      );
    }
    const envelope = response.data;
    await reportCourierResponse(this.responseObserver, {
      operation,
      httpStatus: response.status ?? 200,
      requestId: typeof response.headers?.["x-request-id"] === "string" ? response.headers["x-request-id"] : undefined,
      body: envelope,
    }, [this.keys.publicKey, this.keys.privateKey]);
    if (
      !envelope ||
      typeof envelope !== "object" ||
      String(envelope.result) !== "1"
    ) {
      let message =
        typeof envelope?.message === "string"
          ? envelope.message.slice(0, 400)
          : "Unrecognised courier response";
      for (const secret of [this.keys.publicKey, this.keys.privateKey])
        message = message.split(secret).join("[redacted]");
      throw new ShipmozoError(
        message,
        !envelope || !["0", "1"].includes(String(envelope.result)),
      );
    }
    return envelope.data;
  }
  async label(awb: string, imageFallback = false): Promise<Buffer> {
    const result = await this.call(
      "label",
      imageFallback ? {} : { type_of_label: "PDF" },
      awb,
    );
    const row = Array.isArray(result) ? result[0] : result;
    const source = row?.label;
    if (typeof source !== "string")
      throw new ShipmozoError("Carrier label is missing");
    let bytes: Buffer;
    if (source.startsWith("data:image/png;base64,")) {
      const png = Buffer.from(
        source.slice("data:image/png;base64,".length),
        "base64",
      );
      if (png.length > 12 * 1024 * 1024)
        throw new ShipmozoError("Carrier label is too large");
      const doc = await PDFDocument.create();
      const image = await doc.embedPng(png);
      const page = doc.addPage([image.width, image.height]);
      page.drawImage(image, {
        x: 0,
        y: 0,
        width: image.width,
        height: image.height,
      });
      bytes = Buffer.from(await doc.save());
    } else if (source.startsWith("data:application/pdf;base64,"))
      bytes = Buffer.from(source.split(",")[1], "base64");
    else {
      if (imageFallback)
        throw new ShipmozoError("Carrier did not return its inline label");
      try {
        bytes = await shipmozoPdf(source);
      } catch {
        return this.label(awb, true);
      }
    }
    if (bytes.subarray(0, 5).toString() !== "%PDF-")
      throw new ShipmozoError("Carrier label is not a PDF");
    return bytes;
  }
}
export async function shipmozoPdf(source: string) {
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    throw new ShipmozoError("Invalid carrier document URL");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    ![
      "shipping-api.com",
      "www.shipping-api.com",
      "shipmozo.com",
      "www.shipmozo.com",
      "app.shipmozo.com",
      "panel.shipmozo.com",
    ].includes(url.hostname)
  )
    throw new ShipmozoError(
      "Unapproved carrier document host; contact support",
    );
  const result = await axios.get(url.href, {
    responseType: "arraybuffer",
    timeout: 25000,
    maxRedirects: 0,
    maxContentLength: 16 * 1024 * 1024,
  });
  const bytes = Buffer.from(result.data);
  if (bytes.subarray(0, 5).toString() !== "%PDF-")
    throw new ShipmozoError("Carrier document is not a PDF");
  return bytes;
}
export const shipmozoArray = (data: any): any[] =>
  Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
export function shipmozoOrderDetail(data: unknown, orderId: string) {
  const entries = Array.isArray(data) ? data : [data];
  return entries.find(row => String(row?.order_id) === orderId);
}
export function shipmozoAssignment(data: any) {
  const row = Array.isArray(data) ? data[0] : data;
  const awb = row?.awb_number ?? row?.shipping_details?.awb_number;
  if (typeof awb !== "string" && typeof awb !== "number")
    throw new ShipmozoError(
      "Assignment returned no AWB; reconcile the existing order before retrying",
      true,
    );
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(awb)))
    throw new ShipmozoError("Invalid AWB confirmation", true);
  return { awb: String(awb), data: row };
}
