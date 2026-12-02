export function completedOutcomeRate(delivered: number, rto: number): number {
  const completed = delivered + rto;
  return completed > 0 ? (delivered / completed) * 100 : 0;
}

export function rtoOutcomeRate(delivered: number, rto: number): number {
  const completed = delivered + rto;
  return completed > 0 ? (rto / completed) * 100 : 0;
}

export function netLogisticsRevenue(grossRevenue: number, logisticCost: number): number {
  return grossRevenue - logisticCost;
}
