import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Card, CardContent, Checkbox, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, FormControl, FormControlLabel, Grid, IconButton, InputLabel, ListSubheader, MenuItem, Select,
  Stack, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography
} from '@mui/material';
import {
  Close as CloseIcon, Description as ReportIcon, FilterAlt as FilterIcon, Print as PrintIcon,
  Visibility as PreviewIcon
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { openPrintHtml } from '../../utils/employeeFormPrint';
import { resolveUploadFileHref } from '../../utils/uploadPaths';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from '../../utils/tovusPrintBrand';

/**
 * Land Acquisition → Reports → Land Purchase Detail Report.
 * Filters (deal range, dates, moza, agent, deal, land purchase; which blocks to show) → one row per deal:
 * the purchase, its transfers (intiqal / registry) with their seller & purchaser, and payment vouchers.
 */

const BASE = '/taj-residencia/land-acquisition/reports/purchase-detail';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d) => {
  if (!d) return '';
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '';
  return `${String(x.getDate()).padStart(2, '0')}-${x.toLocaleString('en-GB', { month: 'short' })}-${x.getFullYear()}`;
};
const STATE_LABEL = { unapproved: 'Unapproved', reversed: 'Reversed' };

const emptyFilters = () => ({
  dealFrom: '', dealTo: '', from: '', to: '', mozas: [], agent: '', deals: [], purchase: null,
  showTransfer: true, showParties: false, showPayment: true, docs: ''
});

/** Inteqal / Registry filter: by number entered on the transfer, or by document (file) uploaded */
const DOC_OPTIONS = [
  ['', 'All transfers'],
  ['inteqal', 'Inteqal No. entered'],
  ['registry', 'Registry No. entered'],
  ['both', 'Both Inteqal & Registry No. entered'],
  ['missing', 'Inteqal or Registry No. missing'],
  ['inteqalFile', 'Inteqal document uploaded'],
  ['registryFile', 'Registry document uploaded'],
  ['missingFile', 'Document not uploaded (No. entered, file missing)']
];
const paramsOf = (f) => ({
  dealFrom: f.dealFrom || undefined,
  dealTo: f.dealTo || undefined,
  from: f.from || undefined,
  to: f.to || undefined,
  mozas: f.mozas.length ? f.mozas.map((m) => m._id).join(',') : undefined,
  agent: f.agent || undefined,
  deals: f.deals.length ? f.deals.map((d) => d.dealNo).join(',') : undefined,
  purchase: f.purchase?._id || undefined,
  docs: f.docs || undefined
});

// ─── Report HTML (Preview shows it in a frame; Generate prints it) ───────────────────────────────

/* Absolute link to an uploaded file — the report runs in a srcdoc frame / print frame, where a relative path breaks */
const fileUrl = (path) => {
  try { return new URL(resolveUploadFileHref(path), window.location.origin).href; } catch { return ''; }
};
/** 📎 link when the Inteqal / Registry document is uploaded (prints as ✓); nothing when it is not */
const docMark = (path, label) => (path
  ? `<a class="doc ok" href="${esc(fileUrl(path))}" target="_blank" rel="noopener" title="Open ${label} document"><span class="scr">&#128206;</span><span class="prt">&#10003;</span></a>`
  : '');

const transfersCell = (r) => {
  if (!r.transfers.length) return '<div class="none">No transfer</div>';
  const t = r.transferTotal;
  return `<table class="sub">
    <tr><th>Inteqal No.</th><th>Registry No.</th><th>Kanal</th><th>Marla</th><th>Sarsai</th><th>Transfer Charges</th><th>Commission Charges</th></tr>
    ${r.transfers.map((x) => `<tr><td><span class="dn">${esc(x.intiqalNo)}</span>${docMark(x.inteqalAttachment, 'Inteqal')}</td><td><span class="dn">${esc(x.registryNo)}</span>${docMark(x.registryAttachment, 'Registry')}</td><td class="c">${x.area.kanal}</td><td class="c">${x.area.marla}</td><td class="c">${x.area.sarsai}</td><td class="r">${money(x.transferCharges)}</td><td class="r">${money(x.commission)}</td></tr>`).join('')}
    <tr class="tot"><td colspan="2" class="c">Total</td><td class="c">${t.area.kanal}</td><td class="c">${t.area.marla}</td><td class="c">${t.area.sarsai}</td><td class="r">${money(t.transferCharges)}</td><td class="r">${money(t.commission)}</td></tr>
  </table>`;
};
/** Who transferred each inteqal (seller) and to whom (purchaser), with CNIC when entered */
const partyHtml = (name, cnic) => (name ? `${esc(name)}${cnic ? `<div class="cnic">${esc(cnic)}</div>` : ''}` : '<span class="none">—</span>');
const partiesCell = (r) => {
  if (!r.transfers.length) return '<div class="none">No transfer</div>';
  return `<table class="sub">
    <tr><th>Inteqal No.</th><th>Seller</th><th>Purchaser</th></tr>
    ${r.transfers.map((x) => `<tr><td class="c">${esc(x.intiqalNo || x.registryNo || '')}</td><td>${partyHtml(x.sellerName, x.sellerCnic)}</td><td>${partyHtml(x.purchaserName, x.purchaserCnic)}</td></tr>`).join('')}
  </table>`;
};
const paymentsCell = (r) => {
  if (!r.payments.length) return '<div class="none">No payment</div>';
  return `<table class="sub">
    <tr><th>Ref No.</th><th>Description</th><th>Amount Paid</th><th>Cheque No.</th><th>Cheque Date</th><th class="payee">Payee Name</th></tr>
    ${r.payments.map((p) => `<tr${p.state === 'reversed' ? ' class="rev"' : ''}><td class="c">${esc(p.refNo)}${STATE_LABEL[p.state] ? `<div class="tag">${STATE_LABEL[p.state]}</div>` : ''}</td><td class="c">${esc(p.description)}</td><td class="r">${money(p.amount)}</td><td class="c">${esc(p.chequeNo)}</td><td class="c">${day(p.chequeDate)}</td><td class="payee">${esc(p.payee)}</td></tr>`).join('')}
    <tr class="tot"><td colspan="2" class="c">Total</td><td class="r">${money(r.paymentTotal)}</td><td colspan="3"></td></tr>
  </table>`;
};

/** Paper for printing: A4 landscape (default) or A3 landscape — A3 is wide enough to print near full size */
const PAPER = {
  A4: { css: 'A4 landscape', widthMm: 297 },
  A3: { css: 'A3 landscape', widthMm: 420 }
};

export const buildLandPurchaseDetailHtml = (data, f, { paper = 'A4' } = {}) => {
  const sheet = PAPER[paper] || PAPER.A4;
  const { rows, totals, agentName } = data;
  const t = totals;
  const blocks = [
    f.showTransfer && { key: 'transfers', title: 'Transfers', cell: transfersCell },
    f.showParties && { key: 'parties', title: 'Seller &amp; Purchaser', cell: partiesCell },
    f.showPayment && { key: 'payments', title: 'Payments', cell: paymentsCell }
  ].filter(Boolean);
  const footerOf = {
    transfers: `<b>KMS: (${t.transferArea.kanal} , ${t.transferArea.marla} , ${t.transferArea.sarsai})</b><br/><b>Transfer Amount: ${money(t.transferCharges)}</b><br/><b>Commission Amount: ${money(t.commission)}</b>${t.docs ? `<br/><span class="docsum">Inteqal No.: ${t.docs.inteqalNo} / ${t.docs.transfers} &nbsp;·&nbsp; Registry No.: ${t.docs.registryNo} / ${t.docs.transfers}</span><br/><span class="docsum">Documents uploaded — Inteqal: ${t.docs.inteqalFile} &nbsp;·&nbsp; Registry: ${t.docs.registryFile}</span>` : ''}`,
    parties: (() => {
      const all = rows.flatMap((r) => r.transfers);
      return `<b>Transfers: ${all.length}</b><br/><b>Seller entered: ${all.filter((x) => x.sellerName).length}</b><br/><b>Purchaser entered: ${all.filter((x) => x.purchaserName).length}</b>`;
    })(),
    payments: `<b>Unapproved / Approved Amount - Reversed Amount</b><br/><b>${money(t.unapproved)} / ${money(t.approved)} - ${money(t.reversed)}</b><br/><b>Total Net Received Amount: ${money(t.netReceived)}</b>`
  };

  // A4 landscape, like the classic report: one row per deal — Land Purchase | Transfers | (Seller & Purchaser) | Payments
  const body = rows.map((r, i) => `<tbody class="deal${i % 2 ? ' alt' : ''}">
    <tr class="land">
      <td class="c">${i + 1}</td><td class="c">${day(r.date)}</td><td class="c num">${r.dealNo}</td><td class="c">${esc(r.sellerName)}</td>
      <td class="c">${esc(r.moza)}</td><td class="c">${esc(r.khasra)}</td><td class="c">${r.area.kanal}</td><td class="c">${r.area.marla}</td>
      <td class="c">${r.area.sarsai}</td><td class="r">${money(r.ratePerKanal)}</td><td class="r">${money(r.amount)}</td>
      ${blocks.map((b) => `<td class="blk ${b.key}">${b.cell(r)}</td>`).join('')}
    </tr>
  </tbody>`).join('');
  const cols = 11 + blocks.length;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8" /><title>Land Purchase Detail Report</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: Calibri, Arial, Helvetica, sans-serif; color: #111; font-size: 12px; }
  ${tovusPrintCss({ pageSize: sheet.css, footerSpaceMm: 30 })}
  .bar { display: flex; justify-content: space-between; font-weight: 700; font-size: 13px; margin: 6px 0 4px; }
  /* Soft grey grid; each section has its own colour (band, sub-headers, totals) and a coloured rule on
     its left edge, so Land Purchase | Transfers | Payments read as separate sections at a glance */
  table.rep { width: 100%; border-collapse: collapse; }
  table.rep > thead > tr > th, table.rep > tbody > tr > td { border: 1px solid #c3cad3; padding: 2px 3px; vertical-align: middle; }
  table.rep > thead > tr > th { font-weight: 700; text-align: center; font-size: 11px; }
  /* Tight padding and wrapping headers keep the table narrow, so it needs less shrinking to fit the page */
  table.rep > thead > tr > th.band { color: #fff; font-size: 12px; letter-spacing: 0.6px; text-transform: uppercase; padding: 4px 3px; }
  th.band.sec-land { background: #10546c; }
  th.sub-land { background: #e3eef3; color: #10546c; }
  th.band.sec-transfers { background: #0f766e; }
  th.band.sec-parties { background: #6d28d9; }
  th.band.sec-payments { background: #c2571a; }
  table.rep > tbody > tr > td.blk { padding: 3px; }
  table.rep > thead > tr > th.sec-transfers, table.rep > tbody > tr > td.transfers { border-left: 3px solid #0f766e; }
  table.rep > thead > tr > th.sec-parties, table.rep > tbody > tr > td.parties { border-left: 3px solid #6d28d9; }
  table.rep > thead > tr > th.sec-payments, table.rep > tbody > tr > td.payments { border-left: 3px solid #c2571a; }
  table.rep tr.land td { font-weight: 400; }
  tbody.deal.alt > tr.land > td:not(.blk) { background: #f7f9fb; }
  table.rep tr.land td.num { font-weight: 700; color: #10546c; }
  tbody.deal { page-break-inside: avoid; break-inside: avoid; }
  table.sub { width: 100%; border-collapse: collapse; background: #fff; }
  table.sub th, table.sub td { border: 1px solid #dde2e8; padding: 1px 3px; font-size: 11.5px; }
  table.sub th { font-weight: 700; text-align: center; font-size: 10.5px; line-height: 1.15; }
  td.transfers table.sub th { background: #e3f3f0; color: #0f5e57; }
  td.transfers table.sub tr.tot td { background: #f0f8f6; }
  td.parties table.sub th { background: #efe9fb; color: #5b21b6; }
  td.parties table.sub td { font-size: 11px; }
  td.parties table.sub td:not(.c) { min-width: 95px; }
  .cnic { font-size: 9.5px; color: #64748b; }
  td.payments table.sub th { background: #fbeadf; color: #9a4313; }
  td.payments table.sub tr.tot td { background: #fdf4ee; }
  table.sub tr.tot td { font-weight: 700; }
  table.sub tr.rev td { color: #b91c1c; text-decoration: line-through; }
  td.payee, th.payee { min-width: 170px; }
  /* Document marks next to Inteqal / Registry No. */
  .dn:not(:empty) { margin-right: 3px; }
  .doc { float: right; font-weight: 700; text-decoration: none; margin-left: 4px; }
  .doc.ok { color: #0f766e; }
  .doc.no { color: #dc6b6b; font-size: 10px; }
  .doc .prt { display: none; }
  @media print { .doc .scr { display: none; } .doc .prt { display: inline; } }
  .docsum { font-size: 11px; }
  .docsel { color: #0f766e; }
  .tag { font-size: 9px; font-weight: 700; color: #b45309; text-decoration: none; }
  .none { color: #94a3b8; text-align: center; padding: 4px; font-style: italic; }
  .c { text-align: center; } .r { text-align: right; white-space: nowrap; }
  table.rep tr.grand td { font-weight: 700; text-align: center; line-height: 1.45; border-top: 2px solid #10546c; background: #e3eef3; color: #0b3d4f; }
  table.rep tr.grand td.r { text-align: right; }
  table.rep tr.grand td.transfers { background: #e3f3f0; color: #0f5e57; }
  table.rep tr.grand td.parties { background: #efe9fb; color: #5b21b6; }
  table.rep tr.grand td.payments { background: #fbeadf; color: #9a4313; }
</style></head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: 'Land Purchase Detail Report' })}
  <div class="bar"><span>Agent: ${esc(agentName || 'All agents')}</span>${f.docs ? `<span class="docsel">Showing: ${esc((DOC_OPTIONS.find(([v]) => v === f.docs) || [])[1] || '')}</span>` : ''}<span>Date: ${day(new Date())}</span></div>
  <table class="rep">
    <thead>
      <tr><th rowspan="2" class="band sec-land">#</th><th colspan="10" class="band sec-land">Land Purchase</th>${blocks.map((b) => `<th rowspan="2" class="band sec-${b.key}">${b.title}</th>`).join('')}</tr>
      <tr>${['Date', 'Deal No', 'Seller Name', 'Moza', 'Khasra', 'Kanal', 'Marla', 'Sarsai', 'Rate / Kanal', 'Land Purchase'].map((h) => `<th class="sub-land">${h}</th>`).join('')}</tr>
    </thead>
    ${body || `<tbody><tr><td colspan="${cols}" class="c">No land purchase matches these filters</td></tr></tbody>`}
    <tbody class="deal">
      <tr class="grand">
        <td colspan="6">Total (${rows.length} deal${rows.length === 1 ? '' : 's'})</td><td>${t.area.kanal}</td><td>${t.area.marla}</td><td>${t.area.sarsai}</td><td></td><td class="r">${money(t.purchaseAmount)}</td>
        ${blocks.map((b) => `<td class="${b.key}">${footerOf[b.key]}</td>`).join('')}
      </tr>
    </tbody>
  </table>
  </div>
  ${tovusPrintFooterHtml({ docRef: 'Land Purchase Detail Report' })}
  ${tovusFitScript({ pageWidthMm: sheet.widthMm, pageHeightMm: 100000, bottomMm: 30, minScale: 0.45 })}
  <script>
  /* On screen (the Preview window) size the report to the window instead of to an A4 sheet, so a wide
     screen shows it full size. The print frame is 0px wide, so printing still fits the chosen paper. */
  (function () {
    var a4Fit = window.tovusFit;
    var screenFit = function () {
      var el = document.querySelector('.tv-fit');
      var avail = document.documentElement.clientWidth - 92;
      if (!el || avail < 600) return false;
      el.classList.remove('tv-dense');
      var fits = function (z) {
        el.style.zoom = String(z);
        el.style.width = (avail / z) + 'px';
        return el.scrollWidth <= el.clientWidth + 1;
      };
      var z = 1;
      if (!fits(1)) {
        var lo = 0.4, hi = 1;
        for (var i = 0; i < 9; i += 1) { var mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
        z = Math.floor(lo * 100) / 100;
      }
      el.style.width = '';
      el.style.zoom = z < 1 ? String(z) : '';
      return true;
    };
    window.tovusFit = function () { return screenFit() ? 1 : a4Fit(); };
    window.addEventListener('beforeprint', function () { a4Fit(); });
    window.addEventListener('afterprint', function () { screenFit(); });
    window.addEventListener('resize', function () { screenFit(); });
    screenFit();
  })();
  </script>
</body></html>`;
};

// ─── Excel: same layout as the printed report (Land Purchase | Transfers | Payments), one block per record ──
//
// Each purchase record is one block: its land cells merged down the block; beside it the Transfers table (header,
// rows, Total) and the Payments table (header, rows, Total). Grand totals in a 3-line footer, like the print.

const XL_FONT = { name: 'Calibri', size: 10 };
const XL_BORDER = { style: 'thin', color: { argb: 'FF000000' } };
const XL_BOX = { top: XL_BORDER, left: XL_BORDER, bottom: XL_BORDER, right: XL_BORDER };
const XL_MONEY = '#,##0.00';
const XL_DATE = 'd-mmm-yy';
const xlDate = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '' : new Date(Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()));
};

export const exportLandPurchaseDetailExcel = async (data, f) => {
  const { rows, totals, agentName } = data;
  const { Workbook } = await import('exceljs');
  const wb = new Workbook();
  const ws = wb.addWorksheet('Land Purchase Detail', {
    views: [{ showGridLines: false, state: 'frozen', ySplit: 5 }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } }
  });

  // Column layout: 11 land columns, then the sections that are switched on
  const LAND = [['#', 4], ['Date', 10], ['Deal No', 7], ['Seller Name', 18], ['Moza', 8], ['Khasra', 18], ['Kanal', 6], ['Marla', 6], ['Sarsai', 6], ['Rate / Kanal', 13], ['Land Purchase', 15]];
  const sections = [];
  let col = LAND.length + 1;
  const addSection = (key, title, cols) => { sections.push({ key, title, cols, from: col, to: col + cols.length - 1 }); col += cols.length; };
  if (f.showTransfer) addSection('transfers', 'Transfers', [['Inteqal No.', 10], ['Registry No.', 10], ['Kanal', 6], ['Marla', 6], ['Sarsai', 6], ['Transfer Charges', 14], ['Commission Charges', 16]]);
  if (f.showParties) addSection('parties', 'Seller & Purchaser', [['Inteqal No.', 10], ['Seller Name', 22], ['Seller CNIC', 15], ['Purchaser Name', 22], ['Purchaser CNIC', 15]]);
  if (f.showPayment) addSection('payments', 'Payments', [['Ref No.', 11], ['Description', 13], ['Amount Paid', 14], ['Cheque No.', 11], ['Cheque Date', 11], ['Payee Name', 32]]);
  const lastCol = col - 1;
  ws.columns = [...LAND, ...sections.flatMap((x) => x.cols)].map(([, width]) => ({ width }));

  const cell = (r, c, value, { bold = false, fmt, align, box = true } = {}) => {
    const x = ws.getCell(r, c);
    if (value !== undefined) x.value = value;
    x.font = { ...XL_FONT, bold };
    x.alignment = { vertical: 'middle', wrapText: true, ...(align ? { horizontal: align } : {}) };
    if (fmt) x.numFmt = fmt;
    if (box) x.border = XL_BOX;
    return x;
  };
  const merge = (r1, c1, r2, c2) => { if (r2 > r1 || c2 > c1) ws.mergeCells(r1, c1, r2, c2); };
  const head = (r, c, text) => cell(r, c, text, { bold: true, align: 'center' });

  // Title, agent and date
  merge(1, 1, 1, lastCol);
  ws.getCell(1, 1).value = 'LAND PURCHASE DETAIL REPORT';
  ws.getCell(1, 1).font = { ...XL_FONT, size: 13, bold: true };
  ws.getCell(1, 1).alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 20;
  ws.getCell(3, 1).value = `Agent: ${agentName || 'All agents'}`;
  ws.getCell(3, 1).font = { ...XL_FONT, size: 11, bold: true };
  merge(3, 1, 3, 6);
  ws.getCell(3, lastCol).value = `Date: ${day(new Date())}`;
  ws.getCell(3, lastCol).font = { ...XL_FONT, size: 11, bold: true };
  ws.getCell(3, lastCol).alignment = { horizontal: 'right' };

  // Section bands (row 4) and column headings (row 5)
  const band = (c1, c2, text, rows2 = false) => {
    merge(4, c1, rows2 ? 5 : 4, c2);
    const x = cell(4, c1, text, { bold: true, align: 'center' });
    x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } };
    for (let c = c1; c <= c2; c += 1) ws.getCell(4, c).border = XL_BOX;
  };
  band(1, LAND.length, 'Land Purchase');
  LAND.forEach(([h], i) => head(5, i + 1, h));
  sections.forEach((sec) => band(sec.from, sec.to, sec.title, true));
  ws.getRow(4).height = 16;
  ws.getRow(5).height = 16;

  // One block per purchase record
  let r = 6;
  rows.forEach((rec, idx) => {
    const lists = {
      transfers: rec.transfers.map((t) => [t.intiqalNo, t.registryNo, t.area.kanal, t.area.marla, t.area.sarsai, t.transferCharges, t.commission]),
      parties: rec.transfers.map((t) => [t.intiqalNo || t.registryNo || '', t.sellerName, t.sellerCnic, t.purchaserName, t.purchaserCnic]),
      payments: rec.payments.map((p) => [`${p.refNo}${STATE_LABEL[p.state] ? ` (${STATE_LABEL[p.state]})` : ''}`, p.description, p.amount, p.chequeNo, xlDate(p.chequeDate), p.payee])
    };
    // header + rows + total (Seller & Purchaser has no total); an empty section still shows its header and a "No …" line
    const hasTotal = (sec) => sec.key !== 'parties' && lists[sec.key].length > 0;
    const linesOf = (sec) => 1 + Math.max(1, lists[sec.key].length) + (hasTotal(sec) ? 1 : 0);
    const n = Math.max(1, ...sections.map(linesOf));
    const start = r;
    const end = r + n - 1;

    const land = [idx + 1, xlDate(rec.date), rec.dealNo, rec.sellerName, rec.moza, rec.khasra, rec.area.kanal, rec.area.marla, rec.area.sarsai, rec.ratePerKanal, rec.amount];
    land.forEach((v, i) => {
      merge(start, i + 1, end, i + 1);
      cell(start, i + 1, v, { fmt: i === 1 ? XL_DATE : i >= 9 ? XL_MONEY : undefined, align: [3, 5].includes(i) ? 'center' : i >= 9 ? 'right' : 'center' });
      for (let k = start + 1; k <= end; k += 1) ws.getCell(k, i + 1).border = XL_BOX;
    });

    sections.forEach((sec) => {
      const items = lists[sec.key];
      const moneyCols = { transfers: [5, 6], parties: [], payments: [2] }[sec.key];
      const dateCols = { transfers: [], parties: [], payments: [4] }[sec.key];
      sec.cols.forEach(([h], i) => head(start, sec.from + i, h));
      let k = start + 1;
      if (!items.length) {
        merge(k, sec.from, k, sec.to);
        cell(k, sec.from, sec.key === 'payments' ? 'No payment' : 'No transfer', { align: 'center' }).font = { ...XL_FONT, italic: true, color: { argb: 'FF808080' } };
        k += 1;
      }
      items.forEach((vals) => {
        vals.forEach((v, i) => cell(k, sec.from + i, v, {
          fmt: moneyCols.includes(i) ? XL_MONEY : dateCols.includes(i) ? XL_DATE : undefined,
          align: moneyCols.includes(i) ? 'right' : (sec.key === 'payments' && i === sec.cols.length - 1) || (sec.key === 'parties' && [1, 3].includes(i)) ? 'left' : 'center'
        }));
        k += 1;
      });
      if (hasTotal(sec)) {
        // Total line of the section
        merge(k, sec.from, k, sec.from + 1);
        cell(k, sec.from, 'Total', { bold: true, align: 'center' });
        ws.getCell(k, sec.from + 1).border = XL_BOX;
        if (sec.key === 'transfers') {
          const t = rec.transferTotal;
          [t.area.kanal, t.area.marla, t.area.sarsai, t.transferCharges, t.commission].forEach((v, i) => cell(k, sec.from + 2 + i, v, { bold: true, fmt: i >= 3 ? XL_MONEY : undefined, align: i >= 3 ? 'right' : 'center' }));
        } else {
          cell(k, sec.from + 2, rec.paymentTotal, { bold: true, fmt: XL_MONEY, align: 'right' });
          for (let c = sec.from + 3; c <= sec.to; c += 1) cell(k, c, '');
        }
        k += 1;
      }
      // Unused lines of the block: one blank merged line per row
      for (; k <= end; k += 1) { merge(k, sec.from, k, sec.to); ws.getCell(k, sec.from).border = XL_BOX; }
    });
    r = end + 1;
  });

  // Grand totals: 3 lines (5 with the documents count), like the report footer
  r += 1;
  const deals = new Set(rows.map((x) => String(x.dealNo ?? x._id))).size;
  const lines = {
    transfers: [
      `KMS: (${totals.transferArea.kanal} , ${totals.transferArea.marla} , ${totals.transferArea.sarsai})`,
      `Transfer Amount: ${money(totals.transferCharges)}`,
      `Commission Amount: ${money(totals.commission)}`,
      ...(totals.docs ? [
        `Inteqal No.: ${totals.docs.inteqalNo} / ${totals.docs.transfers}  ·  Registry No.: ${totals.docs.registryNo} / ${totals.docs.transfers}`,
        `Documents uploaded — Inteqal: ${totals.docs.inteqalFile}  ·  Registry: ${totals.docs.registryFile}`
      ] : [])
    ],
    parties: (() => {
      const all = rows.flatMap((x) => x.transfers);
      return [`Transfers: ${all.length}`, `Seller entered: ${all.filter((x) => x.sellerName).length}`, `Purchaser entered: ${all.filter((x) => x.purchaserName).length}`];
    })(),
    payments: [
      'Unapproved / Approved Amount - Reversed Amount',
      `${money(totals.unapproved)} / ${money(totals.approved)} - ${money(totals.reversed)}`,
      `Total Net Received Amount: ${money(totals.netReceived)}`
    ]
  };
  const footRows = Math.max(3, ...sections.map((sec) => lines[sec.key].length));
  const fEnd = r + footRows - 1;
  merge(r, 1, fEnd, 6);
  cell(r, 1, `Total (${deals} deal${deals === 1 ? '' : 's'}${rows.length !== deals ? `, ${rows.length} purchase records` : ''})`, { bold: true, align: 'center' });
  [[7, totals.area.kanal], [8, totals.area.marla], [9, totals.area.sarsai], [10, ''], [11, totals.purchaseAmount]].forEach(([c, v]) => {
    merge(r, c, fEnd, c);
    cell(r, c, v, { bold: true, fmt: c === 11 ? XL_MONEY : undefined, align: c === 11 ? 'right' : 'center' });
  });
  for (let k = r; k <= fEnd; k += 1) for (let c = 1; c <= LAND.length; c += 1) ws.getCell(k, c).border = XL_BOX;
  sections.forEach((sec) => {
    for (let k = 0; k < footRows; k += 1) {
      merge(r + k, sec.from, r + k, sec.to);
      cell(r + k, sec.from, lines[sec.key][k] || '', { bold: k < 3, align: 'center' });
    }
  });

  const buffer = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `Land_Purchase_Detail_${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

// ─── Filter popup ─────────────────────────────────────────────────────────────────────────────────

const FilterDialog = ({ open, value, options, loading, onClose, onRun, paper, onPaper }) => {
  const [f, setF] = useState(value);
  useEffect(() => { if (open) setF(value); }, [open, value]);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  // Deal and Land Purchase lists follow the chosen Moza(s) and Agent
  const purchases = useMemo(() => (options?.purchases || []).filter((p) => (!f.mozas.length || f.mozas.some((m) => String(m._id) === String(p.mozaId)))
    && (!f.agent || String(p.agentId) === String(f.agent))), [options, f.mozas, f.agent]);
  const dealOptions = useMemo(() => {
    const seen = new Set();
    return purchases.filter((p) => (seen.has(p.dealNo) ? false : seen.add(p.dealNo))).map((p) => ({ dealNo: p.dealNo, mozaName: p.mozaName }));
  }, [purchases]);

  const run = (mode) => {
    if (!f.showTransfer && !f.showParties && !f.showPayment) { toast.error('Tick at least one of Transfer, Seller & Purchaser or Payment'); return; }
    onRun(f, mode);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        Land Purchase Detail Report
        <IconButton size="small" onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {!options ? (
          <Box p={3} textAlign="center"><CircularProgress size={26} /></Box>
        ) : (
          <Box sx={{ bgcolor: 'grey.100', borderRadius: 1, p: 2 }}>
            <Grid container spacing={2}>
              <Grid item xs={6}><TextField fullWidth size="small" type="number" label="From Deal Range" value={f.dealFrom} onChange={set('dealFrom')} /></Grid>
              <Grid item xs={6}><TextField fullWidth size="small" type="number" label="To Deal Range" value={f.dealTo} onChange={set('dealTo')} /></Grid>
              <Grid item xs={6}><TextField fullWidth size="small" type="date" label="From" InputLabelProps={{ shrink: true }} value={f.from} onChange={set('from')} /></Grid>
              <Grid item xs={6}><TextField fullWidth size="small" type="date" label="To" InputLabelProps={{ shrink: true }} value={f.to} onChange={set('to')} /></Grid>
              <Grid item xs={6}>
                <Autocomplete
                  multiple size="small" disableCloseOnSelect limitTags={2}
                  options={options.mozas} value={f.mozas}
                  getOptionLabel={(m) => m.name} isOptionEqualToValue={(a, b) => String(a._id) === String(b._id)}
                  onChange={(_, v) => setF((p) => ({ ...p, mozas: v, deals: [], purchase: null }))}
                  renderInput={(params) => <TextField {...params} label="Select Moza" placeholder={f.mozas.length ? '' : 'All mozas'} />}
                />
              </Grid>
              <Grid item xs={6}>
                <FormControl fullWidth size="small">
                  <InputLabel>Select Agent</InputLabel>
                  <Select label="Select Agent" value={f.agent} onChange={(e) => setF((p) => ({ ...p, agent: e.target.value, deals: [], purchase: null }))}>
                    <MenuItem value="">All agents</MenuItem>
                    {options.agents.map((a) => <MenuItem key={a._id} value={a._id}>{a.name}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={6}>
                <Autocomplete
                  multiple size="small" disableCloseOnSelect limitTags={3}
                  options={dealOptions} value={f.deals}
                  getOptionLabel={(d) => `Deal ${d.dealNo}${d.mozaName ? ` · ${d.mozaName}` : ''}`}
                  isOptionEqualToValue={(a, b) => a.dealNo === b.dealNo}
                  onChange={(_, v) => setF((p) => ({ ...p, deals: v }))}
                  renderInput={(params) => <TextField {...params} label="Select Deal" placeholder={f.deals.length ? '' : 'All deals'} />}
                />
              </Grid>
              <Grid item xs={6}>
                <Autocomplete
                  size="small" options={purchases} value={f.purchase}
                  getOptionLabel={(p) => `${p.purchaseNo} · Deal ${p.dealNo}${p.sellerName ? ` · ${p.sellerName}` : ''}`}
                  isOptionEqualToValue={(a, b) => String(a._id) === String(b._id)}
                  onChange={(_, v) => setF((p) => ({ ...p, purchase: v }))}
                  renderInput={(params) => <TextField {...params} label="Select Land Purchase" />}
                />
              </Grid>
              <Grid item xs={12}>
                <FormControl fullWidth size="small">
                  <InputLabel>Inteqal / Registry</InputLabel>
                  <Select label="Inteqal / Registry" value={f.docs || ''}
                    onChange={(e) => setF((p) => ({ ...p, docs: e.target.value, showTransfer: e.target.value ? true : p.showTransfer }))}>
                    {DOC_OPTIONS.flatMap(([v, label]) => [
                      v === 'inteqal' && <ListSubheader key="h-no">By number entered</ListSubheader>,
                      v === 'inteqalFile' && <ListSubheader key="h-file">By document uploaded</ListSubheader>,
                      <MenuItem key={v || 'all'} value={v}>{label}</MenuItem>
                    ]).filter(Boolean)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12}>
                <Stack direction="row" gap={1} flexWrap="wrap">
                  {[['showTransfer', 'Transfer'], ['showParties', 'Seller & Purchaser'], ['showPayment', 'Payment']].map(([k, label]) => (
                    <FormControlLabel key={k} label={label}
                      control={<Checkbox checked={f[k]} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.checked }))} />} />
                  ))}
                </Stack>
              </Grid>
            </Grid>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Tooltip title="Paper size for printing (landscape). A3 prints the report larger.">
          <ToggleButtonGroup size="small" exclusive value={paper} onChange={(_, v) => onPaper(v)} sx={{ mr: 'auto', ml: 1 }}>
            <ToggleButton value="A4" sx={{ px: 1.5, fontWeight: 700 }}>A4</ToggleButton>
            <ToggleButton value="A3" sx={{ px: 1.5, fontWeight: 700 }}>A3</ToggleButton>
          </ToggleButtonGroup>
        </Tooltip>
        <Button onClick={onClose}>Close</Button>
        <Button variant="outlined" startIcon={loading === 'preview' ? <CircularProgress size={16} /> : <PreviewIcon />} disabled={!options || !!loading} onClick={() => run('preview')}>Preview</Button>
        <Button variant="contained" startIcon={loading === 'generate' ? <CircularProgress size={16} /> : <PrintIcon />} disabled={!options || !!loading} onClick={() => run('generate')}>Generate</Button>
      </DialogActions>
    </Dialog>
  );
};

// ─── Report card on the Reports page ──────────────────────────────────────────────────────────────

const LandPurchaseDetailReport = ({ autoOpen = true }) => {
  const [filterOpen, setFilterOpen] = useState(autoOpen);
  const [filters, setFilters] = useState(emptyFilters);
  const [options, setOptions] = useState(null);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null); // { html, data, filters }
  const [paper, setPaperState] = useState(() => {
    try { return window.localStorage.getItem('landPurchaseDetailPaper') === 'A3' ? 'A3' : 'A4'; } catch { return 'A4'; }
  });
  const setPaper = (v) => {
    if (!v) return;
    setPaperState(v);
    try { window.localStorage.setItem('landPurchaseDetailPaper', v); } catch { /* ignore */ }
  };

  useEffect(() => {
    api.get(`${BASE}/options`).then((r) => setOptions(r.data?.data || { mozas: [], agents: [], purchases: [] }))
      .catch(() => setError('Could not load the filter lists'));
  }, []);

  const run = async (f, mode) => {
    setLoading(mode);
    setError('');
    try {
      const res = await api.get(BASE, { params: paramsOf(f) });
      const data = res.data?.data;
      const html = buildLandPurchaseDetailHtml(data, f, { paper });
      setFilters(f);
      setFilterOpen(false);
      if (mode === 'generate') {
        const out = openPrintHtml(html);
        if (out && out.ok === false) toast.error(out.message);
      } else {
        setPreview({ html, data, filters: f });
      }
    } catch (e) {
      setError(e.response?.data?.message || 'Could not build the report');
    } finally {
      setLoading('');
    }
  };

  return (
    <>
      <Card variant="outlined" sx={{ borderRadius: 2 }}>
        <CardContent>
          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={2}>
            <Stack direction="row" gap={1.5} alignItems="flex-start">
              <ReportIcon color="primary" sx={{ mt: 0.25 }} />
              <Box>
                <Typography variant="h6" fontWeight={700}>Land Purchase Detail Report</Typography>
                <Typography variant="body2" color="text.secondary">
                  Each deal with its land purchase, transfers (intiqal / registry), seller &amp; purchaser and payments.
                  Filter by deal range, date, moza, agent, deal or land purchase.
                </Typography>
              </Box>
            </Stack>
            <Button variant="contained" startIcon={<FilterIcon />} onClick={() => setFilterOpen(true)}>Open filters</Button>
          </Stack>
          {error && <Alert severity="error" sx={{ mt: 2 }} onClose={() => setError('')}>{error}</Alert>}
        </CardContent>
      </Card>

      <FilterDialog open={filterOpen} value={filters} options={options} loading={loading}
        onClose={() => setFilterOpen(false)} onRun={run} paper={paper} onPaper={setPaper} />

      <Dialog open={Boolean(preview)} onClose={() => setPreview(null)} fullScreen>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
          <Typography variant="h6" sx={{ flex: 1 }}>Land Purchase Detail Report</Typography>
          <Tooltip title="Download Excel">
            <IconButton onClick={() => exportLandPurchaseDetailExcel(preview.data, preview.filters)} sx={{ border: 1, borderColor: 'divider', borderRadius: 1 }}>
              <Box component="img" alt="Excel" sx={{ width: 22, height: 22 }}
                src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='3' fill='%23107C41'/%3E%3Cpath d='M7 6h3l2 3.6L14 6h3l-3.5 6L17 18h-3l-2-3.6L10 18H7l3.5-6z' fill='white'/%3E%3C/svg%3E" />
            </IconButton>
          </Tooltip>
          <Button variant="outlined" startIcon={<FilterIcon />} onClick={() => { setPreview(null); setFilterOpen(true); }}>Filters</Button>
          <Tooltip title="Paper size for printing (landscape). A3 prints the report larger.">
            <ToggleButtonGroup size="small" exclusive value={paper} onChange={(_, v) => setPaper(v)}>
              <ToggleButton value="A4" sx={{ px: 1.5, fontWeight: 700 }}>A4</ToggleButton>
              <ToggleButton value="A3" sx={{ px: 1.5, fontWeight: 700 }}>A3</ToggleButton>
            </ToggleButtonGroup>
          </Tooltip>
          <Button variant="contained" startIcon={<PrintIcon />}
            onClick={() => {
              const out = openPrintHtml(buildLandPurchaseDetailHtml(preview.data, preview.filters, { paper }));
              if (out && out.ok === false) toast.error(out.message);
            }}>
            Print {paper}
          </Button>
          <IconButton onClick={() => setPreview(null)}><CloseIcon /></IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ p: 0, bgcolor: 'grey.200' }}>
          {preview && (
            <Box component="iframe" title="Land Purchase Detail Report" srcDoc={preview.html}
              sx={{ width: '100%', height: '100%', border: 0, bgcolor: 'background.paper', display: 'block' }} />
          )}
        </DialogContent>
        <DialogActions sx={{ py: 0.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1, pl: 1 }}>
            {preview ? `${preview.data.rows.length} deal(s)` : ''}
          </Typography>
          <Button onClick={() => setPreview(null)}>Close</Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

export default LandPurchaseDetailReport;
