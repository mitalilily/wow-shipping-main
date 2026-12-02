/** Repair only the last (Order Date) column of an existing billing CSV.
 * Never regenerate old invoices from today's order/rate data.
 */
export function repairBillingCsvMidnightDates(content: string): { content: string; repairedRows: number } {
  const header = content.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0];
  if (header !== "Order ID,Order Type,AWB,Freight Charges,COD Charges,Other Charges,Order Date") {
    throw new Error("Unrecognised billing CSV header; refusing to change document");
  }
  let repairedRows = 0;
  const repaired = content.replace(/,(\d{4}-\d{2}-\d{2}) 24:([0-5]\d):([0-5]\d)(?=\r?$)/gm,
    (original, day: string, minute: string, second: string) => {
      const parsed = new Date(`${day}T00:00:00.000Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
        throw new Error("Invalid date in billing CSV; refusing to change document");
      }
      repairedRows++;
      return `,${day} 00:${minute}:${second}`;
    });
  return { content: repaired, repairedRows };
}
