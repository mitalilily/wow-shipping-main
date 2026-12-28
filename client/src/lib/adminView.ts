const KEY = "wowshipping:admin-seller-view";
const ENDED = "ended";

export function adminViewToken(): string | null {
  try { const token = sessionStorage.getItem(KEY); return token === ENDED ? null : token; } catch { return null; }
}

export function adminViewMode(): boolean {
  try { return sessionStorage.getItem(KEY) !== null; } catch { return false; }
}

export function saveAdminViewToken(token: string) {
  sessionStorage.setItem(KEY, token);
}

export function clearAdminViewToken() {
  try { sessionStorage.setItem(KEY, ENDED); } catch { /* Storage may be unavailable. */ }
}

export function resetAdminViewMode() {
  try { sessionStorage.removeItem(KEY); } catch { /* Storage may be unavailable. */ }
}
