// HTML counterpart of qbInvoicePdf.js and statementPdf.js. Coordinates and
// Helvetica metrics below intentionally mirror those print layouts in points.
// Keep these layout routines in step with the PDF writers when changing print.
import React from "react";
import { qbMoney, pdfSafeAscii } from "../lib/qbInvoicePdf.js";
import { POWERED_BY_LE, POWERED_BY_LE_PDF_COLOR, POWERED_BY_LE_PDF_SIZE, poweredByMark } from "../lib/brand.js";
import { tenantCompany, tenantZelleInstructions } from "../lib/tenantBranding.js";
import { resolvePdfLogoImageSync } from "../lib/companyLogoPdf.js";
import { qbCompany } from "../lib/jobToQbDoc.js";
import { stripCountrySuffix } from "../lib/docBillTo.js";
import { wrapPrintDescription } from "../lib/printDescription.js";

const pt = (n) => `${n}pt`;
const rgb = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(",")})`;

// A zero-height line box anchors the HTML text baseline at the PDF baseline.
// Text stays selectable; no PDF iframe, canvas, download, or font-size scaling.
function htmlPage(measure, normalize) {
  const items = [];
  return {
    items,
    text(x, y, value, { size = 10, bold = false, color = [0, 0, 0], align = "left" } = {}) {
      const text = normalize(String(value ?? ""));
      items.push({ type: "text", x: align === "right" ? x - measure(text, size, bold) : x, y, text, size, bold, color });
    },
    center(value, y, opts = {}) {
      this.text((612 - measure(value, opts.size || 10, opts.bold)) / 2, y, value, opts);
    },
    fillRect(x, y, w, h, color) { items.push({ type: "rect", x, y, w, h, color }); },
    dottedRule(x, end, y) { items.push({ type: "rule", x, y, w: end - x, dotted: true }); },
    rule(x, end, y, thickness = 0.5) { items.push({ type: "rule", x, y, w: end - x, thickness }); },
    image(name, x, y, w, h) { items.push({ type: "image", x, y, w, h }); },
    link(x, y, w, h, url) { items.push({ type: "link", x, y, w, h, url }); },
  };
}

function logoSrc(image) {
  if (!image?.bytes?.length) return undefined;
  let binary = "";
  for (const byte of image.bytes) binary += String.fromCharCode(byte);
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

function PaperPage({ page, logo, children }) {
  return <section className="doc-paper-page" style={{ position: "relative", width: "8.5in", height: children ? "auto" : "11in", minHeight: "11in", flexShrink: 0, background: "white", color: "black", fontFamily: "Helvetica, Arial, sans-serif", fontWeight: 400, letterSpacing: "normal", margin: "12pt auto", boxShadow: "0 2px 8px #0002" }}>
    <div data-testid="doc-paper-letterhead" style={{ position: "absolute", inset: 0 }}>
      {page?.items.map((item, i) => {
        const style = { position: "absolute", left: pt(item.x), top: pt(item.y) };
        if (item.type === "text") return <div key={i} style={{ ...style, height: 0, lineHeight: 0, fontSize: 0, whiteSpace: "pre" }}><span style={{ fontSize: pt(item.size), lineHeight: 0, verticalAlign: "baseline", fontWeight: item.bold ? 700 : 400, color: rgb(item.color) }}>{item.text}</span></div>;
        if (item.type === "image") return logo ? <img key={i} src={logo} alt="" style={{ ...style, width: pt(item.w), height: pt(item.h), maxWidth: "none" }} /> : null;
        if (item.type === "rect") return <div key={i} style={{ ...style, width: pt(item.w), height: pt(item.h), background: rgb(item.color) }} />;
        if (item.type === "rule") return <div key={i} style={{ ...style, width: pt(item.w), borderTop: `${pt(item.thickness || 1)} ${item.dotted ? "dotted" : "solid"} #babec5` }} />;
        if (item.type === "link") return /^https?:\/\//i.test(item.url) ? <a key={i} href={item.url} aria-label="Pay invoice online" target="_blank" rel="noopener noreferrer" style={{ ...style, width: pt(item.w), height: pt(item.h) }} /> : null;
        return null;
      })}
    </div>
    {children}
  </section>;
}

const invoiceLayout = (() => {
const PAGE_W = 612;
const PAGE_H = 792;
const M = 36;

// Colors (0..1 RGB) — mirror qb-pdf.js STYLE.colors
const GREEN = [6 / 255, 106 / 255, 52 / 255]; // #066a34
const GRAY = [141 / 255, 144 / 255, 150 / 255]; // #8d9096
const BLACK = [0, 0, 0];
const HEADERBG = [205 / 255, 225 / 255, 214 / 255]; // #cde1d6
const RULE = [186 / 255, 190 / 255, 197 / 255]; // #babec5

// Content must stop above the footer zone
const FOOTER_LIMIT = 700;

// Helvetica AFM advance widths (/1000 em, ASCII 32..126)
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELVB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

function textWidth(str, size, bold) {
  const t = bold ? HELVB : HELV;
  let w = 0;
  const s = pdfSafeAscii(str);
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 32 || c > 126) c = 32; // space, never "?"
    w += t[c - 32];
  }
  return (w / 1000) * size;
}
/** Word-wrap to a pixel width (returns lines). Preserves blank lines + bullets. */
function wrap(str, maxW, size, bold = false) {
  return wrapPrintDescription(str, maxW, (s) => textWidth(s, size, bold));
}


const Page = () => htmlPage(textWidth, pdfSafeAscii);
function layout(data) {
  const docType = String(data.docType || "INVOICE").toUpperCase();
  const isEstimate = docType === "ESTIMATE";
  const company = data.company || {};
  const subtotal = data.subtotal != null ? Number(data.subtotal) : (data.lines || []).reduce((s, l) => s + Number(l.amount || 0), 0);
  const tax = Number(data.tax || 0);
  const discount = Number(data.discount || 0);
  const total =
    data.total != null
      ? Number(data.total)
      : Math.max(0, Math.round((subtotal + tax - discount) * 100) / 100);
  const payment = Number(data.payment || 0);
  // Resolve once up front so every page either draws the company mark or
  // deliberately skips it (non-LE tenants with no logo).
  const logoImage = resolvePdfLogoImageSync(data);

  // ---- Layout constants (Levi 2026-07-22 printout polish) ----------------
  // Logo top y=36; ESTIMATE/INVOICE title sits at same height top-right.
  // Meta: gray label : value — colon centered under the first letter (E/I).
  // Addresses drop further under the logo so there's more air at the top,
  // and sit tight above the green DESCRIPTION bar.
  const LOGO = { x: 254.25, y: 36, w: 103.5, h: 81 };
  const TITLE_SIZE = 16; // bold green title — nicer weight than body
  const TITLE_Y = 50; // same height band as logo top / company name
  const META_Y = 68; // doc # / date / due date under the title word
  const META_LEAD = 13.5;
  const META_LABEL_SIZE = 8.5;
  const META_VALUE_SIZE = 9.5;
  const META_COLON_GAP = 3; // space around the ":" between label and value
  const ADDR_COL_RIGHT = 306; // service address column (halfway) when no apt
  const ADDR_COL_SVC_WITH_APT = 220; // service slides left when APT is parallel
  const ADDR_COL_APT = 460; // APT column (parallel third field)
  const ADDR_GAP_BELOW = 28; // bigger gap under logo → addresses lower
  const TABLE_GAP_ABOVE = 8; // addresses stay close to description bar
  const LEAD = 13.5;
  const descTextX = 39.75;
  const descW = 396.5 - 39.75;

  // Service address from customFields (preferred) or explicit field.
  // Strip trailing ", Apt X" so apartment can print as its own parallel field.
  const svcField =
    (data.customFields || []).find((cf) => cf && /service\s*address/i.test(String(cf.label || "")) && cf.value) ||
    null;
  let serviceAddress = svcField
    ? String(svcField.value)
    : data.serviceAddress
      ? String(data.serviceAddress)
      : "";
  const apartmentRaw = String(data.apartment || "").trim().replace(/^#/, "");
  // Prefer explicit apartment; fall back to Apt suffix baked into service line.
  let apartment = apartmentRaw;
  if (!apartment && serviceAddress) {
    const m = serviceAddress.match(/,?\s*Apt\.?\s*#?\s*([A-Za-z0-9\-]+)\s*$/i);
    if (m) {
      apartment = m[1];
      serviceAddress = serviceAddress.replace(/,?\s*Apt\.?\s*#?\s*[A-Za-z0-9\-]+\s*$/i, "").trim();
    }
  } else if (apartment && serviceAddress) {
    const aptEsc = apartment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    serviceAddress = serviceAddress
      .replace(new RegExp(`,?\\s*Apt\\.?\\s*#?\\s*${aptEsc}\\s*$`, "i"), "")
      .trim();
  }

  // Precompute message blocks
  let paymentMsg = null;
  let closingMsg = null;
  if (data.messageLines !== null) {
    const tenant = tenantCompany();
    const zelle = tenantZelleInstructions();
    const defaultMsg = [
      'Online Payment: Click the "View/Pay Invoice" tab in the email and pay',
      "via the provided credit card payment link.",
      zelle ? `-${zelle}` : null,
      `-Check: Make checks payable to "${tenant.name}" and either: Mail`,
      `it or Email a clear picture of the check to ${tenant.email}.`,
      "",
      "Thank you for your business - we appreciate it very much.",
      "",
      "Sincerely,",
      company.name || tenant.name,
    ].filter((ln) => ln != null);
    const msg = [...(data.messageLines || defaultMsg)];
    if (data.payUrl) {
      msg.unshift("Pay securely online:", data.payUrl, "");
    }
    const thanksIdx = msg.findIndex((l) => /Thank you for your business/i.test(String(l || "")));
    if (thanksIdx >= 0) {
      paymentMsg = msg.slice(0, thanksIdx).filter((l, i, a) => !(l === "" && i === a.length - 1));
      closingMsg = msg.slice(thanksIdx);
    } else {
      paymentMsg = msg;
      closingMsg = [];
    }
  }

  const pages = [];
  let pg = Page();
  pages.push(pg);

  /** Company block + logo only (no title — title is page-1 top-right). */
  const drawCompanyLogo = (page, logoImage) => {
    page.text(M, 46.5, company.name || "", { size: 10.98, bold: true, color: GREEN });
    const details = [
      ...(company.addressLines || []),
      company.phone,
      company.email,
      company.license,
    ].filter(Boolean);
    details.forEach((ln, i) => page.text(M, 61.5 + i * 12.75, ln, { size: 7.32, color: BLACK }));
    // White-label: skip the center mark when no company logo resolved (never
    // force the LE mark onto a non-LE tenant invoice).
    if (logoImage && logoImage.bytes && logoImage.bytes.length) {
      page.image("ImLogo", LOGO.x, LOGO.y, LOGO.w, LOGO.h);
    }
    return 61.5 + details.length * 12.75;
  };

  /** Table header band + column labels. Returns bottom y of band. */
  const drawTableHeader = (page, tableTop) => {
    page.fillRect(M, tableTop, 540, 21, HEADERBG);
    const hb = tableTop + 14.25;
    page.text(39.75, hb, "DESCRIPTION", { size: 9.15, color: GREEN });
    page.text(448.4, hb, "RATE", { size: 9.15, color: GREEN, align: "right" });
    page.text(491.6, hb, "QTY", { size: 9.15, color: GREEN, align: "right" });
    page.text(572.6, hb, "AMOUNT", { size: 9.15, color: GREEN, align: "right" });
    return tableTop + 21;
  };

  // ---- PAGE 1 HEADER: company left · logo center · title+meta right ------
  const companyBottom = drawCompanyLogo(pg, logoImage);

  // Bold green title top-right
  const titleRight = PAGE_W - M;
  const titleW = textWidth(docType, TITLE_SIZE, true);
  const titleLeft = titleRight - titleW;
  pg.text(titleRight, TITLE_Y, docType, { size: TITLE_SIZE, bold: true, color: GREEN, align: "right" });

  // Meta under title: gray LABEL : value
  // Colon center sits under the first letter (E of ESTIMATE / I of INVOICE).
  // Labels right-align into the colon; values left-align after it.
  const rightRows = [["DATE", data.date], [`${docType}#`, data.docNumber]];
  if (!isEstimate && data.dueDate) rightRows.push(["DUE DATE", data.dueDate]);
  if (!isEstimate && data.terms) rightRows.push(["TERMS", data.terms]);
  const firstLetter = docType.charAt(0) || "I";
  const letterW = textWidth(firstLetter, TITLE_SIZE, true);
  const colonCenterX = titleLeft + letterW / 2;
  const colonStr = ":";
  const colonW = textWidth(colonStr, META_LABEL_SIZE, false);
  const colonLeft = colonCenterX - colonW / 2;
  const labelRightEdge = colonLeft - META_COLON_GAP;
  const valueX = colonLeft + colonW + META_COLON_GAP;
  let ry = META_Y;
  for (const [label, value] of rightRows) {
    pg.text(labelRightEdge, ry, label, { size: META_LABEL_SIZE, color: GRAY, align: "right" });
    pg.text(colonLeft, ry, colonStr, { size: META_LABEL_SIZE, color: GRAY });
    pg.text(valueX, ry, String(value ?? ""), { size: META_VALUE_SIZE, color: BLACK });
    ry += META_LEAD;
  }
  const rightBottom = ry;

  // ---- ADDRESSES: billing | service (| apt parallel) --------------------
  // Drop further under the logo so the top has more air; sit tight above the
  // green DESCRIPTION bar (Levi: addresses closer to the description box).
  let addrTop = Math.max(companyBottom, LOGO.y + LOGO.h, rightBottom) + ADDR_GAP_BELOW;

  const billLines = [data.billTo?.name, ...(data.billTo?.addressLines || [])].filter(Boolean);
  const svcLines = serviceAddress
    ? String(serviceAddress)
        .split(/\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const hasApt = !!apartment;
  const svcColX = hasApt ? ADDR_COL_SVC_WITH_APT : ADDR_COL_RIGHT;
  const svcMaxW = hasApt
    ? ADDR_COL_APT - svcColX - 8
    : PAGE_W - M - ADDR_COL_RIGHT;

  // BILLING ADDRESS (left)
  pg.text(M, addrTop, "BILLING ADDRESS", { size: 9.15, color: GRAY });
  let by = addrTop + 13.5;
  for (const ln of billLines) {
    pg.text(M, by, ln, { size: 9.15, color: BLACK });
    by += 14.25;
  }

  // SERVICE ADDRESS (middle/right — parallel)
  let sy = addrTop;
  if (svcLines.length) {
    pg.text(svcColX, addrTop, "SERVICE ADDRESS", { size: 9.15, color: GRAY });
    sy = addrTop + 13.5;
    for (const ln of svcLines) {
      const wrapped = wrap(ln, svcMaxW, 9.15);
      for (const wl of wrapped) {
        pg.text(svcColX, sy, wl, { size: 9.15, color: BLACK });
        sy += 14.25;
      }
    }
  }

  // APT (parallel third field when present)
  let ay = addrTop;
  if (hasApt) {
    pg.text(ADDR_COL_APT, addrTop, "APT", { size: 9.15, color: GRAY });
    ay = addrTop + 13.5;
    pg.text(ADDR_COL_APT, ay, apartment, { size: 9.15, color: BLACK });
    ay += 14.25;
  }

  // ---- DESCRIPTION TABLE (tight under addresses) ------------------------
  const tableTop = Math.max(by, sy, ay) + TABLE_GAP_ABOVE;
  let cursor = drawTableHeader(pg, tableTop);

  if (data.serviceDate) {
    cursor += 7.5;
    pg.text(descTextX, cursor + 10.75, String(data.serviceDate), { size: 10.07, color: BLACK });
    cursor += LEAD;
  }

  /** Start a new page for overflow rows/totals. Returns new cursor after header. */
  const newPageForRows = () => {
    pg = Page();
    pages.push(pg);
    drawCompanyLogo(pg, logoImage);
    // Continuation pages keep a compact top band (logo + company), then table
    return drawTableHeader(pg, 130);
  };

  for (const line of data.lines || []) {
    cursor += 7.5;
    const dlines = wrap(line.description, descW, 10.07);
    // If the whole row won't fit, jump first so description starts clean on next page
    const minRowH = Math.min(dlines.length, 1) * LEAD + 10;
    if (cursor + minRowH > FOOTER_LIMIT) {
      cursor = newPageForRows();
      cursor += 7.5;
    }

    // Paint numbers on first baseline of this row chunk
    let firstOfRow = true;
    let i = 0;
    while (i < dlines.length) {
      const firstBaseline = cursor + 10.75;
      // How many description lines fit on this page?
      let fit = 0;
      while (i + fit < dlines.length) {
        const nextY = firstBaseline + fit * LEAD;
        if (nextY > FOOTER_LIMIT) break;
        fit++;
      }
      if (fit === 0) {
        // Even one line won't fit — new page and retry
        cursor = newPageForRows();
        cursor += 7.5;
        continue;
      }
      for (let j = 0; j < fit; j++) {
        pg.text(descTextX, firstBaseline + j * LEAD, dlines[i + j], { size: 10.07, color: BLACK });
      }
      if (firstOfRow) {
        pg.text(448.4, firstBaseline, qbMoney(line.rate), { size: 10.07, color: BLACK, align: "right" });
        pg.text(491.6, firstBaseline, String(Number(line.qty)), { size: 10.07, color: BLACK, align: "right" });
        pg.text(572.6, firstBaseline, qbMoney(line.amount), { size: 10.07, color: BLACK, align: "right" });
        firstOfRow = false;
      }
      i += fit;
      cursor = firstBaseline + fit * LEAD - 10.75 + LEAD;
      // More description remains → continue on next page
      if (i < dlines.length) {
        cursor = newPageForRows();
        cursor += 7.5;
      }
    }
  }

  // ---- TOTALS — never clip; push to next page if needed ------------------
  const totalsNeed = 120;
  if (cursor + totalsNeed > FOOTER_LIMIT) {
    cursor = newPageForRows();
  }
  const totalsTop = cursor + 11.25;
  pg.dottedRule(M, M + 540, totalsTop);

  // Left payment block + right totals share the same horizontal band.
  // Track payment bottom so "Thank you / Sincerely" never stacks on top of
  // long white-label methods (Card/ACH/Zelle/Check) — that collision was
  // garbling the signature on View full details (Levi 2026-08-05).
  let paymentEndY = totalsTop + 22.5;
  if (paymentMsg) {
    let my = totalsTop + 22.5;
    for (const lineTxt of paymentMsg) {
      if (lineTxt === "") {
        my += 10.5;
        continue;
      }
      for (const wl of wrap(lineTxt, 240, 7.62)) {
        pg.text(M, my, wl, { size: 7.62, color: GRAY });
        my += 10.5;
      }
    }
    paymentEndY = my;
  }

  let ty = totalsTop + 22.5;
  const totalRows = [["SUBTOTAL", qbMoney(subtotal)]];
  if (discount > 0) totalRows.push(["DISCOUNT", "-" + qbMoney(discount)]);
  if (tax > 0) totalRows.push(["TAX", qbMoney(tax)]);
  if (payment) totalRows.push(["PAYMENT", "-" + qbMoney(payment)]);
  for (const [label, value] of totalRows) {
    pg.text(298.96, ty, label, { size: 10.07, color: GRAY });
    pg.text(572.6, ty, value, { size: 10.07, color: BLACK, align: "right" });
    ty += 21;
  }
  pg.dottedRule(295.5, M + 540, ty - 21 + 10.5);
  ty += 13.5;
  const bigLabel = data.totalLabel || (isEstimate ? "TOTAL" : "BALANCE DUE");
  const bigAmount = payment ? total - payment : total;
  pg.text(298.96, ty, bigLabel, { size: 10.07, color: GRAY });
  pg.text(572.6, ty, "$" + qbMoney(bigAmount), { size: 14.09, bold: true, color: BLACK, align: "right" });

  if (closingMsg && closingMsg.length) {
    // Below BOTH the left payment instructions and the right totals block.
    let my = Math.max(ty + 28, paymentEndY + 14);
    for (const lineTxt of closingMsg) {
      if (lineTxt === "") {
        my += 10.5;
        continue;
      }
      for (const wl of wrap(lineTxt, 240, 7.62)) {
        pg.text(M, my, wl, { size: 7.62, color: GRAY });
        my += 10.5;
      }
    }
  }

  // Estimate acceptance = its own page (whole chunk — not piled under totals).
  const showAcceptance = data.showAcceptance != null ? data.showAcceptance : isEstimate;
  if (showAcceptance) {
    pg = Page();
    pages.push(pg);
    drawCompanyLogo(pg, logoImage);
    // Clean signature block with room to sign — not cramped on page 1.
    const acceptTop = 200;
    pg.text(M, acceptTop, "Accepted By", { size: 11, color: GRAY });
    // Signature underline
    pg.dottedRule(M, M + 280, acceptTop + 36);
    pg.text(M, acceptTop + 90, "Accepted Date", { size: 11, color: GRAY });
    pg.dottedRule(M, M + 180, acceptTop + 126);
  }

  // ---- FOOTERS on every page --------------------------------------------
  const fLines =
    data.footerLines || [
      "Thank you for your business!",
      "",
      `If you have any questions concerning this ${docType.toLowerCase()} please contact us.`,
      `Phone: ${company.phone} Email: ${company.email}`,
    ];
  const pageCount = pages.length;
  const multiPage = pageCount > 1;
  pages.forEach((page, idx) => {
    page.center(fLines[0], 706, { size: 10, color: GRAY });
    let fy = 734;
    for (const l of fLines.slice(2)) {
      page.center(l, fy, { size: 10, color: GRAY });
      fy += 14;
    }
    // Powered by LE bottom-left. Page N of M only when multi-page, same line.
    const bottomY = fy + 4;
    page.text(M, bottomY, POWERED_BY_LE, {
      size: POWERED_BY_LE_PDF_SIZE,
      color: POWERED_BY_LE_PDF_COLOR,
    });
    if (multiPage) {
      page.text(PAGE_W - M, bottomY, `Page ${idx + 1} of ${pageCount}`, {
        size: 10,
        color: GRAY,
        align: "right",
      });
    }
  });

  // logoImage resolved at start — company mark, or null for non-LE without a logo.
  return { pages, logo: logoSrc(logoImage) };
}

return layout;
})();

const statementLayout = (() => {
const PAGE_W = 612;
const PAGE_H = 792;
const M = 36;
const GREEN = [6 / 255, 106 / 255, 52 / 255];
const GRAY = [141 / 255, 144 / 255, 150 / 255];
const BLACK = [0, 0, 0];
const HEADERBG = [205 / 255, 225 / 255, 214 / 255];
const RULE = [186 / 255, 190 / 255, 197 / 255];

const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELVB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

function textWidth(str, size, bold) {
  const t = bold ? HELVB : HELV;
  let w = 0;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 32 || c > 126) c = 63;
    w += t[c - 32];
  }
  return (w / 1000) * size;
}

/** Fit text to width without ellipsis (Levi 2026-08-05 — no three dots on statements). */
function clip(str, maxW, size, bold = false) {
  let s = String(str || "");
  if (textWidth(s, size, bold) <= maxW) return s;
  while (s.length > 1 && textWidth(s, size, bold) > maxW) s = s.slice(0, -1);
  return s;
}

/** Word-wrap into up to maxLines lines; no "..." (Levi statement description). */
function wrapLines(str, maxW, size, maxLines = 2, bold = false) {
  const words = String(str || "").split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? `${cur} ${w}` : w;
    if (textWidth(trial, size, bold) <= maxW) {
      cur = trial;
    } else {
      if (cur) lines.push(cur);
      else lines.push(clip(w, maxW, size, bold));
      cur = textWidth(w, size, bold) <= maxW ? w : clip(w, maxW, size, bold);
      if (lines.length >= maxLines) {
        cur = "";
        break;
      }
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines.length ? lines : [""];
}


const Page = () => htmlPage(textWidth, (s) => s.replace(/[^\x20-\x7e]/g, "?"));
function layout(model, overrides = {}) {
  const company = overrides.company || qbCompany();
  const logoImage = resolvePdfLogoImageSync(overrides);
  const docType = "STATEMENT";
  const asOf = model?.asOf || "";
  const rows = model?.rows || [];
  const payByInv = new Map((model?.payRows || []).map((p) => [String(p.inv), p]));

  const LOGO = { x: 254.25, y: 36, w: 103.5, h: 81 };
  const TITLE_SIZE = 16;
  const TITLE_Y = 50;
  const META_Y = 68;
  const META_LEAD = 13.5;
  const META_LABEL_SIZE = 8.5;
  const META_VALUE_SIZE = 9.5;
  const META_COLON_GAP = 3;
  const ADDR_GAP_BELOW = 28;
  const FOOTER_ZONE = 100;

  const pages = [];
  let pg = Page();
  pages.push(pg);

  const drawCompanyLogo = (page, logo) => {
    page.text(M, 46.5, company.name || "", { size: 10.98, bold: true, color: GREEN });
    const details = [
      ...(company.addressLines || []),
      company.phone,
      company.email,
      company.license,
    ].filter(Boolean);
    details.forEach((ln, i) => page.text(M, 61.5 + i * 12.75, ln, { size: 7.32, color: BLACK }));
    if (logo && logo.bytes && logo.bytes.length) {
      page.image("ImLogo", LOGO.x, LOGO.y, LOGO.w, LOGO.h);
    }
    return 61.5 + details.length * 12.75;
  };

  const drawHeader = (page) => {
    const companyBottom = drawCompanyLogo(page, logoImage);
    const titleRight = PAGE_W - M;
    const titleW = textWidth(docType, TITLE_SIZE, true);
    const titleLeft = titleRight - titleW;
    page.text(titleRight, TITLE_Y, docType, { size: TITLE_SIZE, bold: true, color: GREEN, align: "right" });

    const rightRows = [
      ["DATE", asOf],
      ["TYPE", model?.typeLabel || "Open items"],
    ];
    if (model?.dateFrom || model?.dateTo) {
      // Plain ASCII only — the base-font esc() turns fancy dashes into "?".
      rightRows.push(["RANGE", `${model.dateFrom || "start"} - ${model.dateTo || "today"}`]);
    }
    const firstLetter = docType.charAt(0);
    const letterW = textWidth(firstLetter, TITLE_SIZE, true);
    const colonCenterX = titleLeft + letterW / 2;
    const colonStr = ":";
    const colonW = textWidth(colonStr, META_LABEL_SIZE, false);
    const colonLeft = colonCenterX - colonW / 2;
    const labelRightEdge = colonLeft - META_COLON_GAP;
    const valueX = colonLeft + colonW + META_COLON_GAP;
    let ry = META_Y;
    for (const [label, value] of rightRows) {
      page.text(labelRightEdge, ry, label, { size: META_LABEL_SIZE, color: GRAY, align: "right" });
      page.text(colonLeft, ry, colonStr, { size: META_LABEL_SIZE, color: GRAY });
      page.text(valueX, ry, String(value ?? ""), { size: META_VALUE_SIZE, color: BLACK });
      ry += META_LEAD;
    }
    return Math.max(companyBottom, LOGO.y + LOGO.h, ry) + ADDR_GAP_BELOW;
  };

  let y = drawHeader(pg);

  // Left: customer (Bill To). Separate field: service address when this
  // statement is for a specific job / one site (Levi 2026-09-16).
  const ADDR_COL_RIGHT = 306;
  const billMaxW = ADDR_COL_RIGHT - M - 10;
  const svcMaxW = PAGE_W - M - ADDR_COL_RIGHT;
  const addrTop = y;
  const splitAddr = (raw, maxW) => {
    const out = [];
    for (const ln of String(raw || "").split(/\n/)) {
      const t = ln.trim();
      if (!t) continue;
      out.push(...wrapLines(t, maxW, 9, 5).filter(Boolean));
    }
    return out;
  };
  const billLines = splitAddr(model?.billingAddress, billMaxW);
  const svcLines = splitAddr(model?.serviceAddress, svcMaxW);

  pg.text(M, addrTop, "BILL TO", { size: 9.15, color: GRAY });
  let by = addrTop + 14;
  pg.text(M, by, model?.customerName || "Customer", { size: 10, bold: true, color: BLACK });
  by += 13;
  for (const ln of billLines) {
    pg.text(M, by, ln, { size: 9, color: BLACK });
    by += 12;
  }

  let sy = addrTop;
  if (svcLines.length) {
    pg.text(ADDR_COL_RIGHT, addrTop, "SERVICE ADDRESS", { size: 9.15, color: GRAY });
    sy = addrTop + 14;
    for (const ln of svcLines) {
      pg.text(ADDR_COL_RIGHT, sy, ln, { size: 9, color: BLACK });
      sy += 12;
    }
  }
  y = Math.max(by, sy);
  if (model?.firstPaymentDate && model?.type === "activity") {
    y += 4;
    pg.text(M, y, `First payment on file: ${model.firstPaymentDate}`, { size: 8.5, color: GRAY });
    y += 12;
  }
  if (model?.type === "balance_forward" && model.priorBalance) {
    y += 4;
    pg.text(M, y, `Prior balance: $${qbMoney(model.priorBalance)}`, { size: 9, bold: true, color: BLACK });
    y += 14;
  }
  y += 10;

  // Table columns — right-aligned money columns end flush with the band's
  // right edge (M+540-6), matching the invoice family. Description gets the
  // space left of where a worst-case $999,999.99 charge starts.
  const COL_DATE = M + 4;
  const COL_INV = M + 64;
  const COL_DESC = M + 124;
  const COL_CHARGE_R = M + 360;
  const COL_PAID_R = M + 444;
  const COL_BAL_R = M + 534;
  const DESC_MAX_W = COL_CHARGE_R - 56 - COL_DESC - 6;

  // Table header band
  const drawTableHead = (page, top) => {
    page.fillRect(M, top, 540, 20, HEADERBG);
    const hb = top + 13.5;
    page.text(COL_DATE, hb, "DATE", { size: 8.5, color: GREEN });
    page.text(COL_INV, hb, "INVOICE", { size: 8.5, color: GREEN });
    page.text(COL_DESC, hb, "DESCRIPTION", { size: 8.5, color: GREEN });
    page.text(COL_CHARGE_R, hb, "CHARGES", { size: 8.5, color: GREEN, align: "right" });
    page.text(COL_PAID_R, hb, "PAYMENTS", { size: 8.5, color: GREEN, align: "right" });
    page.text(COL_BAL_R, hb, "BALANCE", { size: 8.5, color: GREEN, align: "right" });
    // First row baseline clears the band (band is 20 tall; 8.5pt text ascends
    // ~6pt above its baseline — returning top+22 drew row 1 INTO the band).
    return top + 34;
  };
  y = drawTableHead(pg, y);

  const rowH = 16;
  // withTableHead=false for totals / notes overflow — a continuation page
  // that carries no rows must not start with an empty table-header band.
  const ensureSpace = (need, withTableHead = true) => {
    if (y + need < PAGE_H - FOOTER_ZONE) return;
    pg = Page();
    pages.push(pg);
    y = drawHeader(pg);
    if (withTableHead) y = drawTableHead(pg, y + 8);
    else y += 10;
  };

  for (const r of rows) {
    const isPayment = r.kind === "payment";
    // ASCII " - " only — middle-dot · becomes "?" in PDF esc() (Levi: no junk marks).
    const descRaw =
      isPayment || !r.progressLabel || (r.description || "").includes(r.progressLabel)
        ? r.description
        : `${r.progressLabel} - ${r.description}`;
    const descLines = wrapLines(descRaw, DESC_MAX_W, 8.5, isPayment ? 1 : 2);
    const addrLine =
      !isPayment && r.address && !/^no service address$/i.test(String(r.address))
        ? stripCountrySuffix(String(r.address))
        : "";
    if (addrLine && !descLines.some((ln) => ln.toLowerCase().includes(addrLine.slice(0, 24).toLowerCase()))) {
      descLines.push(addrLine);
    }
    const thisRowH = rowH + (descLines.length > 1 ? 11 * (descLines.length - 1) : 0);
    ensureSpace(thisRowH + 8);
    pg.text(COL_DATE, y, r.date || "-", { size: 8.5, color: BLACK });
    pg.text(COL_INV, y, r.invoiceNo || "", { size: 8.5, color: BLACK });
    descLines.forEach((ln, i) => {
      const isAddr = !!(addrLine && ln === addrLine);
      pg.text(COL_DESC, y + i * 11, ln, {
        size: isAddr ? 8 : 8.5,
        color: isPayment || isAddr ? GRAY : BLACK,
      });
    });
    if (isPayment) {
      pg.text(COL_CHARGE_R, y, "-", { size: 8.5, color: GRAY, align: "right" });
      pg.text(COL_PAID_R, y, r.paid ? "$" + qbMoney(r.paid) : "-", { size: 8.5, color: BLACK, align: "right" });
    } else {
      pg.text(COL_CHARGE_R, y, "$" + qbMoney(r.charge), { size: 8.5, color: BLACK, align: "right" });
      // Invoice rows on ledger types show charge only; payments are separate lines.
      // Open-items (no kind) still show amount paid on the invoice row.
      const showPaidOnInv = !r.kind && r.paid;
      pg.text(COL_PAID_R, y, showPaidOnInv ? "$" + qbMoney(r.paid) : "-", { size: 8.5, color: BLACK, align: "right" });
    }
    const bal = r.runningBalance != null ? r.runningBalance : r.balance;
    pg.text(COL_BAL_R, y, "$" + qbMoney(bal), { size: 8.5, color: BLACK, align: "right" });

    // Pay link annotation on the invoice # cell when open + url present (charge rows only)
    const pay = payByInv.get(String(r.invoiceNo));
    if (pay?.url && r.isOpen && !isPayment) {
      pg.link(COL_INV, y - 10, 56, 14, pay.url);
    }
    y += thisRowH;
  }

  // Open-items: if payments exist but weren't expanded into ledger rows, add a compact history.
  if (model?.type === "open_items" && (model?.paymentLines || []).length) {
    ensureSpace(rowH + 12, false);
    y += 4;
    pg.text(M, y, "Payment history (on open invoices)", { size: 8.5, bold: true, color: GRAY });
    y += 14;
    for (const p of model.paymentLines) {
      ensureSpace(rowH + 4, false);
      // ASCII only — middle-dot · becomes "?" in PDF esc()
      const refBit = p.ref && !/^\d+$/.test(String(p.ref)) ? ` - ${p.ref}` : "";
      const desc = `Payment - ${p.method || "Payment"}${refBit}`;
      pg.text(COL_DATE, y, p.date || "-", { size: 8.5, color: BLACK });
      pg.text(COL_INV, y, p.invoiceNo || "", { size: 8.5, color: BLACK });
      pg.text(COL_DESC, y, clip(desc, DESC_MAX_W, 8.5), { size: 8.5, color: GRAY });
      pg.text(COL_CHARGE_R, y, "-", { size: 8.5, color: GRAY, align: "right" });
      pg.text(COL_PAID_R, y, "$" + qbMoney(p.amount), { size: 8.5, color: BLACK, align: "right" });
      pg.text(COL_BAL_R, y, "-", { size: 8.5, color: GRAY, align: "right" });
      y += rowH;
    }
  }

  // Empty state
  if (!rows.length) {
    ensureSpace(24);
    pg.text(M + 4, y, "No invoices selected for this statement.", { size: 9, color: GRAY });
    y += 20;
  }

  y += 6;
  pg.rule(M, M + 540, y);
  y += 18;

  // Pay-online hint rides directly under the rows (same page as the links),
  // before the totals — never alone on a fresh page.
  if (model?.payRows?.length && rows.length) {
    ensureSpace(20, false);
    pg.text(M, y, "Pay online - tap an invoice number above (open items).", { size: 8, color: GRAY });
    y += 16;
  }

  // Totals block — overflow starts a clean page WITHOUT an empty table band.
  ensureSpace(80, false);
  const lblX = M + 320;
  const valX = COL_BAL_R;
  if (model?.type === "balance_forward" && model.priorBalance) {
    pg.text(lblX, y, "Prior balance", { size: 9, color: GRAY });
    pg.text(valX, y, "$" + qbMoney(model.priorBalance), { size: 9, color: BLACK, align: "right" });
    y += 14;
  }
  pg.text(lblX, y, "Total charges", { size: 9, color: GRAY });
  pg.text(valX, y, "$" + qbMoney(model?.totalCharge || 0), { size: 9, color: BLACK, align: "right" });
  y += 14;
  pg.text(lblX, y, "Total payments", { size: 9, color: GRAY });
  pg.text(valX, y, "$" + qbMoney(model?.totalPaid || 0), { size: 9, color: BLACK, align: "right" });
  y += 18;
  pg.text(lblX, y, "BALANCE DUE", { size: 11, bold: true, color: BLACK });
  pg.text(valX, y, "$" + qbMoney(model?.totalDue || 0), { size: 12, bold: true, color: BLACK, align: "right" });
  y += 24;

  // Footers (same family as invoice/estimate)
  const tenant = tenantCompany();
  const pageCount = pages.length;
  const multiPage = pageCount > 1;
  pages.forEach((page, idx) => {
    page.center("Thank you for your business!", 706, { size: 10, color: GRAY });
    page.center(
      `If you have any questions concerning this statement please contact us.`,
      734,
      { size: 10, color: GRAY }
    );
    page.center(`Phone: ${company.phone || tenant.phone} Email: ${company.email || tenant.email}`, 748, {
      size: 10,
      color: GRAY,
    });
    const bottomY = 764;
    page.text(M, bottomY, POWERED_BY_LE, {
      size: POWERED_BY_LE_PDF_SIZE,
      color: POWERED_BY_LE_PDF_COLOR,
    });
    if (multiPage) {
      page.text(PAGE_W - M, bottomY, `Page ${idx + 1} of ${pageCount}`, {
        size: 10,
        color: GRAY,
        align: "right",
      });
    }
  });

  return { pages, logo: logoSrc(logoImage) };
}


return layout;
})();

function CompanyBand({ title }) {
  const c = qbCompany();
  return <div style={{ position: "relative", minHeight: "110pt", color: "#066a34" }}>
    <div style={{ fontSize: "10.98pt", fontWeight: 700 }}>{c.name}</div>
    <div style={{ fontSize: "7.32pt", lineHeight: "12.75pt", color: "black", marginTop: "6pt" }}>{[...(c.addressLines || []), c.phone, c.email, c.license].filter(Boolean).map((s, i) => <div key={i}>{s}</div>)}</div>
    <img src={logoSrc(resolvePdfLogoImageSync())} alt="" style={{ position: "absolute", left: "218.25pt", top: 0, width: "103.5pt", height: "81pt" }} />
    <div style={{ position: "absolute", right: 0, top: 0, maxWidth: "180pt", textAlign: "right", fontSize: "16pt", fontWeight: 700 }}>{title}</div>
  </div>;
}
function FooterMark() {
  return <div style={{ position: "absolute", left: "36pt", bottom: "28pt", fontSize: "8.5pt", color: "#4b5563" }}>{poweredByMark()}</div>;
}
function letterBodyNodes(text) {
  const blocks = String(text || "").split(/\n{2,}/);
  return blocks.map((block, i) => {
    const parts = block.split(/(\*\*[^*]+\*\*)/g);
    return (
      <p key={i} className="mb-3 leading-relaxed whitespace-pre-wrap">
        {parts.map((p, j) => {
          const m = p.match(/^\*\*([^*]+)\*\*$/);
          if (m) return <strong key={j}>{m[1]}</strong>;
          return <span key={j}>{p}</span>;
        })}
      </p>
    );
  });
}

function LetterPaper({ draft }) {
  const c = tenantCompany();
  return (
    <>
      <CompanyBand title={(draft?.typeLabel || "LETTER").toUpperCase()} meta={[]} />
      <div className="text-[13px] text-slate-800">
        {draft?.customerName ? <p className="mb-1">{draft.customerName}</p> : null}
        {draft?.siteAddress ? <p className="mb-3 whitespace-pre-wrap">{draft.siteAddress}</p> : null}
        {draft?.reLine ? <p className="mb-4 font-bold">Re: {draft.reLine}</p> : null}
        {letterBodyNodes(draft?.bodyText)}
        <p className="mt-6">Sincerely,</p>
        <p className="font-bold">{c.name}</p>
      </div>
      <FooterMark />
    </>
  );
}

function ApplicationPaper({ data }) {
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  return (
    <>
      <CompanyBand title={String(data?.title || "APPLICATION").toUpperCase()} meta={[]} />
      <dl className="text-[12px] space-y-2">
        {rows.map((r) => (
          <div key={r.key || r.label} className="grid grid-cols-[11rem_1fr] gap-2 border-b border-slate-100 pb-1">
            <dt className="text-slate-500">{r.label}</dt>
            <dd className="text-slate-900 whitespace-pre-wrap">{r.value}</dd>
          </div>
        ))}
      </dl>
      <FooterMark />
    </>
  );
}

export default function DocPaperPreview({ paper }) {
  const kind = String(paper?.kind || "invoice").toLowerCase();
  const data = paper?.data || {};
  const isText = kind === "letter" || kind === "application";
  const layout = isText ? null : kind === "statement" ? statementLayout(data) : invoiceLayout({ ...data, company: data.company || qbCompany(), docType: data.docType || (kind === "estimate" ? "ESTIMATE" : "INVOICE") });
  return <div data-testid="doc-paper-preview" data-paper-kind={kind} style={{ width: "8.5in", margin: "0 auto", fontFamily: "Helvetica, Arial, sans-serif" }}>
    <style>{`@media print { .doc-paper-page { margin: 0 !important; box-shadow: none !important; break-after: page; } .doc-paper-page:last-child { break-after: auto; } }`}</style>
    {isText ? <PaperPage><div style={{ position: "relative", padding: "36pt", minHeight: "11in", boxSizing: "border-box" }}>{kind === "letter" ? <LetterPaper draft={data} /> : <ApplicationPaper data={data} />}</div></PaperPage> : layout.pages.map((page, i) => <PaperPage key={i} page={page} logo={layout.logo} />)}
  </div>;
}
