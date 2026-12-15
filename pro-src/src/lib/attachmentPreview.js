// Turn a job/builder attachment into LocalDocViewer props.
// Fetch the bytes first so Windows Chrome shows the file on the page instead
// of treating a new-tab URL as a download.

import { docStorePdfUrl } from "./pdfOpen.js";

export async function attachmentPreviewPayload(att) {
  if (!att) return null;
  const name = String(att.name || "document").trim() || "document";
  const mime = String(att.mime || "").trim();
  const filename = /\.[a-z0-9]{2,5}$/i.test(name) ? name : mime.includes("pdf") ? name + ".pdf" : name;
  let url = String(att.url || "").trim();
  if (!url) {
    const key = String(att.key || att.id || "").trim();
    if (/^[a-z]{2,8}-[A-Za-z0-9._-]{1,64}$/.test(key)) url = docStorePdfUrl(key);
  }
  if (!url && !att.blob) return null;
  if (att.blob instanceof Blob) {
    return { blob: att.blob, title: name, filename };
  }
  if (url) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const raw = await res.blob();
        const type = mime || raw.type || "application/pdf";
        const blob =
          raw.type && raw.type !== "application/octet-stream"
            ? raw
            : new Blob([raw], { type });
        return { blob, title: name, filename };
      }
    } catch {
      /* fall through to the raw URL */
    }
    return { url, title: name, filename };
  }
  return null;
}
