import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Collapse, Grid, IconButton, LinearProgress, Link, MenuItem, Paper, Stack,
  Tab, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import { ExpandLess as CloseIcon, ExpandMore as OpenIcon, FileDownload as ExportIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';

const BASE = '/taj-residencia/society-management/records';
const fmt = (n) => (Number(n) || 0).toLocaleString('en-PK');
const LINE_LABELS = {
  customer: 'Customer', name: 'Name', order: 'Order', toOrder: 'To order', plot: 'Plot', sector: 'Sector', size: 'Size', salePrice: 'Sale price',
  downPayment: 'Down payment', paid: 'Paid', deduction: 'Deduction', percent: '%', amount: 'Amount', deleted: 'Deleted'
};
const MONEY = ['salePrice', 'downPayment', 'paid', 'deduction', 'amount'];
// A calendar day is stored as UTC midnight, everything else with its time
const isDay = (d) => /T00:00:00\.000Z$/.test(d || '');
const when = (d) => (isDay(d) ? fmtDay(d) : fmtDateTime(d));

/** Waits until typing stops */
const useSettled = (value, ms = 400) => {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
};

/** Loads `url` whenever its parameters change; an older answer never replaces a newer one */
const useList = (url, params, skip) => {
  const [state, setState] = useState({ data: null, loading: false, error: '' });
  const latest = useRef(0);
  const key = JSON.stringify(params);
  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    if (skip) { setState({ data: null, loading: false, error: '' }); return; }
    setState((s) => ({ ...s, loading: true }));
    try {
      const res = await api.get(url, { params: JSON.parse(key) });
      if (mine === latest.current) setState({ data: res.data?.data || null, loading: false, error: '' });
    } catch (err) {
      if (mine === latest.current) setState({ data: null, loading: false, error: err.response?.data?.message || 'Could not load the records' });
    }
  }, [url, key, skip]);
  useEffect(() => { load(); }, [load]);
  return state;
};

const Orders = ({ orders }) => (orders?.length ? (
  <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.75}>
    {orders.map((o) => (
      <Link key={o} component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${encodeURIComponent(o)}`} fontWeight={600} underline="hover">{o}</Link>
    ))}
  </Stack>
) : '—');

function Lines({ lines }) {
  const keys = Object.keys(LINE_LABELS).filter((k) => lines.some((l) => l[k] !== undefined));
  return (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow>{keys.map((k) => <TableCell key={k} align={MONEY.includes(k) ? 'right' : 'left'}>{LINE_LABELS[k]}</TableCell>)}</TableRow>
        </TableHead>
        <TableBody>
          {lines.map((l, i) => (
            <TableRow key={i}>
              {keys.map((k) => (
                <TableCell key={k} align={MONEY.includes(k) ? 'right' : 'left'}>
                  {l[k] === undefined ? '—' : k === 'deleted' ? 'Yes' : MONEY.includes(k) ? fmtMoney(l[k]) : l[k]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function RecordDetails({ r }) {
  const facts = [
    ...(r.people || []).map((p) => [p.role || 'Person', [p.name, p.code && `code ${p.code}`, p.cnic, p.mobile].filter(Boolean).join(' · ')]),
    ...(r.steps || []).map((s) => [s.name, [s.by, s.at && when(s.at), s.note].filter(Boolean).join(' · ')]),
    ...Object.entries(r.more || {}).map(([k, v]) => [k, typeof v === 'number' ? fmtMoney(v) : v]),
    ['Entered by', [r.recordedBy, r.recordedAt && when(r.recordedAt)].filter(Boolean).join(' · ')],
    ['Taj ID', r.tajId]
  ];
  return (
    <Box sx={{ py: 2 }}>
      {r.text ? <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', mb: 2 }}>{r.text}</Typography> : null}
      <Grid container spacing={1.5}>
        {facts.map(([label, value], i) => (
          <Grid item xs={12} sm={6} md={4} key={`${label}-${i}`}>
            <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{value || '—'}</Typography>
          </Grid>
        ))}
      </Grid>
      {r.lines?.length ? <Box sx={{ mt: 2 }}><Lines lines={r.lines} /></Box> : null}
    </Box>
  );
}

function RecordRow({ r, kindName }) {
  const [open, setOpen] = useState(false);
  const cells = kindName ? 8 : 7;
  return (
    <>
      <TableRow hover onClick={() => setOpen((o) => !o)} sx={{ cursor: 'pointer', '& > td': { verticalAlign: 'top', borderBottom: open ? 'none' : undefined } }}>
        <TableCell padding="checkbox">
          <IconButton size="small" aria-label={open ? 'Hide details' : 'Show details'} aria-expanded={open}>{open ? <CloseIcon /> : <OpenIcon />}</IconButton>
        </TableCell>
        {kindName ? <TableCell>{kindName}</TableCell> : null}
        <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.date ? when(r.date) : '—'}</TableCell>
        <TableCell onClick={(e) => e.stopPropagation()}><Orders orders={r.orders} /></TableCell>
        <TableCell>
          {(r.people || []).slice(0, 3).map((p, i) => <Typography variant="body2" key={i}>{p.name || p.code}</Typography>)}
          {r.people?.length > 3 ? <Typography variant="caption" color="text.secondary">and {r.people.length - 3} more</Typography> : null}
          {r.people?.length ? null : '—'}
        </TableCell>
        <TableCell sx={{ maxWidth: 360 }}>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{[r.type, r.number].filter(Boolean).join(' · ') || '—'}</Typography>
          {r.text ? <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>{r.text.length > 120 ? `${r.text.slice(0, 120)}…` : r.text}</Typography> : null}
        </TableCell>
        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{r.amount === null || r.amount === undefined ? '—' : fmtMoney(r.amount)}</TableCell>
        <TableCell>
          {r.status ? <Chip size="small" variant="outlined" label={r.status} /> : null}
          {r.deletedInTaj ? <Chip size="small" color="error" variant="outlined" label="Deleted in Taj" /> : null}
          {!r.status && !r.deletedInTaj ? '—' : null}
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow><TableCell colSpan={cells} sx={{ bgcolor: 'action.hover' }}><Collapse in appear><RecordDetails r={r} /></Collapse></TableCell></TableRow>
      ) : null}
    </>
  );
}

const Pages = ({ total, page, limit, onPage, onLimit }) => (
  <TablePagination component="div" count={total} page={total ? Math.min(page, Math.ceil(total / limit) - 1) : 0} rowsPerPage={limit}
    rowsPerPageOptions={[25, 50, 100, 200]} onPageChange={(_, p) => onPage(p)} onRowsPerPageChange={(e) => onLimit(Number(e.target.value))}
    showFirstButton showLastButton />
);

function RecordList({ kinds }) {
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') || '';
  const [filters, setFilters] = useState({ search: params.get('search') || '', status: '', type: '', from: '', to: '' });
  const [paging, setPaging] = useState({ page: 0, limit: 25 });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const settled = useSettled(filters);
  const active = Object.fromEntries(Object.entries({ kind, ...settled }).filter(([, v]) => String(v).trim()));
  const nothing = !kind && !settled.search.trim();
  const { data, loading, error } = useList(BASE, { ...active, page: paging.page + 1, limit: paging.limit }, nothing);
  const names = Object.fromEntries(kinds.map((k) => [k.key, k.name]));

  const set = (key) => (e) => { setFilters((f) => ({ ...f, [key]: e.target.value })); setPaging((p) => ({ ...p, page: 0 })); };
  const chooseKind = (e) => {
    const next = e.target.value;
    setParams((p) => { const n = new URLSearchParams(p); if (next) n.set('kind', next); else n.delete('kind'); return n; }, { replace: true });
    setFilters((f) => ({ ...f, status: '', type: '' }));
    setPaging((p) => ({ ...p, page: 0 }));
  };
  const download = async () => {
    setExporting(true);
    setExportError('');
    try {
      const res = await api.get(`${BASE}/export`, { params: active, responseType: 'blob', timeout: 300000 });
      const url = window.URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Taj-${(names[kind] || 'Records').replace(/[^\w]+/g, '-')}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setExportError('Could not export these records');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5} alignItems="center">
          <Grid item xs={12} sm={6} md={3}>
            <TextField select fullWidth size="small" label="Kind of record" value={kind} onChange={chooseKind}
              InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
              <MenuItem value="">All kinds</MenuItem>
              {kinds.map((k) => <MenuItem key={k.key} value={k.key}>{k.name} ({fmt(k.count)})</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <TextField fullWidth size="small" label={kind ? 'Order, customer code, CNIC or name' : 'Order, customer code or CNIC'}
              value={filters.search} onChange={set('search')} />
          </Grid>
          {data?.statuses?.length ? (
            <Grid item xs={6} md={1.5}>
              <TextField select fullWidth size="small" label="Status" value={filters.status} onChange={set('status')} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
                <MenuItem value="">All</MenuItem>
                {data.statuses.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </TextField>
            </Grid>
          ) : null}
          {data?.types?.length > 1 ? (
            <Grid item xs={6} md={1.5}>
              <TextField select fullWidth size="small" label="Type" value={filters.type} onChange={set('type')} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
                <MenuItem value="">All</MenuItem>
                {data.types.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </TextField>
            </Grid>
          ) : null}
          <Grid item xs={6} md={1.5}><TextField fullWidth size="small" type="date" label="From" value={filters.from} onChange={set('from')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={6} md={1.5}><TextField fullWidth size="small" type="date" label="To" value={filters.to} onChange={set('to')} InputLabelProps={{ shrink: true }} /></Grid>
        </Grid>
      </Paper>

      {error || exportError ? <Alert severity="error" sx={{ mb: 2 }}>{error || exportError}</Alert> : null}
      {nothing ? (
        <Alert severity="info">Choose a kind of record, or type an order number, customer code or CNIC to see everything about it.</Alert>
      ) : (
        <Paper variant="outlined">
          <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1 }}>
            <Typography variant="body2" color="text.secondary">{data ? `${fmt(data.total)} ${data.total === 1 ? 'record' : 'records'}` : ' '}</Typography>
            <Button size="small" variant="outlined" onClick={download} disabled={exporting || !data?.total}
              startIcon={exporting ? <CircularProgress size={14} /> : <ExportIcon />}>
              Export
            </Button>
          </Stack>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell padding="checkbox" />
                  {kind ? null : <TableCell>Kind</TableCell>}
                  <TableCell>Date</TableCell>
                  <TableCell>Order</TableCell>
                  <TableCell>People</TableCell>
                  <TableCell>Details</TableCell>
                  <TableCell align="right">Amount (Rs)</TableCell>
                  <TableCell>Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(data?.rows || []).map((r) => <RecordRow key={r._id} r={r} kindName={kind ? '' : names[r.kind]} />)}
                {data && !data.rows.length ? (
                  <TableRow><TableCell colSpan={kind ? 7 : 8} align="center" sx={{ py: 5, color: 'text.secondary' }}>No record matches this search.</TableCell></TableRow>
                ) : null}
              </TableBody>
            </Table>
          </TableContainer>
          <Pages total={data?.total || 0} {...paging} onPage={(page) => setPaging((p) => ({ ...p, page }))} onLimit={(limit) => setPaging({ page: 0, limit })} />
        </Paper>
      )}
    </>
  );
}

// Times in the tables are as the Taj ERP shows them, so they are read without moving them to another time zone
const cellText = (v) => {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v)) return isDay(v) ? v.slice(0, 10) : v.slice(0, 16).replace('T', ' ');
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
};

function TableRows() {
  const { data: tables, error: tablesError } = useList(`${BASE}/tables`, {}, false);
  const [table, setTable] = useState(null);
  const [search, setSearch] = useState('');
  const [paging, setPaging] = useState({ page: 0, limit: 25 });
  const settled = useSettled(search.trim());
  const { data, loading, error } = useList(`${BASE}/table-rows`, { table: table?.name, search: settled, page: paging.page + 1, limit: paging.limit }, !table);
  // Columns that are empty on this page only push the others out of sight
  const columns = (data?.columns || []).filter((c) => data.rows.some((r) => cellText(r.data?.[c]) !== ''));

  return (
    <>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5}>
          <Grid item xs={12} md={6}>
            <Autocomplete size="small" options={tables || []} value={table} loading={!tables && !tablesError}
              getOptionLabel={(t) => `${t.name} (${fmt(t.rows)})`} isOptionEqualToValue={(a, b) => a.name === b.name}
              onChange={(_, t) => { setTable(t); setSearch(''); setPaging((p) => ({ ...p, page: 0 })); }}
              renderInput={(p) => <TextField {...p} label="Table of the Taj database" />} />
          </Grid>
          <Grid item xs={12} md={6}>
            <TextField fullWidth size="small" label="Search in this table" value={search} disabled={!table}
              onChange={(e) => { setSearch(e.target.value); setPaging((p) => ({ ...p, page: 0 })); }} />
          </Grid>
        </Grid>
      </Paper>
      {tablesError || error ? <Alert severity="error" sx={{ mb: 2 }}>{tablesError || error}</Alert> : null}
      {!table && tables ? (
        <Alert severity="info">{fmt(tables.length)} tables with {fmt(tables.reduce((s, t) => s + t.rows, 0))} rows, as they were in the Taj ERP. Choose one to open it.</Alert>
      ) : null}
      {table ? (
        <Paper variant="outlined">
          <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
          {data?.withheld?.length || data?.blankRows ? (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, pt: 1 }}>
              {data.withheld?.length ? `Not brought in: ${data.withheld.join(', ')}. ` : ''}
              {data.blankRows ? `${fmt(data.blankRows)} blank rows were left out.` : ''}
            </Typography>
          ) : null}
          <TableContainer sx={{ maxHeight: '65vh' }}>
            <Table size="small" stickyHeader>
              <TableHead><TableRow><TableCell>#</TableCell>{columns.map((c) => <TableCell key={c} sx={{ whiteSpace: 'nowrap' }}>{c}</TableCell>)}</TableRow></TableHead>
              <TableBody>
                {(data?.rows || []).map((r) => (
                  <TableRow key={r.n} hover sx={{ '& td': { verticalAlign: 'top' } }}>
                    <TableCell>{fmt(r.n)}</TableCell>
                    {columns.map((c) => (
                      <TableCell key={c}><Box sx={{ maxWidth: 320, maxHeight: 120, overflow: 'auto', overflowWrap: 'anywhere' }}>{cellText(r.data?.[c])}</Box></TableCell>
                    ))}
                  </TableRow>
                ))}
                {data && !data.rows.length ? (
                  <TableRow><TableCell colSpan={columns.length + 1} align="center" sx={{ py: 5, color: 'text.secondary' }}>No row matches this search.</TableCell></TableRow>
                ) : null}
              </TableBody>
            </Table>
          </TableContainer>
          <Pages total={data?.total || 0} {...paging} onPage={(page) => setPaging((p) => ({ ...p, page }))} onLimit={(limit) => setPaging({ page: 0, limit })} />
        </Paper>
      ) : null}
    </>
  );
}

/** Society Management → Taj Records: everything the Taj ERP's databases held on the day of the backup (view only) */
export default function SocietyRecords() {
  const [tab, setTab] = useState('records');
  const { data, error } = useList(`${BASE}/kinds`, {}, false);
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (!data.kinds.some((k) => k.count)) return <Alert severity="info">The Taj records have not been imported here yet.</Alert>;
  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {fmt(data.kinds.reduce((s, k) => s + k.count, 0))} records from the Taj ERP&apos;s database, as of {fmtDay(data.asOf)}. View only.
      </Typography>
      {data.canSeeTables ? (
        <Tabs value={tab} onChange={(_, t) => setTab(t)} sx={{ mb: 2 }}>
          <Tab value="records" label="Records" />
          <Tab value="tables" label="All Taj tables" />
        </Tabs>
      ) : null}
      {tab === 'tables' && data.canSeeTables ? <TableRows /> : <RecordList kinds={data.kinds} />}
    </Box>
  );
}
