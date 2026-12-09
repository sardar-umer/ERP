import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, FormControlLabel, LinearProgress, List, ListItemButton, ListItemText, ListSubheader, Paper, Stack, Switch,
  Table, TableBody, TableCell, TableHead, TableRow, TableSortLabel, TextField, Typography
} from '@mui/material';
import { Download as DownloadIcon, Print as PrintIcon, LibraryBooks as AllIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { PageHead, Pill, fd, nf, todayInput, usePaged } from './workshopUi';
import { brandPrintHtml } from '../../../utils/tovusPrintBrand';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const PERIODS = [
  ['This month', () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), todayInput()]; }],
  ['Last month', () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), ymd(new Date(d.getFullYear(), d.getMonth(), 0))]; }],
  ['Last 3 months', () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() - 2, 1)), todayInput()]; }],
  ['This year', () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), 0, 1)), todayInput()]; }]
];
const STATE_PILL = (row, v) => <Pill state={row._state || 'none'}>{v || '—'}</Pill>;
const cellText = (c, v) => {
  if (v === null || v === undefined || v === '') return c.t === 'money' || c.t === 'num' ? '' : '—';
  if (c.t === 'date') return fd(v);
  if (c.t === 'money') return nf(Math.round(v));
  if (c.t === 'num') return typeof v === 'number' ? (Number.isInteger(v) ? nf(v) : v.toLocaleString('en-PK', { maximumFractionDigits: 2 })) : v;
  return String(v);
};
const xlsValue = (c, v) => (c.t === 'date' && v ? fd(v) : v ?? '');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const sheetName = (t) => t.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);

/** Workshop → Reports: every workshop report on one page, with Excel export and A4 print. */
export default function WorkshopReports() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const key = params.get('r') || 'fleet';
  const [list, setList] = useState(null);
  const [[from, to], setRange] = useState(PERIODS[0][1]());
  const [all, setAll] = useState(false);
  const [rep, setRep] = useState(null);
  const [error, setError] = useState('');
  const [sort, setSort] = useState(null);
  const [busyAll, setBusyAll] = useState(false);

  useEffect(() => { workshopApi.reports().then((r) => setList(r.data)).catch((e) => setError(errMsg(e))); }, []);
  const load = useCallback(() => {
    setRep(null); setError(''); setSort(null);
    workshopApi.report(key, { from, to, all: all ? 1 : undefined }).then((r) => setRep(r.data)).catch((e) => setError(errMsg(e)));
  }, [key, from, to, all]);
  useEffect(() => { load(); }, [load]);

  const def = (list || []).find((r) => r.key === key);
  const groups = [...new Set((list || []).map((r) => r.group))];
  const rows = rep ? (sort ? [...rep.rows].sort((a, b) => {
    const x = a[sort.k]; const y = b[sort.k];
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true });
    return sort.dir === 'asc' ? c : -c;
  }) : rep.rows) : [];
  const [pageRows, pageRowsPager] = usePaged(rows);
  const period = rep?.dated ? `${fd(rep.from)} to ${fd(rep.to)}` : `as on ${fd(new Date())}`;

  const toSheet = (r) => {
    const data = r.rows.map((row) => Object.fromEntries(r.columns.map((c) => [c.l, xlsValue(c, row[c.k])])));
    if (r.totals && Object.keys(r.totals).length) data.push(Object.fromEntries(r.columns.map((c, i) => [c.l, r.totals[c.k] ?? (i === 0 ? 'Total' : '')])));
    const ws = XLSX.utils.aoa_to_sheet([[r.title], [r.dated ? `${r.from} to ${r.to}` : `As on ${todayInput()}`], []]);
    XLSX.utils.sheet_add_json(ws, data, { origin: 'A4' });
    ws['!cols'] = r.columns.map((c) => ({ wch: Math.min(45, Math.max(c.l.length, ...r.rows.slice(0, 200).map((x) => String(xlsValue(c, x[c.k])).length)) + 2) }));
    return ws;
  };
  const exportOne = () => {
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, toSheet(rep), sheetName(rep.title));
    XLSX.writeFile(wb, `workshop-${rep.key}-${rep.dated ? `${rep.from}-to-${rep.to}` : todayInput()}.xlsx`);
  };
  const exportAll = async () => {
    setBusyAll(true); setError('');
    try {
      const wb = XLSX.utils.book_new();
      for (const r of list) {
        const x = await workshopApi.report(r.key, { from, to });
        XLSX.utils.book_append_sheet(wb, toSheet(x.data), sheetName(x.data.title));
      }
      XLSX.writeFile(wb, `workshop-all-reports-${from}-to-${to}.xlsx`);
    } catch (e) { setError(errMsg(e)); } finally { setBusyAll(false); }
  };
  const print = () => {
    const win = window.open('', '_blank'); if (!win) return;
    const cols = rep.columns;
    const fs = cols.length > 11 ? 8 : cols.length > 8 ? 9 : 10.5;
    const head = cols.map((c) => `<th class="${c.t === 'num' || c.t === 'money' ? 'n' : ''}">${esc(c.l)}</th>`).join('');
    const body = rows.map((r) => `<tr>${cols.map((c) => `<td class="${c.t === 'num' || c.t === 'money' ? 'n' : ''}">${esc(cellText(c, r[c.k]))}</td>`).join('')}</tr>`).join('');
    const tot = rep.totals && Object.keys(rep.totals).length ? `<tr class="t">${cols.map((c, i) => `<td class="${c.t === 'num' || c.t === 'money' ? 'n' : ''}">${esc(rep.totals[c.k] !== undefined ? cellText(c, rep.totals[c.k]) || rep.totals[c.k] : i === 0 ? 'Total' : '')}</td>`).join('')}</tr>` : '';
    win.document.write(brandPrintHtml(`<!DOCTYPE html><html><head><title>${esc(rep.title)}</title><style>
      body{font:${fs}px Arial,sans-serif;color:#111} h2{margin:0 0 2px;font-size:15px} .sub{color:#555;margin-bottom:8px}
      table{width:100%;border-collapse:collapse;table-layout:auto} th,td{border:1px solid #999;padding:3px 4px;text-align:left;vertical-align:top;word-break:break-word}
      th{background:#eee} .n{text-align:right;white-space:nowrap} tr.t td{font-weight:bold;background:#f5f5f5} thead{display:table-header-group} tr{page-break-inside:avoid}
      .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:30px;margin-top:36px}.sig div{border-top:1px solid #333;padding-top:4px;text-align:center}
    </style></head><body>
      <h2>${esc(rep.title)}</h2><div class="sub">Transport Department · Workshop · ${esc(period)} · ${rows.length} row(s)</div>
      <table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${cols.length}">No records.</td></tr>`}${tot}</tbody></table>
      <div class="sig"><div>Prepared by</div><div>Transport Manager</div><div>Admin</div></div>
    </body></html>`, { title: rep.title, docRef: `WS-RPT-${rep.key.toUpperCase()}-${rep.dated ? rep.to : todayInput()}` }));
    win.document.close();
    setTimeout(() => { win.focus(); win.print(); }, 600);
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead title="Reports" sub="Fleet, workshop, store, fuel, generator, scrap and tracker reports. Pick a report and a period; export to Excel or print on A4."
        actions={<Button startIcon={<AllIcon />} onClick={exportAll} disabled={!list || busyAll}>{busyAll ? 'Preparing…' : 'Excel — all reports'}</Button>} />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: '240px minmax(0, 1fr)' }, gap: 2, alignItems: 'start' }}>
        <Paper variant="outlined" sx={{ position: { md: 'sticky' }, top: 80 }}>
          {!list ? <LinearProgress /> : (
            <List dense disablePadding>
              {groups.map((g) => (
                <React.Fragment key={g}>
                  <ListSubheader sx={{ lineHeight: '30px', fontWeight: 800 }}>{g}</ListSubheader>
                  {list.filter((r) => r.group === g).map((r) => (
                    <ListItemButton key={r.key} selected={r.key === key} onClick={() => setParams({ r: r.key })} sx={{ pl: 3 }}>
                      <ListItemText primary={r.title} primaryTypographyProps={{ fontSize: 14 }} />
                    </ListItemButton>
                  ))}
                </React.Fragment>
              ))}
            </List>
          )}
        </Paper>
        <Paper variant="outlined" sx={{ minWidth: 0 }}>
          <Stack direction="column" gap={1.5} sx={{ p: 2, borderBottom: 1, borderColor: 'divider' }}>
            <Box>
              <Typography variant="h6" fontWeight={800}>{def?.title || '…'}</Typography>
              <Typography variant="body2" color="text.secondary">{def?.sub}</Typography>
            </Box>
            <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
              {def?.dated && <>
                {PERIODS.map(([l, fn]) => { const [a, b] = fn(); return <Chip key={l} size="small" label={l} color={a === from && b === to ? 'primary' : 'default'} onClick={() => setRange([a, b])} />; })}
                <TextField type="date" size="small" label="From" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setRange([e.target.value, to])} />
                <TextField type="date" size="small" label="To" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setRange([from, e.target.value])} />
              </>}
              {key === 'service' && <FormControlLabel control={<Switch size="small" checked={all} onChange={(e) => setAll(e.target.checked)} />} label="All items" />}
              <Button size="small" startIcon={<DownloadIcon />} onClick={exportOne} disabled={!rep}>Excel</Button>
              <Button size="small" variant="contained" startIcon={<PrintIcon />} onClick={print} disabled={!rep}>Print</Button>
            </Stack>
          </Stack>
          {!rep ? (!error && <LinearProgress />) : (
            <Box sx={{ overflowX: 'auto', maxHeight: '70vh' }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    {rep.columns.map((c) => (
                      <TableCell key={c.k} align={c.t === 'num' || c.t === 'money' ? 'right' : 'left'} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                        <TableSortLabel active={sort?.k === c.k} direction={sort?.k === c.k ? sort.dir : 'asc'} onClick={() => setSort({ k: c.k, dir: sort?.k === c.k && sort.dir === 'asc' ? 'desc' : 'asc' })}>{c.l}</TableSortLabel>
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageRows.map((r, i) => (
                    <TableRow key={i} hover sx={{ cursor: r._link ? 'pointer' : 'default' }} onClick={() => r._link && navigate(r._link)}>
                      {rep.columns.map((c) => (
                        <TableCell key={c.k} align={c.t === 'num' || c.t === 'money' ? 'right' : 'left'}>{c.t === 'state' ? STATE_PILL(r, cellText(c, r[c.k])) : cellText(c, r[c.k])}</TableCell>
                      ))}
                    </TableRow>
                  ))}
                  {!rows.length && <TableRow><TableCell colSpan={rep.columns.length}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No records {rep.dated ? 'in this period' : ''}.</Typography></TableCell></TableRow>}
                  {rows.length > 0 && rep.totals && Object.keys(rep.totals).length > 0 && (
                    <TableRow sx={{ '& td': { fontWeight: 800, bgcolor: 'grey.100', position: 'sticky', bottom: 0 } }}>
                      {rep.columns.map((c, i) => <TableCell key={c.k} align={c.t === 'num' || c.t === 'money' ? 'right' : 'left'}>{rep.totals[c.k] !== undefined ? (typeof rep.totals[c.k] === 'number' ? cellText(c, rep.totals[c.k]) : rep.totals[c.k]) : i === 0 ? 'Total' : ''}</TableCell>)}
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Box>
          )}
          {rep && pageRowsPager}
          {rep && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', p: 1.5 }}>{period} · {rows.length} row(s) · click a column to sort, a row to open it</Typography>}
        </Paper>
      </Box>
    </Box>
  );
}
