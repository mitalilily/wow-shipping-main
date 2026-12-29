const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
export const b2bGeographicGroups: Record<string, { cities?: string[]; states?: string[] }> = {
  NE1: { cities: ["Guwahati"] },
  NE2: { states: ["Nagaland", "Sikkim", "Assam", "Arunachal Pradesh", "Meghalaya", "Manipur", "Mizoram", "Tripura"] },
  E1: { cities: ["Raipur", "Kolkata", "Siliguri", "Bhubaneswar", "Bhubaneshwar", "Patna", "Ranchi"] },
  E2: { states: ["Odisha", "Orissa", "Chhattisgarh", "West Bengal", "Bihar", "Jharkhand"] },
  S1: { cities: ["Hyderabad", "Bangalore", "Bengaluru", "Banglor", "Chennai"] },
  S2: { states: ["Telangana", "Andhra Pradesh", "Karnataka"] },
  S3: { states: ["Tamil Nadu", "Puducherry", "Pondicherry"] },
  S4: { states: ["Kerala"] },
  W1: { states: ["Gujarat"] },
  W2: { states: ["Maharashtra", "Goa", "Dadra and Nagar Haveli and Daman and Diu", "Daman and Diu", "Dadra and Nagar Haveli"] },
  C1: { cities: ["Indore", "Bhopal"] },
  C2: { states: ["Madhya Pradesh"] },
  N1: { states: ["Delhi", "NCT of Delhi"], cities: ["Delhi", "New Delhi", "Gurgaon", "Gurugram", "Faridabad", "Ghaziabad", "Noida", "Sahibabad", "Sahibabad", "Jaipur"] },
  N2: { states: ["Chandigarh"], cities: ["Chandigarh", "Ludhiana", "Dehradun"] },
  N3: { cities: ["Baddi", "Jammu"], states: ["Haryana", "Uttar Pradesh", "Punjab", "Uttarakhand", "Rajasthan"] },
  N4: { states: ["Jammu and Kashmir", "Jammu & Kashmir", "Himachal Pradesh", "Ladakh"] },
};

/** City exceptions take precedence over state groups. Unknown locations stay unmapped. */
export function b2bGeographicZone(city: string | null | undefined, state: string | null | undefined, pincode?: string): string | null {
  if (pincode && b2bPinExceptions[pincode]) return b2bPinExceptions[pincode];
  const c = normalize(city ?? ""), s = normalize(state ?? "");
  for (const [code, group] of Object.entries(b2bGeographicGroups)) if (c && group.cities?.some(v => normalize(v) === c)) return code;
  for (const [code, group] of Object.entries(b2bGeographicGroups)) if (s && group.states?.some(v => normalize(v) === s)) return code;
  return null;
}

// Exact PIN exceptions from the existing location seed, interpreted using the B2B groups above.
export const b2bPinExceptions: Record<string, string> = {
  "110001": "N1",
  "110020": "N1",
  "110085": "N1",
  "122001": "N1",
  "201301": "N1",
  "560001": "S1",
  "560068": "S1",
  "600001": "S1",
  "600040": "S1",
  "700001": "E1",
  "700091": "E1",
  "500001": "S1",
  "500081": "S1",
  "302001": "N1",
  "302020": "N1",
  "160001": "N2",
  "462001": "C1",
  "452001": "C1",
  "800001": "E1",
  "751001": "E1",
  "834001": "E1",
  "781001": "NE1",
  "180001": "N3"
};
