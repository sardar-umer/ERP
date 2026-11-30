import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Card, CardContent, Checkbox, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, FormControl, FormControlLabel, Grid, IconButton, InputLabel, MenuItem, Select,
  Stack, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Close as CloseIcon, Description as ReportIcon, FilterAlt as FilterIcon, Print as PrintIcon,
  Visibility as PreviewIcon
} from '@mui/icons-material';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { openPrintHtml } from '../../utils/employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from '../../utils/tovusPrintBrand';

/**
 * Land Acquisition → Reports → Land Purchase Detail Report.
 * Filters (deal range, dates, moza, agent, deal, land purchase; which blocks to show) → one row per deal:
 * the purchase, its transfers (intiqal / registry), installments and payment vouchers.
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
  showTransfer: true, showInstallment: false, showPayment: true
});
const paramsOf = (f) => ({
  dealFrom: f.dealFrom || undefined,
  dealTo: f.dealTo || undefined,
  from: f.from || undefined,
  to: f.to || undefined,
  mozas: f.mozas.length ? f.mozas.map((m) => m._id).join(',') : undefined,
  agent: f.agent || undefined,
  deals: f.deals.length ? f.deals.map((d) => d.dealNo).join(',') : undefined,
  purchase: f.purchase?._id || undefined
});

// ─── Report HTML (Preview shows it in a frame; Generate prints it) ───────────────────────────────

const transfersCell = (r) => {
  if (!r.transfers.length) return '<div class="none">No transfer</div>';
  const t = r.transferTotal;
  return `<table class="sub">
    <tr><th>Inteqal No.</th><th>Registry No.</th><th>Kanal</th><th>Marla</th><th>Sarsai</th><th>Transfer Charges</th><th>Commission Charges</th></tr>
    ${r.transfers.map((x) => `<tr><td>${esc(x.intiqalNo)}</td><td>${esc(x.registryNo)}</td><td class="c">${x.area.kanal}</td><td class="c">${x.area.marla}</td><td class="c">${x.area.sarsai}</td><td class="r">${money(x.transferCharges)}</td><td class="r">${money(x.commission)}</td></tr>`).join('')}
    <tr class="tot"><td colspan="2" class="c">Total</td><td class="c">${t.area.kanal}</td><td class="c">${t.area.marla}</td><td class="c">${t.area.sarsai}</td><td class="r">${money(t.transferCharges)}</td><td class="r">${money(t.commission)}</td></tr>
  </table>`;
};
const installmentsCell = (r) => {
  if (!r.installments.length) return '<div class="none">No installment</div>';
  const amt = r.installments.reduce((s, i) => s + i.amount, 0);
  const paid = r.installments.reduce((s, i) => s + i.paidAmount, 0);
  return `<table class="sub">
    <tr><th>Description</th><th>Amount</th><th>Paid</th><th>Due Date</th><th>Status</th></tr>
    ${r.installments.map((i) => `<tr><td>${esc(i.description)}</td><td class="r">${money(i.amount)}</td><td class="r">${money(i.paidAmount)}</td><td class="c">${day(i.dueDate)}</td><td class="c">${esc(i.status)}</td></tr>`).join('')}
    <tr class="tot"><td class="c">Total</td><td class="r">${money(amt)}</td><td class="r">${money(paid)}</td><td colspan="2"></td></tr>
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

export const buildLandPurchaseDetailHtml = (data, f) => {
  const { rows, totals, agentName } = data;
  const t = totals;
  const blocks = [
    f.showTransfer && { title: 'Transfers', cell: transfersCell },
    f.showInstallment && { title: 'Installments', cell: installmentsCell },
    f.showPayment && { title: 'Payments', cell: paymentsCell }
  ].filter(Boolean);
  const footerOf = {
    Transfers: `<b>KMS: (${t.transferArea.kanal} , ${t.transferArea.marla} , ${t.transferArea.sarsai})</b><br/><b>Transfer Amount: ${money(t.transferCharges)}</b><br/><b>Commission Amount: ${money(t.commission)}</b>`,
    Installments: `<b>Installments: ${money(rows.reduce((s, r) => s + r.installments.reduce((a, i) => a + i.amount, 0), 0))}</b><br/><b>Paid: ${money(rows.reduce((s, r) => s + r.installments.reduce((a, i) => a + i.paidAmount, 0), 0))}</b>`,
    Payments: `<b>Unapproved / Approved Amount - Reversed Amount</b><br/><b>${money(t.unapproved)} / ${money(t.approved)} - ${money(t.reversed)}</b><br/><b>Total Net Received Amount: ${money(t.netReceived)}</b>`
  };

  // Portrait A4: each deal = its land row, with its Transfers / Installments / Payments underneath
  const blockHtml = (r) => blocks.map((b) => `<div class="block ${b.title.toLowerCase()}"><div class="bt">${b.title}</div>${b.cell(r)}</div>`).join('');
  const body = rows.map((r, i) => `<tbody class="deal">
    <tr class="land">
      <td class="c">${i + 1}</td><td class="c nw">${day(r.date)}</td><td class="c">${r.dealNo}</td><td>${esc(r.sellerName)}</td>
      <td class="c">${esc(r.moza)}</td><td class="c">${esc(r.khasra)}</td><td class="c">${r.area.kanal}</td><td class="c">${r.area.marla}</td>
      <td class="c">${r.area.sarsai}</td><td class="r">${money(r.ratePerKanal)}</td><td class="r">${money(r.amount)}</td>
    </tr>
    ${blocks.length ? `<tr><td colspan="11" class="blkrow"><div class="blocks">${blockHtml(r)}</div></td></tr>` : ''}
  </tbody>`).join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8" /><title>Land Purchase Detail Report</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: Calibri, Arial, Helvetica, sans-serif; color: #111; font-size: 12.5px; }
  ${tovusPrintCss({ pageSize: 'A4', footerSpaceMm: 36 })}
  .bar { display: flex; justify-content: space-between; font-weight: 700; font-size: 13px; margin: 6px 0 4px; }
  table.rep { width: 100%; border-collapse: collapse; }
  table.rep > thead > tr > th, table.rep > tbody > tr > td { border: 1px solid #333; padding: 3px 4px; vertical-align: middle; }
  table.rep th { background: #e6e6e6; font-weight: 700; text-align: center; }
  table.rep tr.land td { background: #fafafa; font-weight: 600; }
  table.rep td.blkrow { padding: 4px 4px 6px; }
  tbody.deal { page-break-inside: avoid; break-inside: avoid; }
  .blocks { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; }
  /* Full width each (Transfers, then Payments) so the text prints at full size on portrait */
  .block { flex: 1 1 100%; min-width: 0; }
  .bt { font-weight: 700; font-size: 12px; color: #10546c; margin: 0 0 2px; }
  table.sub { width: 100%; border-collapse: collapse; }
  table.sub th, table.sub td { border: 1px solid #555; padding: 2px 3px; font-size: 11.5px; }
  table.sub th { background: #f2f2f2; }
  table.sub tr.tot td { font-weight: 700; }
  table.sub tr.rev td { color: #b91c1c; text-decoration: line-through; }
  .payee { min-width: 120px; }
  .nw { white-space: nowrap; }
  .tag { font-size: 9px; font-weight: 700; color: #b45309; text-decoration: none; }
  .none { color: #888; text-align: center; padding: 4px; font-style: italic; border: 1px dashed #ccc; }
  .c { text-align: center; } .r { text-align: right; white-space: nowrap; }
  table.rep tr.grand td { background: #e6e6e6; font-weight: 700; text-align: center; }
  .gfoot { display: flex; flex-wrap: wrap; gap: 6px; }
  .gfoot > div { flex: 1 1 200px; border: 1px solid #999; background: #fff; padding: 4px; line-height: 1.5; }
</style></head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: 'Land Purchase Detail Report' })}
  <div class="bar"><span>Agent: ${esc(agentName || 'All agents')}</span><span>Date: ${day(new Date())}</span></div>
  <table class="rep">
    <thead>
      <tr><th rowspan="2">#</th><th colspan="10">Land Purchase</th></tr>
      <tr><th>Date</th><th>Deal No</th><th>Seller Name</th><th>Moza</th><th>Khasra</th><th>Kanal</th><th>Marla</th><th>Sarsai</th><th>Rate / Kanal</th><th>Land Purchase</th></tr>
    </thead>
    ${body || '<tbody><tr><td colspan="11" class="c">No land purchase matches these filters</td></tr></tbody>'}
    <tbody class="deal">
      <tr class="grand">
        <td colspan="6">Total (${rows.length} deal${rows.length === 1 ? '' : 's'})</td><td>${t.area.kanal}</td><td>${t.area.marla}</td><td>${t.area.sarsai}</td><td></td><td class="r">${money(t.purchaseAmount)}</td>
      </tr>
      ${blocks.length ? `<tr class="grand"><td colspan="11"><div class="gfoot">${blocks.map((b) => `<div>${footerOf[b.title]}</div>`).join('')}</div></td></tr>` : ''}
    </tbody>
  </table>
  </div>
  ${tovusPrintFooterHtml({ docRef: 'Land Purchase Detail Report' })}
  ${tovusFitScript({ pageWidthMm: 210, pageHeightMm: 100000, bottomMm: 36, minScale: 0.5 })}
</body></html>`;
};

// ─── Excel: one sheet, one block of rows per deal ─────────────────────────────────────────────────

export const exportLandPurchaseDetailExcel = (data, f) => {
  const { rows, totals, agentName } = data;
  const tCols = f.showTransfer ? ['Inteqal No.', 'Registry No.', 'T. Kanal', 'T. Marla', 'T. Sarsai', 'Transfer Charges', 'Commission Charges'] : [];
  const iCols = f.showInstallment ? ['Installment', 'Inst. Amount', 'Inst. Paid', 'Due Date', 'Inst. Status'] : [];
  const pCols = f.showPayment ? ['Ref No.', 'Description', 'Amount Paid', 'Cheque No.', 'Cheque Date', 'Payee Name', 'Voucher Status'] : [];
  const landCols = ['#', 'Date', 'Deal No', 'Seller Name', 'Moza', 'Khasra', 'Kanal', 'Marla', 'Sarsai', 'Rate / Kanal', 'Land Purchase'];
  const aoa = [
    ['LAND PURCHASE DETAIL REPORT'],
    [`Agent: ${agentName || 'All agents'}`, '', '', '', '', '', '', '', '', '', `Date: ${day(new Date())}`],
    [],
    [...landCols, ...tCols, ...iCols, ...pCols]
  ];
  const merges = [];
  rows.forEach((r, idx) => {
    const n = Math.max(1, f.showTransfer ? r.transfers.length : 0, f.showInstallment ? r.installments.length : 0, f.showPayment ? r.payments.length : 0);
    const start = aoa.length;
    for (let k = 0; k < n; k += 1) {
      const land = k === 0
        ? [idx + 1, day(r.date), r.dealNo, r.sellerName, r.moza, r.khasra, r.area.kanal, r.area.marla, r.area.sarsai, r.ratePerKanal, r.amount]
        : Array(landCols.length).fill('');
      const tr = r.transfers[k];
      const ins = r.installments[k];
      const p = r.payments[k];
      aoa.push([
        ...land,
        ...(f.showTransfer ? (tr ? [tr.intiqalNo, tr.registryNo, tr.area.kanal, tr.area.marla, tr.area.sarsai, tr.transferCharges, tr.commission] : Array(7).fill('')) : []),
        ...(f.showInstallment ? (ins ? [ins.description, ins.amount, ins.paidAmount, day(ins.dueDate), ins.status] : Array(5).fill('')) : []),
        ...(f.showPayment ? (p ? [p.refNo, p.description, p.amount, p.chequeNo, day(p.chequeDate), p.payee, STATE_LABEL[p.state] || 'Approved'] : Array(7).fill('')) : [])
      ]);
    }
    if (n > 1) for (let c = 0; c < landCols.length; c += 1) merges.push({ s: { r: start, c }, e: { r: start + n - 1, c } });
  });
  aoa.push([]);
  aoa.push(['Total', '', '', '', '', '', totals.area.kanal, totals.area.marla, totals.area.sarsai, '', totals.purchaseAmount]);
  if (f.showTransfer) aoa.push([`Transferred KMS: (${totals.transferArea.kanal}, ${totals.transferArea.marla}, ${totals.transferArea.sarsai})`, '', '', '', '', '', '', '', '', 'Transfer Amount', totals.transferCharges, 'Commission Amount', totals.commission]);
  if (f.showPayment) aoa.push(['Unapproved', totals.unapproved, 'Approved', totals.approved, 'Reversed', totals.reversed, 'Total Net Received', totals.netReceived]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = merges;
  ws['!cols'] = aoa[3].map((h) => ({ wch: /Payee|Seller|Khasra/.test(h) ? 40 : Math.max(10, String(h).length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Land Purchase Detail');
  XLSX.writeFile(wb, `Land_Purchase_Detail_${new Date().toISOString().slice(0, 10)}.xlsx`);
};

// ─── Filter popup ─────────────────────────────────────────────────────────────────────────────────

const FilterDialog = ({ open, value, options, loading, onClose, onRun }) => {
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
    if (!f.showTransfer && !f.showInstallment && !f.showPayment) { toast.error('Tick at least one of Transfer, Installment or Payment'); return; }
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
                <Stack direction="row" gap={1} flexWrap="wrap">
                  {[['showTransfer', 'Transfer'], ['showInstallment', 'Installment'], ['showPayment', 'Payment']].map(([k, label]) => (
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
      const html = buildLandPurchaseDetailHtml(data, f);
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
                  Each deal with its land purchase, transfers (intiqal / registry), installments and payments.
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
        onClose={() => setFilterOpen(false)} onRun={run} />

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
          <Button variant="contained" startIcon={<PrintIcon />} onClick={() => openPrintHtml(preview.html)}>Print</Button>
          <IconButton onClick={() => setPreview(null)}><CloseIcon /></IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ p: 0, bgcolor: 'grey.200' }}>
          {preview && (
            <Box component="iframe" title="Land Purchase Detail Report" srcDoc={preview.html}
              sx={{ width: '100%', height: '100%', border: 0, bgcolor: '#fff', display: 'block' }} />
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
