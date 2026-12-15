// Helen office line — test-only helpers. Live transfer is not wired here.
// VITE_HELEN=1 shows the tab/dock; production builds omit it.

export const HELEN_DID = "+13203857608";
export const HELEN_DID_PRETTY = "(320) 385-7608";
export const LEVI_CELL = "+12196140913";
export const DOCK_LS = "helen_dock_pinned";

export function isHelenEnabled() {
  try {
    return String(import.meta.env?.VITE_HELEN || "") === "1";
  } catch {
    return false;
  }
}

/** Digits to E.164-ish US. Empty if fewer than 10 digits. */
export function toE164(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const d = s.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  if (d.length === 10) return `+1${d}`;
  if (s.startsWith("+") && d.length >= 10) return `+${d}`;
  return "";
}

export function prettyPhone(raw) {
  const e = toE164(raw);
  if (!e) return String(raw || "").trim();
  const d = e.slice(2);
  if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return e;
}

export function isDockPinned() {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(DOCK_LS) === "1";
}

export function setDockPinned(on) {
  if (typeof localStorage === "undefined") return;
  if (on) localStorage.setItem(DOCK_LS, "1");
  else localStorage.removeItem(DOCK_LS);
}

/** tel: href for the device dialer (you talk). Empty if not a number. */
export function deviceDialHref(raw) {
  const e = toE164(raw);
  return e ? `tel:${e}` : "";
}
