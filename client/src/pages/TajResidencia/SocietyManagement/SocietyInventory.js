import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer,
  TableHead, TablePagination, TableRow, TableSortLabel, Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as DeleteIcon, Edit as EditIcon, FileDownload as ExportIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { DeleteItemWindow, ItemWindow, PlotWindow } from './SocietyInventoryWindows';
import { OrderPlotWindow } from './SocietyOrderEditWindows';
import SocietyPriceList from './SocietyPriceList';
import { useWorkSetup } from './SocietyWorkParts';
import { fmtDay, fmtMoney, orderStatusColor } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

const BASE = '/taj-residencia/society-management/inventory';
const PAGE_SIZES = [25, 50, 100, 200];
const FILTER_LABELS = { sector: 'Sector', type: 'Plot type', size: 'Plot size', plotStatus: 'Plot status', possession: 'Possession', status: 'Order status' };
const VIEWS = { allotment: [{ key: 'waiting', label: 'Waiting for a plot' }, { key: 'allotted', label: 'Allotted' }] };
const FROM_PLOTS = 'All plots of the Taj ERP, sold and unsold, from its database of 30 November 2026, with the orders as they are now.';
const FROM_COUNTS = 'All plots, sold and unsold, as the Taj ERP counts them.';
const NOTES = {
  'plot-types': FROM_COUNTS,
  'plot-status': FROM_COUNTS,
  categories: `A plot with two categories, such as Corner and Park Face, counts in both. ${FROM_PLOTS}`,
  pricing: 'List prices on the sales orders, not a price list. Plots without a price are left out.',
  'map-plots': `${FROM_PLOTS} Switched off = no longer used in the Taj ERP.`,
  allotment: 'View only: plots are still allotted in the Taj ERP. Cancelled, merged and bought-back orders are left out.'
};
// The lists kept in Tovus from the switch-over on: what they are called, and the column with the name
const ITEMS = { sectors: ['sector', 'Sector', 'sector'], streets: ['street', 'Street', 'street'], categories: ['category', 'Category', 'category'], 'plot-types': ['type', 'Plot type', 'type'] };
const NOTES_ON = {
  'plot-types': 'Plots switched off are left out.',
  'plot-status': 'Plots switched off are left out.',
  categories: 'A plot with two categories, such as Corner and Park Face, counts in both.',
  pricing: 'Prices on the sales orders. New bookings take theirs from the price list.',
  'map-plots': 'Press a plot number to see its history, change it, reserve it or mark its possession.',
  allotment: 'Free plots of the order\'s own size and type are offered. Cancelled, merged and bought-back orders are left out.'
};
const isRight = (c) => c.kind === 'number' || c.kind === 'money';
const count = (n) => (Number(n) || 0).toLocaleString('en-PK');

const Cell = ({ column: { key, kind }, row }) => {
  const value = row[key];
  if (kind === 'number') return value === null || value === undefined ? '—' : count(value);
  if (!value) return '—';
  if (kind === 'money') return fmtMoney(value);
  if (kind === 'date') return fmtDay(value);
  if (kind === 'status') return <Chip size="small" variant="outlined" color={orderStatusColor(value)} label={value} />;
  if (kind === 'order') return <Link component={RouterLink} underline="hover" to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${row.orderNumber}`}>{value}</Link>;
  if (kind === 'warning') {
    return <Tooltip title="This plot is on more than one open order"><Chip size="small" color="warning" label={value} /></Tooltip>;
  }
  return value;
};

/** Society Management → Inventory: all its pages. name: the list, as in the address (sectors, streets, pricing...) */
export default function SocietyInventory({ name }) {
  const views = VIEWS[name];
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState({ view: views?.[0].key || '', search: '', sortBy: '', sortDir: 'asc', page: 0, limit: PAGE_SIZES[0] });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(''); // 'export' | 'read'
  const [error, setError] = useState('');
  const [setup, readSetup] = useWorkSetup('/inventory/setup');
  const [open, setOpen] = useState(null); // { what: 'item' | 'delete' | 'plot' | 'allot' | 'prices', ... }
  const [message, setMessage] = useState('');
  const latest = useRef(0);

  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get(`${BASE}/${name}`, { params: { ...query, page: query.page + 1 } });
      if (mine !== latest.current) return;
      setData(res.data.data);
      setError('');
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load this list');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [name, query]);
  useEffect(() => { load(); }, [load]);

  // Search once the typing stops
  useEffect(() => {
    const t = setTimeout(() => setQuery((q) => (q.search === search.trim() ? q : { ...q, search: search.trim(), page: 0 })), 400);
    return () => clearTimeout(t);
  }, [search]);

  const reading = Boolean(data?.reading?.reading);
  useEffect(() => {
    if (!reading) return undefined;
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [reading, load]);

  const change = (set) => setQuery((q) => ({ ...q, page: 0, ...set }));
  const sortBy = (key) => change({ sortBy: key, sortDir: query.sortBy === key && query.sortDir === 'asc' ? 'desc' : 'asc' });

  const readDetails = async () => {
    setBusy('read');
    try {
      await api.post(`${BASE}/read`);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not start the reading');
    } finally {
      setBusy('');
    }
  };

  const exportExcel = async () => {
    setBusy('export');
    try {
      const res = await api.get(`${BASE}/${name}/export`, { params: query, responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Society-${data.title.replace(/\s+/g, '-')}-${pakistanDay()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export this list');
    } finally {
      setBusy('');
    }
  };

  const { on, may } = setup;
  const [kind, label, nameKey] = ITEMS[name] || [];
  const changed = () => { load(); readSetup(); };
  const saved = (text) => { setOpen(null); setMessage(text); changed(); };
  const start = (what) => { setMessage(''); setOpen(what); };
  const itemOf = (row) => ({ ...row, name: row[nameKey] });
  const actionsOf = (row) => {
    if (kind && row.itemKey) {
      return (
        <Stack direction="row" justifyContent="flex-end">
          <IconButton size="small" aria-label={`Change ${row[nameKey]}`} onClick={() => start({ what: 'item', item: itemOf(row) })}><EditIcon fontSize="small" /></IconButton>
          <IconButton size="small" aria-label={`Delete ${row[nameKey]}`} onClick={() => start({ what: 'delete', item: itemOf(row) })}><DeleteIcon fontSize="small" /></IconButton>
        </Stack>
      );
    }
    if (name === 'allotment' && (query.view === 'waiting' || may.change)) return <Button size="small" onClick={() => start({ what: 'allot', orderNumber: row.orderNumber })}>{query.view === 'waiting' ? 'Give a plot' : 'Change'}</Button>;
    return null;
  };
  const hasActions = on && ((kind && may.change) || (name === 'allotment' && may.save));
  const isPlot = (c, row) => on && name === 'map-plots' && c.key === 'plotNumber' && row.plotId;
  const total = data?.total || 0;
  const columns = data?.columns || [];
  const first = query.page * query.limit;
  const r = data?.reading;
  if (open?.what === 'prices') return <SocietyPriceList canChange={may.change} onBack={() => { setOpen(null); changed(); }} backLabel="Back to pricing" />;
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      {views ? (
        <Tabs value={query.view} onChange={(_, view) => change({ view, sector: '', type: '', size: '', status: '', plotStatus: '', possession: '', sortBy: '' })} sx={{ mb: 2 }}>
          {views.map((v) => <Tab key={v.key} value={v.key} label={v.label} />)}
        </Tabs>
      ) : null}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 1 }} useFlexGap flexWrap="wrap">
        <TextField size="small" label="Search" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 220 }} />
        {Object.entries(data?.choices || {}).map(([key, values]) => (
          <TextField key={key} select size="small" label={FILTER_LABELS[key]} value={query[key] || ''} sx={{ minWidth: 160, maxWidth: { md: 240 } }}
            InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }} onChange={(e) => change({ [key]: e.target.value })}>
            <MenuItem value="">All</MenuItem>
            {values.map((v) => <MenuItem key={v} value={v}>{v}</MenuItem>)}
          </TextField>
        ))}
        <Box sx={{ flex: 1 }} />
        {on && may.save && kind ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => start({ what: 'item' })}>New {label.toLowerCase()}</Button> : null}
        {on && may.save && name === 'map-plots' ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => start({ what: 'plot', id: 'new' })}>New plot</Button> : null}
        {on && name === 'pricing' ? <Button variant="contained" onClick={() => start({ what: 'prices' })}>Price list</Button> : null}
        <Button variant="outlined" onClick={exportExcel} disabled={Boolean(busy) || !total}
          startIcon={busy === 'export' ? <CircularProgress size={16} /> : <ExportIcon />}>Export</Button>
      </Stack>
      <Box sx={{ height: 4, mb: 1 }}>{loading ? <LinearProgress /> : null}</Box>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {message ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert> : null}
      {!on && r && (r.reading || r.read < r.total) ? (
        <Alert severity="info" sx={{ mb: 2 }}
          action={r.reading ? null : <Button color="inherit" size="small" disabled={Boolean(busy)} onClick={readDetails} sx={{ whiteSpace: 'nowrap' }}>Read now</Button>}>
          {r.reading ? 'Reading prices from the Taj ERP: ' : 'Prices are read for '}
          {count(r.read)} of {count(r.total)} orders with a plot{r.reading ? '. You can keep working; the list fills in by itself.' : ', so this list is not complete yet. Reading the rest takes about 15 minutes, longer when the Taj ERP is busy.'}
        </Alert>
      ) : null}
      {!on && r?.lastError ? <Alert severity="warning" sx={{ mb: 2 }}>{r.lastError}</Alert> : null}

      {data ? (
        <>
          <TableContainer>
            <Table size="small" sx={{ '& th, & td': { border: 1, borderColor: 'divider' }, '& th': { fontWeight: 700 } }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ width: 60 }}>Sr #</TableCell>
                  {columns.map((c) => (
                    <TableCell key={c.key} align={isRight(c) ? 'right' : 'left'} sortDirection={query.sortBy === c.key ? query.sortDir : false}>
                      <TableSortLabel active={query.sortBy === c.key} direction={query.sortBy === c.key ? query.sortDir : 'asc'} onClick={() => sortBy(c.key)}>{c.label}</TableSortLabel>
                    </TableCell>
                  ))}
                  {hasActions ? <TableCell /> : null}
                </TableRow>
              </TableHead>
              <TableBody>
                {data.rows.map((row, i) => (
                  <TableRow key={first + i} hover>
                    <TableCell>{first + i + 1}</TableCell>
                    {columns.map((c) => <TableCell key={c.key} align={isRight(c) ? 'right' : 'left'}>{isPlot(c, row) ? <Link component="button" type="button" onClick={() => start({ what: 'plot', id: row.plotId })}>{row.plotNumber || 'No number'}</Link> : <Cell column={c} row={row} />}</TableCell>)}
                    {hasActions ? <TableCell align="right" sx={{ py: 0, whiteSpace: 'nowrap' }}>{actionsOf(row)}</TableCell> : null}
                  </TableRow>
                ))}
                {data.totals ? (
                  <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                    <TableCell />
                    {columns.map((c) => <TableCell key={c.key} align={isRight(c) ? 'right' : 'left'}><Cell column={c} row={data.totals} /></TableCell>)}
                    {hasActions ? <TableCell /> : null}
                  </TableRow>
                ) : null}
                {!data.rows.length ? (
                  <TableRow><TableCell colSpan={columns.length + 2} align="center" sx={{ py: 4, color: 'text.secondary' }}>Nothing to show.</TableCell></TableRow>
                ) : null}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={total} page={total ? Math.min(query.page, Math.ceil(total / query.limit) - 1) : 0} rowsPerPage={query.limit}
            rowsPerPageOptions={PAGE_SIZES} onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))} onRowsPerPageChange={(e) => change({ limit: Number(e.target.value) })} />
          <Typography variant="body2" color="text.secondary">{on ? NOTES_ON[name] || 'All plots, sold and unsold, with their orders.' : NOTES[name] || FROM_PLOTS}</Typography>
        </>
      ) : null}
      {open?.what === 'item' ? <ItemWindow kind={kind} label={label} item={open.item} setup={setup} onSaved={saved} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'delete' ? <DeleteItemWindow kind={kind} label={label} item={open.item} onSaved={saved} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'plot' ? <PlotWindow plotId={open.id} setup={setup} onChanged={changed} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'allot' ? <OrderPlotWindow orderNumber={open.orderNumber} onSaved={saved} onClose={() => setOpen(null)} /> : null}
    </Paper>
  );
}
