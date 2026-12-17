export type CourierResponse = {
  operation: string;
  httpStatus?: number;
  requestId?: string;
  body?: unknown;
  transportError?: string;
};

export type CourierResponseObserver = (response: CourierResponse) => Promise<void>;

const diagnosticField = /^(?:status|statuscode|success|result|error|errors|errorcode|errormessage|errordescription|message|messages|description|reason|code|response|statusdescription|orderstatus|shipmentstatus|awb|awbno|awbnumber|trackingno|trackingnumber|docketno|orderid|courierid|reference|referenceid|referenceno|referencenumber|shipperid|warehouseid|requestid|correlationid|shipmentid|servicecode|totalcharges)$/i;
const container = /^(?:data|details|shippingdetails|shipmentdetails|shipmentresponses|orderdetails|errorresponse|errors|messages|response|result)$/i;
const diagnosticKey = (key: string) => key.replace(/[^a-z0-9]/gi, "");

export function cleanCourierResponse(body: unknown, credentials: string[] = []): unknown {
  const secrets = credentials.filter(secret => typeof secret === "string" && secret.length >= 3);
  let remaining = 12000;
  let nodes = 300;
  function cleanText(value: string) {
    let safe = value.slice(0, Math.min(1500, remaining));
    for (const secret of secrets) safe = safe.split(secret).join("[redacted]");
    safe = safe
      .replace(/(?:https?:\/\/|www\.)[^\s<>"']+/gi, "[link removed]")
      .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[email removed]")
      .replace(/\b(?:bearer|basic)\s+[\w./=+-]+/gi, "[credential removed]")
      .replace(/\b(?:password|token|secret|(?:api|access|private|public)[\s_-]*key)\s*[:=]\s*["']?[\w./=+-]+/gi, "[credential removed]")
      .replace(/\b[A-Z0-9+/=_-]{80,}\b/gi, "[long value removed]");
    remaining -= safe.length;
    return safe;
  }
  function visit(value: unknown, depth: number, allowText: boolean): unknown {
    if (depth > 6 || remaining <= 0 || --nodes < 0 || value === undefined) return undefined;
    if (typeof value === "string") return allowText ? cleanText(value) : undefined;
    if (value === null || typeof value === "boolean" || typeof value === "number")
      return allowText ? value : undefined;
    if (Array.isArray(value)) return value.slice(0, 15).map(item => visit(item, depth + 1, allowText)).filter(item => item !== undefined);
    if (typeof value !== "object") return undefined;
    const fields = Object.entries(value).slice(0, 100).flatMap(([key, item]) => {
      const name = diagnosticKey(key);
      if (!diagnosticField.test(name) && !container.test(name)) return [];
      const sanitized = visit(item, depth + 1, diagnosticField.test(name));
      return sanitized === undefined ? [] : [[key, sanitized]];
    });
    return Object.fromEntries(fields);
  }
  if (typeof body === "string") {
    try { return visit(JSON.parse(body), 0, false); }
    catch { return { format: "non-JSON", characters: body.length }; }
  }
  return visit(body, 0, false);
}

export function reportCourierResponse(
  observer: CourierResponseObserver | undefined,
  response: CourierResponse,
  secretValues: string[],
) {
  if (!observer) return;
  const requestId = typeof response.requestId === "string" &&
    /^[a-zA-Z0-9_.:-]{1,120}$/.test(response.requestId) &&
    !secretValues.some(secret => secret && response.requestId!.includes(secret))
    ? response.requestId : undefined;
  return observer({
    operation: response.operation,
    httpStatus: response.httpStatus,
    requestId,
    ...(response.body !== undefined ? { body: cleanCourierResponse(response.body, secretValues) } : {}),
    transportError: response.transportError,
  });
}
