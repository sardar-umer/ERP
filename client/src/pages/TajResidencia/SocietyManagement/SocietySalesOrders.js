import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Grid, IconButton, LinearProgress, Link, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TablePagination, TableRow, TableSortLabel, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, FileDownload as ExportIcon, SellOutlined as PriceIcon, Sync as SyncIcon, Visibility as ViewIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import SocietyAgentField from './SocietyAgentField';
import SocietySalesOrderDetail from './SocietySalesOrderDetail';
import SocietyNewBooking from './SocietyNewBooking';
import SocietyPriceList from './SocietyPriceList';
import { useChargeSetup } from './SocietyCharges';
import { fmtDateTime, fmtDay, orderStatusColor } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

const BASE = '/taj-residencia/society-management/sales-orders';
const EMPTY_FILTERS = { order: '', customer: '', cnic: '', plot: '', block: '', status: '', agent: '' };
const TEXT_FILTERS = [
  { key: 'order', label: 'Order' },
  { key: 'customer', label: 'Customer name or code' },
  { key: 'cnic', label: 'CNIC' },
  { key: 'plot', label: 'Plot number or size' }
];
const CHOICE_FILTERS = [
  { key: 'block', label: 'Block', options: 'blocks' },
  { key: 'status', label: 'Status', options: 'statuses' }
];
const COLUMNS = [
  { key: 'order', label: 'Order' },
  { key: 'customer', label: 'Customer' },
  { key: 'block', label: 'Item Description' },
  { key: 'plot', label: 'Product Description' },
  { key: 'agent', label: 'Agent' }
];

const fmt = (n) => (Number(n) || 0).toLocaleString('en-PK');
const clean = (filters) => Object.fromEntries(Object.entries(filters).filter(([, v]) => String(v || '').trim()));

/** Society Management → Sales Order: copied from the Taj ERP; booked in Tovus from the switch-over on */
export default function SocietySalesOrders() {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewOrder = searchParams.get('view');
  const page = searchParams.get('page'); // 'new' | 'prices'
  const rights = useChargeSetup();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  // What the list shows: filters apply shortly after typing stops, always from page 1
  const [query, setQuery] = useState({ filters: {}, page: 0, limit: 100, sortBy: 'order', sortDir: 'desc' });
  const [choices, setChoices] = useState({ blocks: [], statuses: [], agents: [] });
  const [data, setData] = useState(null);
  const [sync, setSync] = useState(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const loadChoices = useCallback(() => {
    api.get(`${BASE}/filters`).then((res) => { if (res.data?.data) setChoices(res.data.data); }).catch(() => {});
  }, []);
  useEffect(() => { loadChoices(); }, [loadChoices]);

  useEffect(() => {
    const t = setTimeout(() => {
      const next = clean(filters);
      setQuery((q) => (JSON.stringify(q.filters) === JSON.stringify(next) ? q : { ...q, filters: next, page: 0 }));
    }, 350);
    return () => clearTimeout(t);
  }, [filters]);

  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const { filters: f, page, ...rest } = query;
      const res = await api.get(BASE, { params: { ...f, ...rest, page: page + 1 } });
      if (mine !== latest.current) return; // a newer search is on its way
      setData(res.data?.data || null);
      setSync(res.data?.data?.sync || null);
      setError('');
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the sales orders');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [query]);
  useEffect(() => { load(); }, [load]);

  // While new orders are read: look often. The long first read: now and then, so the list fills up by itself
  const checkingNew = Boolean(sync?.checkingNew);
  const reading = Boolean(sync?.reading);
  useEffect(() => {
    if (!checkingNew && !reading) return undefined;
    const t = setInterval(() => {
      load();
      loadChoices();
    }, checkingNew ? 3000 : 15000);
    return () => clearInterval(t);
  }, [checkingNew, reading, load, loadChoices]);

  const startSync = async () => {
    setError('');
    try {
      await api.post(`${BASE}/sync`);
      setSync((s) => ({ ...s, checkingNew: true }));
    } catch (err) {
      if (err.response?.status === 409) setSync((s) => ({ ...s, checkingNew: true }));
      else setError(err.response?.data?.message || 'Could not start the sync');
    }
  };

  const exportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      const res = await api.get(`${BASE}/export`, {
        params: { ...query.filters, sortBy: query.sortBy, sortDir: query.sortDir },
        responseType: 'blob'
      });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Society-Sales-Orders-${pakistanDay()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the sales orders');
    } finally {
      setExporting(false);
    }
  };

  const sortBy = (key) => setQuery((q) => ({
    ...q, page: 0, sortBy: key, sortDir: q.sortBy === key && q.sortDir === 'asc' ? 'desc' : 'asc'
  }));
  const setFilter = (key, value) => setFilters((f) => ({ ...f, [key]: value }));

  if (viewOrder) return <SocietySalesOrderDetail orderNumber={viewOrder} onBack={() => setSearchParams({})} />;
  if (page === 'new') return <SocietyNewBooking onBack={() => setSearchParams({})} onBooked={(orderNumber) => { load(); setSearchParams({ view: String(orderNumber) }); }} />;
  if (page === 'prices') return <SocietyPriceList canChange={rights.on && rights.canChange} onBack={() => setSearchParams({})} />;

  const orders = data?.orders || [];
  const filtered = Object.keys(query.filters).length > 0;
  const progress = sync?.progress;
  const firstRead = reading && !sync?.firstReadDone;

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {data ? `${fmt(data.total)} ${filtered ? 'matching ' : ''}${data.total === 1 ? 'order' : 'orders'}` : 'Orders'}
          {sync?.lastSuccessAt && !rights.on ? ` · new orders checked ${fmtDateTime(sync.lastSuccessAt)}` : ''}
          {!rights.on && sync?.firstReadDone && sync.detailsCopied < sync.ordersTotal
            ? ` · installments copied for ${fmt(sync.detailsCopied)} of ${fmt(sync.ordersTotal)} orders (continues every night)`
            : ''}
        </Typography>
        <Stack direction="row" spacing={1}>
          <Button size="small" variant="outlined" onClick={exportExcel} disabled={exporting || !data?.total}
            startIcon={exporting ? <CircularProgress size={14} /> : <ExportIcon />}>
            Export
          </Button>
          {rights.on ? <Button size="small" variant="outlined" startIcon={<PriceIcon />} onClick={() => setSearchParams({ page: 'prices' })}>Price list</Button> : (
            <Button size="small" variant="contained" onClick={startSync} disabled={checkingNew}
              startIcon={checkingNew ? <CircularProgress size={14} /> : <SyncIcon />}>
              {checkingNew ? 'Syncing…' : 'Sync now'}
            </Button>
          )}
          {rights.on && rights.canAdd ? <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setSearchParams({ page: 'new' })}>New booking</Button> : null}
        </Stack>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {sync?.lastError && !checkingNew && !reading && !rights.on ? (
        <Alert severity="warning" sx={{ mb: 2 }}>The last sync failed, so this list may be out of date. {sync.lastError}</Alert>
      ) : null}
      {firstRead ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          Reading all orders from the Taj ERP for the first time, newest first
          {progress?.total ? `: ${Math.min(100, Math.floor((progress.done / progress.total) * 100))}% done` : ''}.
          This takes about 2 hours, longer when the Taj ERP is busy; you can keep working.
        </Alert>
      ) : null}
      {!rights.on && !firstRead && !checkingNew && sync?.firstReadStarted && !sync.firstReadDone ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Older orders are still missing here because the first read was interrupted. Press "Sync now" to go on.
        </Alert>
      ) : null}

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5}>
          {TEXT_FILTERS.map((f) => (
            <Grid item xs={12} sm={6} lg={3} key={f.key}>
              <TextField fullWidth size="small" label={f.label} value={filters[f.key]} onChange={(e) => setFilter(f.key, e.target.value)} />
            </Grid>
          ))}
          {CHOICE_FILTERS.map((f) => (
            <Grid item xs={12} sm={4} key={f.key}>
              <Autocomplete
                size="small"
                options={choices[f.options]}
                value={filters[f.key] || null}
                onChange={(_, v) => setFilter(f.key, v || '')}
                isOptionEqualToValue={(o, v) => o === v}
                renderInput={(params) => <TextField {...params} label={f.label} placeholder="All" InputLabelProps={{ ...params.InputLabelProps, shrink: true }} />}
              />
            </Grid>
          ))}
          <Grid item xs={12} sm={4}>
            <SocietyAgentField byName stay placeholder="All" names={choices.agents} value={filters.agent} onChange={(v) => setFilter('agent', v)} />
          </Grid>
        </Grid>
      </Paper>

      <Paper variant="outlined">
        <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
        <TableContainer sx={{ maxHeight: '65vh' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                {COLUMNS.map((c) => (
                  <TableCell key={c.key} sortDirection={query.sortBy === c.key ? query.sortDir : false}>
                    <TableSortLabel active={query.sortBy === c.key} direction={query.sortBy === c.key ? query.sortDir : 'asc'} onClick={() => sortBy(c.key)}>
                      {c.label}
                    </TableSortLabel>
                  </TableCell>
                ))}
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {orders.map((o) => (
                <TableRow key={o.orderNumber} hover sx={{ '& td': { verticalAlign: 'top' } }}>
                  <TableCell>
                    <Stack direction="row" alignItems="center" spacing={1}>
                      <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/sales-orders?view=${o.orderNumber}`} fontWeight={700} underline="hover">
                        {o.orderCode}
                      </Link>
                      <Chip size="small" variant="outlined" color={orderStatusColor(o.status)} label={o.status || 'No status'} />
                    </Stack>
                    <Typography variant="caption" color="text.secondary">Order date: {fmtDay(o.orderDate)}</Typography>
                  </TableCell>
                  <TableCell>
                    {o.customerTajId ? (
                      <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/customers?view=${o.customerTajId}`} fontWeight={700} underline="hover">
                        {o.customerName || 'No name'}
                      </Link>
                    ) : <Typography variant="body2" fontWeight={700}>{o.customerName || '—'}</Typography>}
                    <Typography variant="caption" color="text.secondary" display="block">
                      Code: {o.customerCode || '—'} | <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{o.cnic || '—'}</Box>
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700}>{o.block || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{o.orderType}</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700}>{o.plotSize || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {o.plotNumber || 'No plot number'}{o.paymentPlan ? ` | ${o.paymentPlan}` : ''}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={700}>{o.agentName || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">Created on: {fmtDay(o.createdDate)}</Typography>
                  </TableCell>
                  <TableCell align="right">
                    <Tooltip title="View details">
                      <IconButton size="small" component={RouterLink} to={`${SOCIETY_BASE_PATH}/sales-orders?view=${o.orderNumber}`} aria-label={`View order ${o.orderCode}`}>
                        <ViewIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
              {data && !orders.length ? (
                <TableRow>
                  <TableCell colSpan={COLUMNS.length + 1} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    {filtered ? 'No order matches this search.' : checkingNew
                      ? 'Reading the newest orders from the Taj ERP…'
                      : 'No orders yet. Press "Sync now" to read them from the Taj ERP.'}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={data?.total || 0}
          page={data?.total ? Math.min(query.page, Math.ceil(data.total / query.limit) - 1) : 0}
          rowsPerPage={query.limit}
          rowsPerPageOptions={[25, 50, 100, 200]}
          onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))}
          onRowsPerPageChange={(e) => setQuery((q) => ({ ...q, page: 0, limit: Number(e.target.value) }))}
          showFirstButton
          showLastButton
        />
      </Paper>
    </Box>
  );
}
