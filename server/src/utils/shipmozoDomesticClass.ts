/** Domestic services selected for B2B in the pricing catalogue. Provider IDs remain authoritative. */
export const shipmozoB2bServices = [
  "DP World B2B LTL",
  "DTDC B2B LTL",
  "Delhivery B2B 10 CFT (For Dense Load)",
  "Delhivery B2B LTL",
  "Delhivery B2B LTL - N1 Special",
  "Delhivery B2B LTL II",
  "Delhivery Surat SPCL LTL",
  "Ekart B2B",
  "GATI B2B LTL",
  "Movin B2B LTL Air",
  "Movin B2B LTL Surface",
  "Rivigo LTL B2B",
  "TCI Express LTL B2B",
  "XpressBees LTL B2B"
] as const;
const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const b2bNames = new Set(shipmozoB2bServices.map(normalize));
export function shipmozoDomesticType(name: string): "b2b" | "b2c" {
  return b2bNames.has(normalize(name)) ? "b2b" : "b2c";
}
