/**
 * Tovus ERP branding for printed documents (print copies, HTML print windows, React print pages).
 * Compact, like a Gmail / Google Docs print, so most of the sheet goes to the document:
 *  - header on EVERY page: small Tovus logo left, document title + number right, thin navy rule
 *  - footer on every page: one line (TOVUS ERP · system-generated · printed date · company), www.tovus.net
 *  - "Page X of Y" in the bottom page margin (no browser date/title/URL)
 *  - long documents flow to the next page cleanly: table headings repeat, rows and headings are
 *    never split from their content
 *
 * Usage inside a print template:
 *   <style>${tovusPrintCss()} ...</style>
 *   <body class="tovus-doc">
 *     ${tovusPrintHeaderHtml({ title: 'New-Hiring Approval', docRef: 'NHA-0012' })}
 *     ...document body...
 *     ${tovusPrintFooterHtml({ company, docRef: 'NHA-0012' })}
 *   </body>
 */
import { ensureLightForPrint } from '../theme/printLight';

export const TOVUS_NAVY = '#10546c';
export const TOVUS_ORANGE = '#da6c20';
export const TOVUS_WEBSITE = 'www.tovus.net';
export const TOVUS_OWNER_TAGLINE = 'A Product of Sardar Group of Companies';

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const tovusLogoUrl = () => {
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  return `${origin}${process.env.PUBLIC_URL || ''}/images/tovus-erp-logo.png`;
};

/*
 * The logo is embedded in printed documents as a data URL (fetched once and cached), so it is
 * already inside the page when the print snapshot is taken — no network load, no path, cache or
 * decode-timing issues in popups, iframes or cloned print copies.
 */
let tovusLogoDataUrl = null;
let tovusLogoLoading = null;
export const preloadTovusLogo = () => {
  if (tovusLogoDataUrl) return Promise.resolve(tovusLogoDataUrl);
  if (tovusLogoLoading) return tovusLogoLoading;
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return Promise.resolve(null);
  tovusLogoLoading = fetch(tovusLogoUrl())
    .then((res) => (res.ok ? res.blob() : Promise.reject(new Error(`logo HTTP ${res.status}`))))
    .then((blob) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    }))
    .then((dataUrl) => {
      tovusLogoDataUrl = dataUrl;
      return dataUrl;
    })
    .catch(() => {
      tovusLogoLoading = null;
      return null;
    });
  return tovusLogoLoading;
};
// warm the cache as soon as any print helper is loaded
if (typeof window !== 'undefined') preloadTovusLogo();

/** The cached logo data URL (null until preloadTovusLogo has finished) — used by the PDF branding. */
export const getTovusLogoDataUrl = () => tovusLogoDataUrl;

/** Wait until images are loaded AND decoded (painted), so the print snapshot never shows blanks. */
export const waitForImagesReady = (container, timeoutMs = 4000) =>
  Promise.all(
    Array.from(container.querySelectorAll('img')).map((img) => {
      const loaded = img.complete && img.naturalWidth > 0
        ? Promise.resolve()
        : new Promise((res) => { img.addEventListener('load', res, { once: true }); img.addEventListener('error', res, { once: true }); setTimeout(res, timeoutMs); });
      return loaded.then(() => (img.decode ? img.decode().catch(() => {}) : null));
    })
  );

const printedAtLabel = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  let h = d.getHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(h)}:${p(d.getMinutes())} ${ampm}`;
};

/*
 * Page layout (compact, like a Gmail / Google Docs print): a slim header on EVERY page (logo left,
 * document title + number right, thin brand rule), a one-line footer on every page, and the page
 * number ("Page 2 of 3") in the bottom page margin. Most of the sheet goes to the document.
 */
export const TV_SIDE_MM = 12;
/** blank space above the header on every page */
export const TV_TOP_MM = 7;
/** room kept for the pinned footer on every page */
export const TV_FOOTER_MM = 12;
/** bottom page margin that holds the page number */
export const TV_PAGE_NO_MM = 6;

/**
 * CSS for the branded page. `pageSize` e.g. 'A4' or 'A4 landscape'.
 * `footerSpaceMm` is accepted for older callers; the compact footer always uses TV_FOOTER_MM.
 */
// eslint-disable-next-line no-unused-vars
export const tovusPrintCss = ({ pageSize = 'A4', footerSpaceMm } = {}) => `
  @page {
    size: ${pageSize};
    margin: 0 0 ${TV_PAGE_NO_MM}mm 0;
    @bottom-right {
      content: "Page " counter(page) " of " counter(pages);
      font: 8px Arial, Helvetica, sans-serif;
      color: #6b7280;
      padding-right: ${TV_SIDE_MM}mm;
      vertical-align: top;
    }
  }
  html, body { background: #fff; }
  body.tovus-doc {
    margin: 0;
    padding: 0 ${TV_SIDE_MM}mm;
    font-family: Arial, Helvetica, sans-serif;
    color: #000;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  /* Page frame: thead (top space + header) and tfoot (footer space) repeat on EVERY printed page,
     so each sheet carries the header and content never runs under the footer. */
  table.tv-page { width: 100%; border-collapse: collapse; margin: 0; }
  table.tv-page > thead { display: table-header-group; }
  table.tv-page > tfoot { display: table-footer-group; }
  table.tv-page > thead > tr > td,
  table.tv-page > tbody > tr > td,
  table.tv-page > tfoot > tr > td { border: 0 !important; padding: 0 !important; background: none !important; vertical-align: top; }
  .tv-sp-top { height: ${TV_TOP_MM}mm; }
  .tv-sp-bot { height: ${TV_FOOTER_MM}mm; }

  /* Header */
  .tv-headbar { margin-bottom: 4mm; }
  .tv-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; padding-bottom: 5px; }
  .tv-head img { height: 26px; width: auto; display: block; }
  .tv-head .tv-hr { text-align: right; min-width: 0; }
  .tv-head .tv-t { color: ${TOVUS_NAVY}; font-weight: 700; font-size: 14px; line-height: 1.2; letter-spacing: 0.2px; }
  .tv-head .tv-ref { color: #555; font-size: 10.5px; line-height: 1.35; margin-top: 1px; }
  .tv-hrule { display: flex; height: 1.5px; }
  .tv-hrule .tv-navy { flex: 1 1 auto; background: ${TOVUS_NAVY}; }
  .tv-hrule .tv-orange { flex: 0 0 18%; background: ${TOVUS_ORANGE}; }

  /* Clean page flow when a document runs over several pages */
  body.tovus-doc .tv-fit thead, body.tovus-doc .tv-fit .MuiTableHead-root { display: table-header-group; }
  body.tovus-doc .tv-fit tr, body.tovus-doc .tv-fit img { break-inside: avoid; page-break-inside: avoid; }
  body.tovus-doc .tv-fit h1, body.tovus-doc .tv-fit h2, body.tovus-doc .tv-fit h3,
  body.tovus-doc .tv-fit h4, body.tovus-doc .tv-fit h5, body.tovus-doc .tv-fit h6,
  body.tovus-doc .tv-fit .MuiTypography-h4, body.tovus-doc .tv-fit .MuiTypography-h5,
  body.tovus-doc .tv-fit .MuiTypography-h6, body.tovus-doc .tv-fit .MuiTypography-subtitle1,
  body.tovus-doc .tv-fit .MuiTypography-subtitle2 { break-after: avoid; page-break-after: avoid; }
  body.tovus-doc .tv-fit p { orphans: 3; widows: 3; }
  body.tovus-doc .tv-fit .tv-keep, body.tovus-doc .tv-fit .auth-card { break-inside: avoid; page-break-inside: avoid; }

  /* compact mode, switched on by tovusFit() before it starts shrinking text */
  .tv-fit.tv-dense th, .tv-fit.tv-dense td { padding: 3px 5px !important; line-height: 1.25 !important; }
  .tv-fit.tv-dense h2 { margin: 8px 0 4px !important; }
  .tv-fit.tv-dense .auth-card { min-height: 0 !important; padding: 6px 8px !important; }

  /* Print in solid black: grey labels / secondary text / faint table lines print too light to read.
     The Tovus header (brand colours) and the UNSIGNED watermark keep their own colours. */
  .tv-fit, .tv-fit *:not(.tv-headbar):not(.tv-headbar *):not(.tv-watermark):not(.tv-watermark *) {
    color: #000 !important;
    opacity: 1 !important;
    text-shadow: none !important;
  }
  .tv-fit td, .tv-fit th, .tv-fit .MuiTableCell-root { border-color: #444 !important; }
  .tv-fit .MuiDivider-root, .tv-fit hr { border-color: #444 !important; }
  /* coloured status chips: black text on a plain outlined chip, not black on dark green/red */
  .tv-fit .MuiChip-root { background: none !important; border: 1px solid #000 !important; }
  .tv-fit .MuiChip-root .MuiChip-icon { color: #000 !important; }
  /* Same text sizes on every print (bills, reports, letters, documents) */
  .tv-fit { font-size: 12px; }
  .tv-fit h1, .tv-fit h2, .tv-fit h3 { font-size: 16px !important; line-height: 1.3 !important; }
  .tv-fit h4, .tv-fit h5, .tv-fit h6 { font-size: 13.5px !important; line-height: 1.35 !important; }
  .tv-fit p, .tv-fit li { font-size: 12px !important; }
  .tv-fit td, .tv-fit th { font-size: 11.5px !important; }

  /* Footer: one line on every page */
  .tv-footer {
    position: fixed; left: 0; right: 0; bottom: 0;
    padding: 0 ${TV_SIDE_MM}mm 2mm; background: #fff;
    font-family: Arial, Helvetica, sans-serif;
  }
  .tv-footer .tv-frule { height: 1px; background: #d0d5dd; margin-bottom: 4px; }
  .tv-footer .tv-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  .tv-footer .tv-line { font-size: 8.5px; color: #6b7280; line-height: 1.45; }
  .tv-footer .tv-brand { font-weight: 800; letter-spacing: 0.4px; }
  .tv-footer .tv-brand .tv-navy { color: ${TOVUS_NAVY}; }
  .tv-footer .tv-brand .tv-orange { color: ${TOVUS_ORANGE}; }
  .tv-footer .tv-web { font-size: 8.5px; font-weight: 700; color: ${TOVUS_NAVY}; line-height: 1.45; white-space: nowrap; }
`;

/**
 * One-page auto-fit (shared by HTML prints and React print pages — keep it plain ES5, no outside
 * references: it is also embedded as text into print HTML via tovusFitScript).
 * Measures `el` at the printable width; if it is taller than the space left for it on the page
 * (page height − topMm − bottomMm − reservePx) or wider than the page, it first switches on compact
 * spacing (.tv-dense), then finds the LARGEST CSS zoom that still fits. Short documents stay at 100%.
 * It never shrinks below `minScale` (stays readable): a document too long even at that size keeps its
 * normal size and flows to the next pages instead, header and footer repeated, nothing cut off.
 * Returns the applied scale.
 */
export function fitTovusContent(el, o) {
  if (!el) return 1;
  var MM = 96 / 25.4;
  var pageW = o && o.pageWidthMm ? o.pageWidthMm : 210;
  var pageH = o && o.pageHeightMm ? o.pageHeightMm : 297;
  var side = o && o.sideMm != null ? o.sideMm : 12;
  var top = o && o.topMm != null ? o.topMm : 10;
  var bottom = o && o.bottomMm != null ? o.bottomMm : 38;
  // text shrinks at most to 90% so it reads the same on every document; longer ones flow to page 2
  var minScale = o && o.minScale ? o.minScale : 0.9;
  var reservePx = o && o.reservePx ? o.reservePx : 0;
  // 6mm safety margin: print fonts can lay out a little taller than the on-screen measurement
  var available = (pageH - top - bottom - 6) * MM - reservePx;
  var width = (pageW - 2 * side) * MM;
  var measure = function (z) {
    el.style.zoom = String(z);
    el.style.width = (width / z) + 'px';
    var r = el.getBoundingClientRect();
    var overflowX = el.clientWidth ? el.scrollWidth / el.clientWidth : 1;
    return { h: r.height, w: r.width * overflowX };
  };
  var fits = function (m) { return m.h <= available && m.w <= width + 1; };
  el.style.zoom = '';
  el.classList.remove('tv-dense');
  var scale = 1;
  if (!fits(measure(1))) {
    el.classList.add('tv-dense');
    if (!fits(measure(1))) {
      if (!fits(measure(minScale))) {
        // too long for one page even at the smallest readable size: keep it at normal size and let it
        // flow over the next pages (header, table headings and footer repeat), like a Gmail print
        el.classList.remove('tv-dense');
      } else {
        var lo = minScale;
        var hi = 1;
        for (var i = 0; i < 9; i += 1) {
          var mid = (lo + hi) / 2;
          if (fits(measure(mid))) lo = mid; else hi = mid;
        }
        scale = Math.floor(lo * 100) / 100;
      }
    }
  }
  el.style.width = '';
  el.style.zoom = scale < 1 ? String(scale) : '';
  return scale;
}

/**
 * Solid-black, readable print ink (plain ES5: also embedded as text into print HTML).
 * Text colour is forced black by the print CSS; this pass fixes what CSS can't:
 *  - text smaller than minPx (default 10.5px) is raised to minPx, so no print has tiny text
 *  - dark backgrounds (navy table headings, "grand total" bars) become light grey, so the black
 *    text on them stays readable
 * The Tovus header, footer and watermark keep their own look.
 */
export function tovusInk(root, o) {
  if (!root || !root.querySelectorAll) return;
  var minPx = o && o.minPx ? o.minPx : 10.5;
  var skip = '.tv-headbar, .tv-headbar *, .tv-footer, .tv-footer *, .tv-watermark, .tv-watermark *';
  var luminance = function (c) {
    var m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return 1;
    var p = m[1].split(',');
    if (p.length > 3 && parseFloat(p[3]) < 0.35) return 1; // (nearly) transparent
    return (0.299 * parseFloat(p[0]) + 0.587 * parseFloat(p[1]) + 0.114 * parseFloat(p[2])) / 255;
  };
  var els = root.querySelectorAll('*');
  for (var i = 0; i < els.length; i += 1) {
    var el = els[i];
    var tag = el.tagName;
    if (tag === 'IMG' || tag === 'SVG' || tag === 'svg' || tag === 'CANVAS' || tag === 'STYLE' || tag === 'SCRIPT') continue;
    if (el.matches && el.matches(skip)) continue;
    var cs = window.getComputedStyle(el);
    if (luminance(cs.backgroundColor) < 0.55) {
      el.style.setProperty('background-color', '#e5e7eb', 'important');
      el.style.setProperty('background-image', 'none', 'important');
    }
    var hasText = false;
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 && /\S/.test(c.nodeValue)) { hasText = true; break; }
    }
    if (hasText && parseFloat(cs.fontSize) < minPx) el.style.setProperty('font-size', minPx + 'px', 'important');
  }
}

/** Undo fitTovusContent (after printing, so the on-screen view is back to normal). */
export function resetTovusFit(el) {
  if (!el) return;
  el.style.zoom = '';
  el.style.width = '';
  el.classList.remove('tv-dense');
}

/** Space the frame takes from every page, for fitTovusContent: { topMm, bottomMm } (header measured separately) */
const frameSpace = () => ({ topMm: TV_TOP_MM, bottomMm: TV_FOOTER_MM + TV_PAGE_NO_MM });

/**
 * For HTML-string prints: wrap header + body in <div class="tv-fit">…</div> and put this script at
 * the end of <body>. It builds the page frame (top space + header repeated on every page, footer
 * space on every page) — the header (.tv-headbar) is moved out of .tv-fit into the repeating part —
 * and runs the fit; openPrintHtml calls window.tovusFit() again after images have loaded.
 */
export const tovusFitScript = (opts = {}) => `
<script>
(function () {
  var fitTovusContent = ${fitTovusContent.toString()};
  var tovusInk = ${tovusInk.toString()};
  var opts = ${JSON.stringify({ ...frameSpace(), sideMm: TV_SIDE_MM, ...opts })};
  window.tovusFit = function () {
    var el = document.querySelector('.tv-fit');
    if (!el) return 1;
    var frame = el.closest('table.tv-page');
    if (!frame) {
      frame = document.createElement('table');
      frame.className = 'tv-page';
      frame.innerHTML =
        '<thead><tr><td class="tv-head-cell"><div class="tv-sp-top"></div></td></tr></thead>' +
        '<tbody><tr><td class="tv-cell"></td></tr></tbody>' +
        '<tfoot><tr><td><div class="tv-sp-bot"></div></td></tr></tfoot>';
      el.parentNode.insertBefore(frame, el);
      frame.querySelector('.tv-cell').appendChild(el);
      var head = el.querySelector('.tv-headbar');
      if (head) frame.querySelector('.tv-head-cell').appendChild(head);
    }
    if (!window.__tovusInked) { tovusInk(el); window.__tovusInked = true; }
    if (opts.noFit) return 1; // multi-page documents: page frame only, normal size
    var headCell = frame.querySelector('.tv-head-cell');
    var headPx = 0;
    if (headCell) {
      var hb = headCell.querySelector('.tv-headbar');
      if (hb) headPx = hb.getBoundingClientRect().height + 15; // + its 4mm bottom margin
    }
    var o = {};
    for (var k in opts) o[k] = opts[k];
    o.reservePx = (opts.reservePx || 0) + headPx;
    return fitTovusContent(el, o);
  };
  window.tovusFit();
})();
</script>`;

/**
 * Brand an existing print template in one call: injects the Tovus CSS into <head>, the header
 * right after <body>, wraps the body in .tv-fit, and adds the pinned footer + auto-fit script.
 * Remove the template's own old title/company heading first so it is not shown twice.
 *   html = brandPrintHtml(html, { title: 'Gate Pass', docRef: gp.number, company })
 * fit:false → multi-page records (normal size, header + footer on every page);
 * header:false → formal letters on the company letterhead (Tovus footer only);
 * margins:{topMm,leftMm,rightMm} → keep the letter's own page margins;
 * minScale → smallest auto-fit size (default 0.9), lower only for very wide tables.
 */
export const brandPrintHtml = (
  html,
  { title, docRef, company, pageSize = 'A4', fit = true, header = true, margins, minScale } = {}
) => {
  if (!html) return html;
  const portrait = !/landscape/i.test(pageSize);
  // margins: { topMm, leftMm, rightMm } — keep a letter's own page margins (e.g. a wide filing margin)
  const m = margins
    ? `body.tovus-doc { padding: 0 ${margins.rightMm}mm 0 ${margins.leftMm}mm !important; }
       .tv-sp-top { height: ${margins.topMm}mm !important; }
       .tv-footer { padding-left: ${margins.leftMm}mm !important; padding-right: ${margins.rightMm}mm !important; }`
    : '';
  const css = `<style>${tovusPrintCss({ pageSize })}${m}</style>`;
  const fitScript = tovusFitScript({
    pageWidthMm: portrait ? 210 : 297,
    pageHeightMm: portrait ? 297 : 210,
    noFit: !fit,
    ...(minScale && { minScale }),
    ...(margins && { sideMm: (margins.leftMm + margins.rightMm) / 2, topMm: margins.topMm })
  });
  let out = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${css}</head>`) : css + html;
  out = out.replace(/<body([^>]*)>/i, (mm, attrs) => {
    const withClass = /class="/i.test(attrs)
      ? attrs.replace(/class="/i, 'class="tovus-doc ')
      : `${attrs} class="tovus-doc"`;
    return `<body${withClass}><div class="tv-fit">${header ? tovusPrintHeaderHtml({ title, docRef }) : ''}`;
  });
  out = out.replace(/<\/body>/i, `</div>${tovusPrintFooterHtml({ company, docRef: header ? '' : docRef })}${fitScript}</body>`);
  return out;
};

/** Slim header: logo left, document title and number right, thin navy rule with an orange end. */
export const tovusPrintHeaderHtml = ({ title, docRef } = {}) => `
  <div class="tv-headbar">
    <div class="tv-head">
      <img src="${esc(tovusLogoDataUrl || tovusLogoUrl())}" alt="Tovus ERP" />
      <div class="tv-hr">
        ${title ? `<div class="tv-t">${esc(title)}</div>` : ''}
        ${docRef ? `<div class="tv-ref">${esc(docRef)}</div>` : ''}
      </div>
    </div>
    <div class="tv-hrule"><div class="tv-navy"></div><div class="tv-orange"></div></div>
  </div>`;

/**
 * One-line footer on every page.
 * `company`: { name, contactInfo: { address, phone, email } } — the issuing company (optional, one line).
 * `docRef`: document number (optional — normally shown in the header instead).
 */
export const tovusPrintFooterHtml = ({ company, docRef } = {}) => {
  const contact = company?.contactInfo || {};
  const companyLine = [company?.name, contact.address, contact.phone, contact.email].filter(Boolean).map(esc).join('  ·  ');
  return `
  <div class="tv-footer">
    <div class="tv-frule"></div>
    <div class="tv-row">
      <div>
        <div class="tv-line">
          <span class="tv-brand"><span class="tv-navy">TOVUS</span> <span class="tv-orange">ERP</span></span>
          &nbsp;·&nbsp; System-generated document${docRef ? ` &nbsp;·&nbsp; ${esc(docRef)}` : ''} &nbsp;·&nbsp; Printed ${printedAtLabel()}
        </div>
        ${companyLine ? `<div class="tv-line">${companyLine}</div>` : ''}
      </div>
      <div class="tv-web">${TOVUS_WEBSITE}</div>
    </div>
  </div>`;
};

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Faint diagonal text repeated on every printed page (position: fixed prints on each page). */
export const tovusWatermarkHtml = (text) => `
  <div class="tv-watermark" style="position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 9999;">
    <div style="transform: rotate(-30deg); font: 700 38px Arial, Helvetica, sans-serif; letter-spacing: 2px; color: rgba(198, 40, 40, 0.16); text-align: center; line-height: 1.3; white-space: pre-line;">${escapeHtml(text)}</div>
  </div>`;

/** Styles of the temporary print copy (tovus print CSS scoped to .tovus-print-root). */
const printRootCss = ({ pageSize, pageW }) => `
  ${tovusPrintCss({ pageSize }).replace(/body\.tovus-doc/g, '.tovus-print-root')}
  @media screen { .tovus-print-root { position: absolute; left: -10000px; top: 0; width: ${pageW}mm; background: #fff; } }
  @media print {
    body > *:not(.tovus-print-root) { display: none !important; }
    html, body { background: #fff !important; margin: 0 !important; padding: 0 !important; }
    /* many screens print with "body * { visibility: hidden }" + only the dialog visible —
       the branded copy lives outside the dialog, so force it (and everything in it) visible */
    .tovus-print-root, .tovus-print-root * { visibility: visible !important; }
    .tovus-print-root { display: block !important; }
    /* some screens pin their print area to the page corner ("position:absolute; top:0; left:0")
       — in the branded copy that would lay the document OVER the Tovus header; keep it in flow */
    .tovus-print-root .tv-body > *,
    .tovus-print-root .tv-body .print-content {
      position: static !important;
      left: auto !important;
      top: auto !important;
      transform: none !important;
      margin: 0 !important;
    }
    .tovus-print-root { position: static; width: auto; }
  }
  /* Same text sizes on every on-screen document (PO, GRN, indent, comparative, quotation, voucher),
     whatever size each screen uses. */
  .tovus-print-root .tv-body .MuiTypography-h1, .tovus-print-root .tv-body .MuiTypography-h2,
  .tovus-print-root .tv-body .MuiTypography-h3, .tovus-print-root .tv-body .MuiTypography-h4,
  .tovus-print-root .tv-body .MuiTypography-h5 { font-size: 16px !important; line-height: 1.3 !important; }
  .tovus-print-root .tv-body .MuiTypography-h6,
  .tovus-print-root .tv-body .MuiTypography-subtitle1 { font-size: 13.5px !important; line-height: 1.35 !important; }
  .tovus-print-root .tv-body .MuiTypography-body1,
  .tovus-print-root .tv-body .MuiTypography-subtitle2,
  .tovus-print-root .tv-body p, .tovus-print-root .tv-body li { font-size: 12px !important; line-height: 1.4 !important; }
  .tovus-print-root .tv-body .MuiTypography-body2,
  .tovus-print-root .tv-body .MuiTableCell-root,
  .tovus-print-root .tv-body td, .tovus-print-root .tv-body th { font-size: 11.5px !important; }
  .tovus-print-root .tv-body .MuiTypography-caption, .tovus-print-root .tv-body .MuiTypography-overline,
  .tovus-print-root .tv-body .MuiChip-label, .tovus-print-root .tv-body small { font-size: 10.5px !important; }
  /* each document of a multi-document print starts on a new page */
  .tovus-print-root table.tv-page + table.tv-page { break-before: page; page-break-before: always; }
`;

/**
 * Builds the print copy, prints it and removes it.
 * sections: [{ node, title, docRef, header, fit, fitTarget }] — node is already a detached copy.
 */
const printSections = async (sections, { pageSize = 'A4', company, footerDocRef, watermark = '' } = {}) => {
  const portrait = !/landscape/i.test(pageSize);
  const pageW = portrait ? 210 : 297;
  const pageH = portrait ? 297 : 210;

  await preloadTovusLogo();
  document.querySelectorAll('.tovus-print-root').forEach((n) => n.remove());

  const root = document.createElement('div');
  root.className = 'tovus-print-root';
  root.innerHTML = `
    <style>${printRootCss({ pageSize, pageW })}</style>
    ${sections.map((s) => `
    <table class="tv-page">
      <thead><tr><td><div class="tv-sp-top"></div>${s.header === false ? '' : tovusPrintHeaderHtml({ title: s.title, docRef: s.docRef })}</td></tr></thead>
      <tbody><tr><td><div class="tv-fit"><div class="tv-body"></div></div></td></tr></tbody>
      <tfoot><tr><td><div class="tv-sp-bot"></div></td></tr></tfoot>
    </table>`).join('')}
    ${tovusPrintFooterHtml({ company, docRef: footerDocRef })}
    ${watermark ? tovusWatermarkHtml(watermark) : ''}`;
  const tables = root.querySelectorAll(':scope > table.tv-page');
  sections.forEach((s, i) => tables[i].querySelector('.tv-body').appendChild(s.node));
  document.body.appendChild(root);

  // wait for images (logo, signatures) to load and decode, so the fit measures their real size
  // and the print snapshot never shows an empty logo box
  await waitForImagesReady(root);
  tables.forEach((t) => tovusInk(t.querySelector('.tv-fit')));
  sections.forEach((s, i) => {
    if (s.fit === false) return;
    const table = tables[i];
    const fitBox = table.querySelector('.tv-fit');
    const fitEl = (s.fitTarget && table.querySelector(`.tv-body ${s.fitTarget}`)) || fitBox;
    const headbar = table.querySelector('thead .tv-headbar');
    // header height (+ its bottom margin) and, for a fit target, whatever comes before it on page 1
    const headPx = headbar ? headbar.getBoundingClientRect().height + 15 : 0;
    const beforePx = fitEl === fitBox ? 0 : Math.max(0, fitEl.getBoundingClientRect().top - fitBox.getBoundingClientRect().top);
    fitTovusContent(fitEl, {
      pageWidthMm: pageW,
      pageHeightMm: pageH,
      sideMm: TV_SIDE_MM,
      ...frameSpace(),
      reservePx: headPx + beforePx
    });
  });

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    window.removeEventListener('afterprint', cleanup);
    root.remove();
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(cleanup, 1500);
};

/** Copy of an on-screen element, ready for the print copy (its own size freed so the fit can size it). */
const printableCopy = (el, strip = []) => {
  const clone = el.cloneNode(true);
  strip.forEach((sel) => {
    const n = clone.matches?.(sel) ? null : clone.querySelector(sel);
    if (n) n.remove();
  });
  // keep the copy's own size free so the fit can size it
  clone.style.zoom = '';
  clone.style.maxWidth = 'none';
  clone.style.width = 'auto';
  clone.style.boxShadow = 'none';
  // full-screen pages (min-height: 100vh) would otherwise count the empty screen height
  clone.style.minHeight = '0';
  clone.style.height = 'auto';
  clone.style.margin = '0';
  clone.style.padding = '0';
  return clone;
};

/**
 * Print ANY on-screen document element with Tovus branding — the reusable path for every
 * "window.print()" style document (dialogs, detail pages). It does not touch the live React DOM:
 * it clones the element into a temporary print root with the slim Tovus header and footer on every
 * page, the page number, and the one-page auto-fit, prints, then removes the clone.
 *
 *   printTovusElement('.po-print-page', { title: 'Purchase Order', docRef: 'P000123', company })
 *
 * opts.strip: CSS selectors removed from the copy (the document's old title / logo heading).
 * opts.pageSize: 'A4' (default, portrait) or 'A4 landscape'.
 * opts.fitTarget: fit only this part of the copy onto page 1 (e.g. the bill itself, while the
 *   attachments after it keep printing on their own pages). Default: the whole document.
 * opts.fit: false → long documents flow over several pages at normal size.
 * opts.header: false → no Tovus header (the document's own letterhead stays); the Tovus footer is kept.
 * opts.watermark: text shown faintly across every page (e.g. a print before the digital signatures).
 */
export const printTovusElement = async (target, opts = {}) => {
  const {
    title = '',
    docRef,
    company,
    strip = [],
    fitTarget,
    pageSize = 'A4',
    fit = true,
    header = true,
    watermark = ''
  } = opts;
  // Dark mode: switch to the light look before copying the page (back again after printing)
  await ensureLightForPrint();
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) {
    window.print();
    return;
  }
  await printSections(
    [{ node: printableCopy(el, strip), title, docRef, header, fit, fitTarget }],
    // with no header the number goes in the footer
    { pageSize, company, footerDocRef: header ? '' : docRef, watermark }
  );
};

/**
 * Print several documents in one go, EACH on its own page(s) with its own Tovus header
 * (title + number), the footer and page number on every page, each fitted to one page when it can be.
 *
 *   printTovusDocuments([
 *     { el: voucherEl, title: 'BPV Voucher', docRef: 'BPV-000518' },
 *     { el: poEl, title: 'Purchase Order', docRef: 'PO-00123' },
 *     { el: attachmentEl, title: 'Attachment', fit: true }
 *   ], { watermark })
 *
 * docs[].el: element or selector; docs[].strip: selectors removed from that copy; docs[].fit: false → flow.
 */
/**
 * The documents shown inside `host` (an element or selector), ready for printTovusDocuments.
 * A document marks itself with data-print-doc="<title>", data-print-ref="<number>" and, optionally,
 * data-print-strip="<selector of its own heading>" (the Tovus header already shows the title).
 * The shared PO / Purchase Request / GRN / Quotation / Comparative Statement components carry these,
 * so any screen that shows them prints each one on its own branded page. Only the innermost marked
 * elements count (a section holding several quotations prints each quotation).
 */
export const collectTovusDocuments = (host, extraSelector = '') => {
  const root = typeof host === 'string' ? document.querySelector(host) : host;
  if (!root) return [];
  const all = [...root.querySelectorAll(['[data-print-doc]', extraSelector].filter(Boolean).join(', '))];
  return all
    .filter((el) => !all.some((other) => other !== el && el.contains(other)))
    .map((el) => ({
      el,
      title: el.getAttribute('data-print-doc') || 'Attachment',
      docRef: el.getAttribute('data-print-ref') || '',
      strip: (el.getAttribute('data-print-strip') || '').split(',').map((x) => x.trim()).filter(Boolean)
    }));
};

/**
 * Print every document shown inside `host`, each on its own branded page(s). When nothing inside is
 * marked, prints the whole host as one branded document titled `fallbackTitle`.
 */
export const printTovusDocumentsIn = (host, { fallbackTitle = 'Document', fallbackRef = '', extraSelector = '', ...opts } = {}) => {
  const docs = collectTovusDocuments(host, extraSelector);
  if (docs.length) return printTovusDocuments(docs, opts);
  return printTovusElement(host, { title: fallbackTitle, docRef: fallbackRef, ...opts });
};

export const printTovusDocuments = async (docs = [], { pageSize = 'A4', company, watermark = '' } = {}) => {
  await ensureLightForPrint();
  const sections = docs
    .map((d) => {
      const el = typeof d.el === 'string' ? document.querySelector(d.el) : d.el;
      if (!el) return null;
      const node = printableCopy(el, d.strip || []);
      // the on-screen page breaks / "keep together" of the old single-sheet print would leave blank
      // pages or clip the copy — each document is its own page now
      node.style.breakBefore = 'auto';
      node.style.breakAfter = 'auto';
      node.style.breakInside = 'auto';
      node.style.pageBreakBefore = 'auto';
      node.style.pageBreakAfter = 'auto';
      node.style.pageBreakInside = 'auto';
      node.style.maxHeight = 'none';
      node.style.overflow = 'visible';
      return { node, title: d.title || '', docRef: d.docRef || '', header: d.header !== false, fit: d.fit !== false, fitTarget: d.fitTarget };
    })
    .filter(Boolean);
  if (!sections.length) return;
  await printSections(sections, { pageSize, company, watermark });
};
