import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, IconButton, Paper, Stack, TextField } from '@mui/material';
import {
  Clear as ClearIcon, FileDownload as LoadIcon, Print as PrintIcon, Search as SearchIcon, Settings as SettingsIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import SocietyDuesSettings from './SocietyDuesSettings';
import { printDuesSheet } from './societyDuesPrint';
import {
  BASES, COPIES, ERP_SUMMARY, NOTES, SIGNERS, TAX_STATUSES, calculate, emptySheet, liabilityRows, sheetOf, typeLabel, typesOf, withType
} from './societyDuesCalc';
import { fmtDateTime, fmtDay, fmtRupees } from './societyFormat';

const BASE = '/taj-residencia/society-management/dues';
const NAVY = '#2b4d77';
const rs = (n) => (Math.round(Number(n)) ? fmtRupees(n) : '-');

// The sheet is a paper form: the same colours in light and dark mode
const SHEET = {
  bgcolor: '#fff', color: '#111', colorScheme: 'light', p: 3, minWidth: 980, fontSize: 13, fontFamily: 'Arial, Helvetica, sans-serif',
  '& table': { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', mb: 1.5 },
  '& th, & td': { border: '1px solid #bbb', px: 1, py: 0, height: 28, textAlign: 'left', overflowWrap: 'break-word' },
  '& th': { bgcolor: '#dbe3f1', textAlign: 'center', fontWeight: 700 },
  '& th.bar': { bgcolor: NAVY, color: '#fff', textAlign: 'left' },
  '& td.num': { textAlign: 'right' },
  '& td.erp': { textAlign: 'right', color: '#2e7d32', fontWeight: 700 },
  '& td.in': { bgcolor: '#fff8dc', p: 0 },
  '& td.sum': { bgcolor: '#e2efda', fontWeight: 700 },
  '& td.none': { border: 0 },
  '& input, & select': {
    width: '100%', height: 27, border: 0, px: 1, bgcolor: 'transparent', color: '#1f4e8c', font: 'inherit', fontWeight: 700, boxSizing: 'border-box'
  },
  '& input.num': { textAlign: 'right' },
  '& input.erp': { color: '#2e7d32' },
  '& input:focus-visible, & select:focus-visible': { outline: `2px solid ${NAVY}`, outlineOffset: -2 }
};

/** An amount: with commas, and as typed while it is being edited */
function Amount({ value, onChange, label, erp }) {
  const [typed, setTyped] = useState(null);
  return (
    <input
      className={erp ? 'num erp' : 'num'}
      inputMode="decimal"
      aria-label={label}
      value={typed ?? Number(value).toLocaleString('en-PK', { maximumFractionDigits: 2 })}
      onFocus={(e) => { setTyped(value ? String(value) : ''); const el = e.target; setTimeout(() => el.select()); }}
      onBlur={() => setTyped(null)}
      onChange={(e) => {
        const next = e.target.value.replace(/,/g, '');
        if (!/^\d{0,12}(\.\d{0,2})?$/.test(next)) return;
        setTyped(next);
        onChange(Number(next) || 0);
      }}
    />
  );
}

const Choice = ({ value, onChange, label, options }) => (
  <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>
);
const plain = (list) => list.map((v) => ({ value: v, label: v }));

/** The Taj ERP's "Statement of Dues & Taxes Payable – Plot Transfer". Nothing is saved: it is filled in and printed. */
export default function SocietyDuesSheet({ active, orderNumber, onOrder }) {
  const [settings, setSettings] = useState(null);
  const [sheet, setSheet] = useState(() => emptySheet(null));
  const [erp, setErp] = useState(null);
  const [search, setSearch] = useState(orderNumber);
  const [choices, setChoices] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [editingRates, setEditingRates] = useState(false);
  const latest = useRef(0);
  const shown = useRef('');
  const activeRef = useRef(active);
  activeRef.current = active;

  const set = (change) => setSheet((s) => ({ ...s, ...change }));
  const setParty = (party, change) => setSheet((s) => ({ ...s, [party]: { ...s[party], ...change } }));

  useEffect(() => {
    api.get(`${BASE}/settings`).then((res) => {
      setSettings(res.data.data);
      setSheet((s) => ({ ...s, dcName: '', dcRate: res.data.data.defaultDcRate }));
    }).catch((err) => setError(err.response?.data?.message || 'Could not load the tax rates'));
  }, []);

  const load = useCallback(async (params) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError('');
    setChoices(null);
    try {
      const { data } = (await api.get(`${BASE}/sheet`, { params })).data;
      if (mine !== latest.current) return;
      if (data.choices) {
        setChoices(data.choices);
        return;
      }
      shown.current = String(data.order.orderNumber);
      setErp(data);
      setSheet(sheetOf(data, settings));
      setSearch(params.search || data.order.orderCode);
      if (activeRef.current) onOrder(data.order.orderNumber); // not while the list is being looked at
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the order');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [settings, onOrder]);
  const loadRef = useRef(load);
  loadRef.current = load;

  // An order in the address opens by itself, once the rates are here
  const ready = Boolean(settings);
  useEffect(() => {
    if (ready && orderNumber && orderNumber !== shown.current) loadRef.current({ order: orderNumber });
  }, [ready, orderNumber]);

  const submit = (e) => {
    e.preventDefault();
    if (search.trim()) load({ search: search.trim() });
  };
  const clear = () => {
    latest.current += 1; // an answer still on its way is no longer wanted
    shown.current = '';
    setLoading(false);
    setErp(null);
    setSheet(emptySheet(settings));
    setSearch('');
    setChoices(null);
    setError('');
    onOrder('');
  };
  const print = () => {
    const result = printDuesSheet({ sheet, erp, settings });
    setError(result && result.ok === false ? result.message : '');
  };

  const sums = calculate(sheet, erp, settings);
  const rows = liabilityRows(sheet, sums);
  const { order, detail } = erp || {};
  const differs = detail && Math.abs(sums.erp.due - detail.dues.payable) > 2;
  const dcOptions = [{ value: '', label: `Default (${settings?.defaultDcRate ?? '…'})` }, ...(settings?.dcRates || []).map((r) => ({ value: r.name, label: `${r.name} (${r.rate})` }))];

  const side = (title, list, totalTitle, total) => (
    <table>
      <colgroup><col style={{ width: '32%' }} /><col style={{ width: '44%' }} /><col style={{ width: '24%' }} /></colgroup>
      <thead>
        <tr><th className="bar" colSpan={3}>{title}</th></tr>
        <tr><th>Account Head</th><th>Sub Head</th><th>PKR</th></tr>
      </thead>
      <tbody>
        {list.flatMap(([head, lines]) => lines.map((l, i) => (
          <tr key={l.label}>
            {i === 0 ? <td rowSpan={lines.length}><b>{head}</b></td> : null}
            {l.labelKey ? (
              <td className="in">
                <Stack direction="row" alignItems="center" sx={{ pl: 1 }}>
                  {l.label}
                  <input value={sheet[l.labelKey]} maxLength={40} aria-label={`Others ${l.label} description`} onChange={(e) => set({ [l.labelKey]: e.target.value })} />
                </Stack>
              </td>
            ) : <td>{l.label}</td>}
            {l.key
              ? <td className="in"><Amount label={`${head}: ${l.label}`} erp={l.fromErp} value={sheet[l.key]} onChange={(v) => set({ [l.key]: v })} /></td>
              : <td className="num">{rs(l.value)}</td>}
          </tr>
        )))}
        <tr><td className="sum" colSpan={2}>{totalTitle}</td><td className="sum num">{rs(total)}</td></tr>
      </tbody>
    </table>
  );
  const partyRow = (title, party, search236k) => (
    <tr>
      <td><b>{title}</b></td>
      <td className="in">
        <Stack direction="row" alignItems="center">
          <input value={sheet[party].name} maxLength={120} placeholder={party === 'seller' ? 'Seller Name' : '(Purchaser name)'} aria-label={`${party} name`} onChange={(e) => setParty(party, { name: e.target.value })} />
          {search236k ? <IconButton size="small" aria-label="Find the purchaser" onClick={() => setPicking(true)} sx={{ color: '#333', p: 0.25 }}><SearchIcon sx={{ fontSize: 18 }} /></IconButton> : null}
        </Stack>
      </td>
      <td className="in"><input value={sheet[party].cnic} maxLength={60} placeholder="xxxxx-xxxxxxx-x" aria-label={`${party} CNIC or NTN`} onChange={(e) => setParty(party, { cnic: e.target.value })} /></td>
      <td className="in">{sheet.family
        ? <Box sx={{ px: 1, fontWeight: 700, color: '#1f4e8c' }}>Exempt</Box>
        : <Choice label={`${party} tax status`} value={sheet[party].status} options={TAX_STATUSES} onChange={(v) => setParty(party, { status: v })} />}</td>
      <td className="num">{sums[party].rate.toFixed(2)}%</td>
      <td className="num">{rs(sums[party].base)}</td>
      <td className="num"><b>{rs(sums[party].amount)}</b></td>
    </tr>
  );

  return (
    <Box>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} justifyContent="space-between">
          <Stack component="form" direction="row" spacing={1} onSubmit={submit} sx={{ width: { xs: '100%', sm: 'auto' } }}>
            <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Enter Order No., Form No., or Transfer No." inputProps={{ 'aria-label': 'Order, form or transfer number', maxLength: 50 }} sx={{ width: { xs: '100%', sm: 330 } }} />
            <Button type="submit" variant="contained" disabled={loading || !settings} startIcon={loading ? <CircularProgress size={14} /> : <LoadIcon />} sx={{ whiteSpace: 'nowrap' }}>Load SOD</Button>
          </Stack>
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
            <Button variant="outlined" color="inherit" startIcon={<SettingsIcon />} disabled={!settings} onClick={() => setEditingRates(true)}>Tax Rates &amp; DC Settings</Button>
            <Button variant="outlined" startIcon={<ClearIcon />} onClick={clear}>Clear</Button>
            <Button variant="contained" color="info" startIcon={<PrintIcon />} disabled={loading || !settings} onClick={print}>Print A4</Button>
          </Stack>
        </Stack>
      </Paper>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {choices ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          This number fits more than one order. Choose one:
          {choices.map((c) => (
            <Button key={c.orderNumber} size="small" sx={{ display: 'block', textTransform: 'none', textAlign: 'left' }} onClick={() => load({ order: String(c.orderNumber) })}>
              Order {c.orderCode} – {c.customerName || 'No name'} (found by {c.foundBy.toLowerCase()})
            </Button>
          ))}
        </Alert>
      ) : null}
      {settings && !settings.isSaved ? (
        <Alert severity="warning" sx={{ mb: 2 }}>The tax rates have not been confirmed yet. Open &quot;Tax Rates &amp; DC Settings&quot;, check them with Finance and press Save.</Alert>
      ) : null}
      {order && order.status.toUpperCase() !== 'POSTED' ? <Alert severity="warning" sx={{ mb: 2 }}>This order is &quot;{order.status || 'without status'}&quot;, not POSTED.</Alert> : null}
      {order?.removedFromTajAt ? <Alert severity="warning" sx={{ mb: 2 }}>This order is no longer in the Taj ERP.</Alert> : null}
      {erp?.stale ? <Alert severity="warning" sx={{ mb: 2 }}>The Taj ERP is not answering. The dues are from {fmtDateTime(detail.fetchedAt)} and may have changed.</Alert> : null}
      {erp?.detailError ? <Alert severity="error" sx={{ mb: 2 }}>The dues could not be read, so they are empty here. {erp.detailError}</Alert> : null}
      {erp?.feesError ? <Alert severity="warning" sx={{ mb: 2 }}>The transfer fees could not be read. {erp.feesError}</Alert> : null}
      {differs ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The Taj ERP says Rs {fmtRupees(sums.erp.due)} is due, but its installments add up to Rs {fmtRupees(detail.dues.payable)}. Check this order before giving out the statement.
        </Alert>
      ) : null}
      {erp && !sheet.area ? <Alert severity="info" sx={{ mb: 2 }}>The plot area is not clear from the size &quot;{order.plotSize}&quot;. Enter it in square feet.</Alert> : null}

      <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
        <Box sx={{ ...SHEET, opacity: loading ? 0.5 : 1 }}>
          <Box sx={{ textAlign: 'center', fontSize: 18, fontWeight: 700 }}>TAJ RESIDENCIA</Box>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ fontWeight: 700, borderBottom: `2px solid ${NAVY}`, pb: 1, mb: 1.5 }}>
            <span>STATEMENT OF DUES &amp; TAXES PAYABLE – PLOT TRANSFER</span>
            <Stack direction="row" alignItems="center" spacing={1}>
              <span>Copy:</span>
              <Box sx={{ bgcolor: '#fff8dc', border: '1px solid #bbb', width: 140 }}><Choice label="Copy" value={sheet.copy} options={plain(COPIES)} onChange={(v) => set({ copy: v })} /></Box>
            </Stack>
          </Stack>

          <table>
            <colgroup><col style={{ width: '17%' }} /><col style={{ width: '33%' }} /><col style={{ width: '17%' }} /><col style={{ width: '33%' }} /></colgroup>
            <tbody>
              <tr>
                <td><b>Transfer No.</b></td><td className="in"><input value={sheet.transferNo} maxLength={30} placeholder="(Auto / Manual)" aria-label="Transfer number" onChange={(e) => set({ transferNo: e.target.value })} /></td>
                <td><b>Issue Date</b></td><td className="in"><input type="date" value={sheet.issueDate} aria-label="Issue date" onChange={(e) => set({ issueDate: e.target.value })} /></td>
              </tr>
              <tr><td><b>Order No.</b></td><td>{order?.orderCode || '—'}</td><td><b>Expiry Date</b></td><td>{fmtDay(sums.expiryDate)}</td></tr>
              <tr>
                <td><b>Plot No. / Sector</b></td><td>{[order?.plotNumber, order?.block].filter(Boolean).join(' / ') || '—'}</td>
                <td><b>Plot Area (sq ft)</b></td><td className="in"><Amount label="Plot area in square feet" value={sheet.area} onChange={(v) => set({ area: v })} /></td>
              </tr>
              <tr>
                <td><b>Transfer Type</b></td><td className="in"><Choice label="Transfer type" value={sheet.transferType} options={typesOf(erp).map((t) => ({ value: t, label: typeLabel(t) }))} onChange={(v) => setSheet((s) => withType(s, v, erp))} /></td>
                <td><b>Family Transfer?</b></td><td className="in"><Choice label="Family transfer" value={sheet.family ? 'Yes' : 'No'} options={plain(['No', 'Yes'])} onChange={(v) => set({ family: v === 'Yes' })} /></td>
              </tr>
            </tbody>
          </table>

          <table>
            <thead>
              <tr><th className="bar" colSpan={7}>SUMMARY (AS PER ERP)</th></tr>
              <tr>{ERP_SUMMARY.map(([label]) => <th key={label}>{label}</th>)}</tr>
            </thead>
            <tbody><tr>{ERP_SUMMARY.map(([label, key]) => <td key={label} className="erp">{rs(sums.erp[key])}</td>)}</tr></tbody>
          </table>

          <table style={{ marginBottom: 6 }}>
            <colgroup><col style={{ width: '32%' }} /><col style={{ width: '18%' }} /><col style={{ width: '30%' }} /><col style={{ width: '20%' }} /></colgroup>
            <thead><tr><th className="bar" colSpan={4}>A. TAX STATUS, CONSTRUCTION VALUE &amp; TAX CALCULATION</th></tr></thead>
            <tbody>
              <tr>
                <td>Construction / Consideration Value (agreed price)</td><td className="in"><Amount label="Agreed price" value={sheet.agreed} onChange={(v) => set({ agreed: v })} /></td>
                <td>Value for Taxes based on</td><td className="in"><Choice label="Value for taxes based on" value={sheet.basis} options={plain(BASES)} onChange={(v) => set({ basis: v })} /></td>
              </tr>
              <tr>
                <td>DC Value (Plot Area × DC Rate)</td><td className="num">{rs(sums.dcValue)}</td>
                <td>FBR Value (if notified)</td><td className="in"><Amount label="FBR value" value={sheet.fbr} onChange={(v) => set({ fbr: v })} /></td>
              </tr>
              <tr>
                <td>Seller&apos;s Ownership Date</td><td className="in"><input type="date" value={sheet.ownershipDate} aria-label="Seller's ownership date" onChange={(e) => set({ ownershipDate: e.target.value })} /></td>
                <td>DC Rate per sq ft</td>
                <td className="in">
                  <Stack direction="row">
                    <Choice label="DC rate" value={sheet.dcName} options={dcOptions} onChange={(v) => set({ dcName: v, dcRate: v ? settings.dcRates.find((r) => r.name === v).rate : settings.defaultDcRate })} />
                    <Amount label="DC rate per square foot" value={sheet.dcRate} onChange={(v) => set({ dcRate: v })} />
                  </Stack>
                </td>
              </tr>
              <tr><td className="none" colSpan={2} aria-hidden="true" /><td><b>Value for Taxes (as per basis selected above)</b></td><td className="num"><b>{rs(sums.taxValue)}</b></td></tr>
            </tbody>
          </table>
          <table>
            <colgroup><col style={{ width: '17%' }} /><col style={{ width: '23%' }} /><col style={{ width: '16%' }} /><col style={{ width: '11%' }} /><col style={{ width: '8%' }} /><col style={{ width: '12%' }} /><col style={{ width: '13%' }} /></colgroup>
            <thead><tr>{['Party / Section', 'Name', 'CNIC / NTN', 'Tax Status', 'Rate', 'Tax Base (PKR)', 'Tax Amount (PKR)'].map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {partyRow('Seller – u/s 236C', 'seller')}
              {partyRow('Purchaser – u/s 236K', 'purchaser', true)}
              <tr><td colSpan={7}><i>Remark: {sums.remark}</i></td></tr>
            </tbody>
          </table>

          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, alignItems: 'start' }}>
            {side("B. SELLER'S LIABILITY", rows.seller, 'TOTAL PAYABLE BY SELLER', sums.sellerTotal)}
            <Box sx={{ mb: 1.5 }}>
              {side("C. PURCHASER'S LIABILITY", rows.purchaser, 'TOTAL PAYABLE BY PURCHASER', sums.purchaserTotal)}
              <Stack direction="row" justifyContent="space-between" sx={{ fontStyle: 'italic', color: '#555' }}>
                <span>Not Yet Due (Total Receivable – Due Installments) – for information</span><span>{rs(sums.notDue)}</span>
              </Stack>
              <Box sx={{ fontStyle: 'italic', color: '#555', fontSize: 11.5, mt: 0.5 }}>Grey italic lines are shown for information only and are not added to the totals.</Box>
            </Box>
          </Box>

          <table>
            <thead><tr><th className="bar" colSpan={4}>D. SUMMARY</th></tr></thead>
            <tbody><tr><td><b>Seller&apos;s Liability</b></td><td className="num"><b>{rs(sums.sellerTotal)}</b></td><td><b>Purchaser&apos;s Liability</b></td><td className="num"><b>{rs(sums.purchaserTotal)}</b></td></tr></tbody>
          </table>
          <Box sx={{ fontSize: 11.5, lineHeight: 1.5 }}><b>Notes:</b>{NOTES.map((n, i) => <div key={n}>{i + 1}. {n}</div>)}</Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, mt: 6, textAlign: 'center', fontWeight: 700, fontSize: 12 }}>
            {SIGNERS.map((s) => <Box key={s} sx={{ borderTop: '1px solid #111', pt: 0.5 }}>{s}</Box>)}
          </Box>
        </Box>
      </Paper>

      {picking ? (
        <SocietyCustomerPicker title="Find the purchaser" onClose={() => setPicking(false)} onPick={({ name, cnic }) => { setParty('purchaser', { name, cnic }); setPicking(false); }} />
      ) : null}
      {editingRates ? (
        <SocietyDuesSettings
          settings={settings}
          onClose={() => setEditingRates(false)}
          onSaved={(saved) => { setSettings(saved); set({ dcName: '', dcRate: saved.defaultDcRate }); setEditingRates(false); }}
        />
      ) : null}
    </Box>
  );
}
