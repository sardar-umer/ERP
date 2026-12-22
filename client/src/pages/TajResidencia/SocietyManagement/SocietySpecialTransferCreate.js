import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, LinearProgress, Paper, Stack, Tab, Table, TableBody, TableCell,
  TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import { Search as SearchIcon } from '@mui/icons-material';
import api from '../../../services/api';
import SocietyTransferCreate from './SocietyTransferCreate';
import useSocietyOrder from './useSocietyOrder';
import { OrderAlerts, OrderSummary } from './SocietyOrderParts';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';

const TABS = [
  { label: 'Transfer Request in Queue', params: { stage: 0 }, empty: 'No special transfer is waiting at T&R.' },
  { label: 'Request Under Process', params: { reached: 1 }, empty: 'No special transfer is under process.' }
];
const COLUMNS = ['Order Code', 'Seller', 'Purchaser', 'Transfer Fee', 'Category', 'Transfer Type', 'Request Type', 'Installment Status', 'Transfer Date', 'Action'];
const INSTALLMENT_COLORS = { Overdue: 'error', 'Up to date': 'info', 'Fully paid': 'success' };

/** Special transfers before (queue) and after (under process) T&R has cleared them */
function Requests({ onOpen, openOrder, again }) {
  const [query, setQuery] = useState({ tab: 0, page: 0, limit: 25 });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get('/taj-residencia/society-management/transfers', {
        params: { special: 'yes', orderFacts: 1, ...TABS[query.tab].params, page: query.page + 1, limit: query.limit }
      });
      if (mine !== latest.current) return;
      setData({ ...res.data.data, tab: query.tab });
      setError('');
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the special transfers');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [query]);
  useEffect(() => { load(); }, [load, again]);

  // The Taj ERP needs up to 20 seconds for a new list: the old one stays until then
  const refreshing = Boolean(data?.sync?.refreshing);
  const waiting = refreshing || Boolean(data?.copyingOrders); // or orders are still being copied
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [waiting, load]);

  const counts = data?.stageCounts || [];
  const numbers = [counts[0], counts.slice(1).reduce((s, n) => s + n, 0)];
  const shown = data?.tab === query.tab ? data : null; // not the other tab's rows while loading
  const total = shown?.total || 0;

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Tabs value={query.tab} onChange={(_, tab) => setQuery((q) => ({ ...q, tab, page: 0 }))} variant="scrollable" allowScrollButtonsMobile
        sx={{ borderBottom: 1, borderColor: 'divider', '& .MuiTabs-flexContainer': { justifyContent: { md: 'flex-end' } }, '& .MuiTab-root': { textTransform: 'none' } }}>
        {TABS.map((t, i) => <Tab key={t.label} label={data ? `${t.label} (${numbers[i]})` : t.label} />)}
      </Tabs>
      <Box sx={{ height: 4, mb: 1 }}>{loading && !waiting ? <LinearProgress /> : null}</Box>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {data?.sync?.lastError ? (
        <Alert severity="warning" sx={{ mb: 2 }}>The Taj ERP did not give a new list. {data.sync.lastError}</Alert>
      ) : null}
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              {COLUMNS.map((c) => <TableCell key={c}>{c}</TableCell>)}
            </TableRow>
          </TableHead>
          <TableBody>
            {(shown?.transfers || []).map((t) => (
              <TableRow key={t.tajId} hover selected={t.orderCode === openOrder}>
                <TableCell>{t.orderCode}</TableCell>
                <TableCell>{t.seller.name || '—'}</TableCell>
                <TableCell>{t.purchaser.name || '—'}</TableCell>
                <TableCell>{fmtMoney(t.fee)}</TableCell>
                <TableCell>{t.plotType || '—'}</TableCell>
                <TableCell>{t.typeName || '—'}</TableCell>
                <TableCell>Special</TableCell>
                <TableCell>
                  {t.installmentStatus
                    ? <Chip size="small" variant="outlined" color={INSTALLMENT_COLORS[t.installmentStatus]} label={t.installmentStatus} /> : '—'}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(t.transferDate)}</TableCell>
                <TableCell><Button size="small" variant="outlined" onClick={() => onOpen(t.orderCode)} aria-label={`Open order ${t.orderCode}`}>Open</Button></TableCell>
              </TableRow>
            ))}
            {shown && !shown.transfers.length ? (
              <TableRow>
                <TableCell colSpan={COLUMNS.length} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                  {refreshing && !data.sync.lastSuccessAt ? 'Reading the transfers from the Taj ERP. This takes up to 20 seconds.' : TABS[query.tab].empty}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePagination
        component="div"
        count={total}
        page={total ? Math.min(query.page, Math.ceil(total / query.limit) - 1) : 0}
        rowsPerPage={query.limit}
        rowsPerPageOptions={[25, 50, 100]}
        onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))}
        onRowsPerPageChange={(e) => setQuery((q) => ({ ...q, page: 0, limit: Number(e.target.value) }))}
      />
      <Typography variant="body2" color="text.secondary">
        {data?.inTovus ? 'The queue holds what waits for its first approval; the rest is under process' : 'View only: special transfers are still created in the Taj ERP'}{data?.sync?.lastSuccessAt ? `. List read ${fmtDateTime(data.sync.lastSuccessAt)}` : ''}.
      </Typography>
    </Paper>
  );
}

/** Special Transfer → Create: an order's customer, plot and price, and the special transfer requests (layout of the Taj ERP) */
export default function SocietySpecialTransferCreate() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selected = searchParams.get('order') || '';
  const [typed, setTyped] = useState(selected);
  const { data, loading, error } = useSocietyOrder(selected);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState({ message: '', times: 0 });
  const top = useRef(null);

  const open = (orderCode) => {
    setTyped(orderCode);
    setSearchParams(orderCode ? { order: orderCode } : {});
  };
  const openFromList = (orderCode) => {
    open(orderCode);
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <Box ref={top}>
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} justifyContent="space-between" spacing={1.5}
          sx={{ pb: 2, mb: 2, borderBottom: 1, borderColor: 'divider' }}>
          <Typography fontWeight={700} sx={{ textTransform: 'uppercase' }}>Special Transfer Request</Typography>
          <Stack component="form" direction="row" spacing={1} onSubmit={(e) => { e.preventDefault(); open(typed.trim()); }}>
            <TextField size="small" label="Order code" value={typed} onChange={(e) => setTyped(e.target.value)} sx={{ width: { xs: 'auto', sm: 150 }, minWidth: 0 }} />
            <Button type="submit" variant="contained" disabled={loading || !typed.trim()} sx={{ flexShrink: 0, px: { xs: 1, sm: 2 }, whiteSpace: 'nowrap', fontSize: { xs: 12, sm: 14 } }}
              startIcon={loading ? <CircularProgress size={14} /> : <SearchIcon />}>Search By Order Code</Button>
          </Stack>
        </Stack>
        {created.message ? <Alert severity="success" sx={{ mb: 2 }}>{created.message}</Alert> : null}
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {data ? <OrderAlerts data={data} /> : null}
        <OrderSummary data={data} />
        {data ? <Button variant="contained" sx={{ mt: 2 }} onClick={() => { setCreated((c) => ({ ...c, message: '' })); setCreating(true); }}>Create Special Transfer</Button> : null}
      </Paper>
      <Requests onOpen={openFromList} openOrder={selected} again={created.times} />
      <SocietyTransferCreate special startOrder={selected} open={creating} onClose={() => setCreating(false)}
        onCreated={(message) => { setCreating(false); setCreated((c) => ({ message, times: c.times + 1 })); }} />
    </Box>
  );
}
