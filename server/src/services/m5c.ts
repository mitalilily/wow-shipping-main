import axios from "axios";
import { createHash } from "node:crypto";
import { AppError } from "../utils/AppError.js";
import { reportCourierResponse, type CourierResponseObserver } from "./courierResponse.js";
export const M5C_BASE = "https://apiv2.m5clogs.com";
export const M5C_PATHS = {
  shipment: "/api/shipping/AddShipment",
  csbv: "/api/Shipping/AddShipmentCSBV",
  tracking: "/api/Track/GetTrackings",
  services: "/api/GetService/GetServiceList",
  manifest: "/api/Manifest/CreateManifest",
  otp: "/api/GETOTP/DHLOTP",
} as const;
export type M5cCredentials = {
  accountCode: string;
  username: string;
  password: string;
  accessKey: string;
};
export type M5cTransport = (request: {
  method: string;
  url: string;
  headers: Record<string, string>;
  data?: unknown;
  timeout: number;
  maxRedirects: number;
}) => Promise<{ data: any; status?: number; headers?: Record<string, unknown> }>;
const tokens = new Map<string, { value: string; expires: number }>();
const pending = new Map<string, Promise<string>>();
export class M5cClient {
  responseObserver?: CourierResponseObserver;
  private fingerprint: string;
  constructor(
    private credentials: M5cCredentials,
    private transport: M5cTransport = (request) => axios.request(request),
  ) {
    for (const key of [
      "accountCode",
      "username",
      "password",
      "accessKey",
    ] as const)
      if (!credentials[key]?.trim())
        throw new AppError(400, `M5C ${key} is required`);
    this.fingerprint = createHash("sha256")
      .update(JSON.stringify(credentials))
      .digest("hex");
  }
  private async token(): Promise<string> {
    const cached = tokens.get(this.fingerprint);
    if (cached && cached.expires > Date.now()) return cached.value;
    const inflight = pending.get(this.fingerprint);
    if (inflight) return inflight;
    const task = (async () => {
      try {
        const { data } = await this.transport({
          method: "POST",
          url: M5C_BASE + "/token",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          data: new URLSearchParams({
            UserName: this.credentials.username,
            Password: this.credentials.password,
            grant_type: "password",
          }).toString(),
          timeout: 30000,
          maxRedirects: 0,
        });
        if (typeof data?.access_token !== "string" || !data.access_token)
          throw new Error("missing token");
        const expires = Number(data.expires_in);
        if (!Number.isFinite(expires) || expires <= 0)
          throw new Error("invalid expiry");
        if (tokens.size >= 100) tokens.delete(tokens.keys().next().value!);
        tokens.set(this.fingerprint, {
          value: data.access_token,
          expires: Date.now() + Math.max(0, expires - 60) * 1000,
        });
        return data.access_token;
      } catch (error: any) {
        await reportCourierResponse(this.responseObserver, {
          operation: "authenticate",
          httpStatus: error?.response?.status,
          body: error?.response?.data,
          transportError: "Authentication did not return a usable token",
        }, [this.credentials.password, this.credentials.accessKey, this.credentials.username]);
        throw new AppError(
          502,
          "M5C authentication failed. Check the username, password and API activation with M5C.",
        );
      }
    })();
    pending.set(this.fingerprint, task);
    try {
      return await task;
    } finally {
      pending.delete(this.fingerprint);
    }
  }
  async authenticate() {
    await this.token();
    return { authenticated: true };
  }
  async call(
    operation: keyof typeof M5C_PATHS,
    payload: Record<string, unknown> = {},
  ) {
    const token = await this.token();
    const c = this.credentials;
    const body =
      operation === "services"
        ? { AccountCode: c.accountCode }
        : operation === "otp"
          ? payload
          : {
              ...payload,
              ValidateAccount: [
                {
                  AccountCode: c.accountCode,
                  Username: c.username,
                  Password: c.password,
                  AccessKey: c.accessKey,
                },
              ],
            };
    let response: Awaited<ReturnType<M5cTransport>>;
    try {
      response = await this.transport({
        method: operation === "services" ? "GET" : "POST",
        url: M5C_BASE + M5C_PATHS[operation],
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        data: body,
        timeout: 45000,
        maxRedirects: 0,
      });
    } catch (error: any) {
      await reportCourierResponse(this.responseObserver, {
        operation,
        httpStatus: error?.response?.status,
        requestId: error?.response?.headers?.["x-request-id"],
        body: error?.response?.data,
        transportError: error?.response ? undefined : "No HTTP response received",
      }, [token, c.password, c.accessKey, c.username]);
      throw new AppError(
        502,
        operation === "shipment" || operation === "csbv"
          ? "M5C booking outcome is uncertain. Reconcile this reference with M5C before retrying."
          : "M5C request failed. Check account access and try again later.",
      );
    }
    const { data } = response;
    await reportCourierResponse(this.responseObserver, {
      operation,
      httpStatus: response.status ?? 200,
      requestId: typeof response.headers?.["x-request-id"] === "string" ? response.headers["x-request-id"] : undefined,
      body: data,
    }, [token, c.password, c.accessKey, c.username]);
    const root = Array.isArray(data) ? data[0] : data;
    const responses = root?.ShipmentResponses ?? root?.messages;
    if (
      Array.isArray(responses) &&
      responses.some((r: any) =>
        r.Status !== undefined
          ? r.Status !== "Success"
          : r.Response !== undefined
            ? String(r.Response) !== "1"
            : false,
      )
    )
      throw new AppError(
        422,
        "M5C rejected the request. Verify shipment data and service eligibility with the provider.",
      );
    if (operation === "services") {
      if (
        !Array.isArray(data) ||
        data.some(
          (s: any) => typeof s.Code !== "string" || typeof s.Name !== "string",
        )
      )
        throw new AppError(502, "M5C returned an invalid service catalog");
      return data.map((s: any) => ({
        code: s.Code,
        name: s.Name,
        sector: String(s.Sector || ""),
      }));
    }
    if (!root || typeof root !== "object")
      throw new AppError(502, "M5C returned an invalid response");
    if (operation === "shipment" || operation === "csbv") {
      const awb = root.shipmentDetails?.[0]?.AwbNo;
      if ((typeof awb !== "string" && typeof awb !== "number") ||
          !/^[a-z0-9_-]{1,64}$/i.test(String(awb)) || awb === 0 || awb === "0")
        throw new AppError(
          502,
          "M5C booking outcome is uncertain: no AWB returned. Reconcile before retrying.",
        );
    }
    return root;
  }
}
export function m5cPdf(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 14000000 ||
    !/^[A-Za-z0-9+/=\r\n]+$/.test(value)
  )
    throw new AppError(502, "M5C did not return a valid PDF label");
  const buffer = Buffer.from(value, "base64");
  if (buffer.subarray(0, 5).toString() !== "%PDF-")
    throw new AppError(502, "M5C label is not a PDF");
  return buffer;
}
