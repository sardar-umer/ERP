import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, Link, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead,
  TablePagination, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Refresh as RefreshIcon, Search as SearchIcon } from '@mui/icons-material';
import api from '../../../services/api';
import useSocietyOrder from './useSocietyOrder';
import { OrderAlerts } from './SocietyOrderParts';
import { fmtDay } from './societyFormat';

const PAGE_SIZES = [25, 50, 100, 200];
const TEAL = '#36c6d3'; // the Taj ERP's own color, so staff recognise the page

/**
 * The Ops pages: search an order, pick it from the list, see it in tabs.
 * views: [{ value, label, render: ({ order, detail, refresh }) => node }], the first one opens.
 */
export default function SocietyOrderFinder({ views }) {
  const firstView = views[0].value;
  const [searchParams, setSearchParams] = useSearchParams();
  const selected = searchParams.get('order') || '';
  const [form, setForm] = useState({ order: selected, customer: '' });
  const [result, setResult] = useState(null);
  // What the list shows: the search that was sent, and its page
  const [query, setQuery] = useState({ order: '', customer: '', page: 0, limit: PAGE_SIZES[0] });
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [tab, setTab] = useState(firstView);
  const latest = useRef(0);
  const { data, loading, error, refresh } = useSocietyOrder(selected);

  const select = useCallback((orderNumber) => {
    setTab(firstView);
    setSearchParams(orderNumber ? { order: String(orderNumber) } : {});
  }, [setSearchParams, firstView]);

  /** One page of orders for this search; nothing typed = all orders, newest first */
  const find = useCallback(async (next) => {
    latest.current += 1;
    const mine = latest.current;
    setSearching(true);
    setSearchError('');
    setQuery(next);
    try {
      const res = await api.get('/taj-residencia/society-management/sales-orders/search', {
        params: { ...next, page: next.page + 1 }
      });
      if (mine !== latest.current) return null;
      setResult(res.data?.data || null);
      return res.data?.data || null;
    } catch (err) {
      if (mine === latest.current) setSearchError(err.response?.data?.message || 'Could not search the sales orders');
      return null;
    } finally {
      if (mine === latest.current) setSearching(false);
    }
  }, []);

  // On opening: the order in the address, or all orders
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    find({ order: selected, customer: '', page: 0, limit: PAGE_SIZES[0] });
  }, [find, selected]);

  const search = async (e) => {
    e.preventDefault();
    const order = form.order.trim();
    const customer = form.customer.trim();
    const found = await find({ order, customer, page: 0, limit: query.limit });
    if (!found) return;
    // The exact order, or the only one found, opens at once
    const exact = order || customer
      ? found.orders.find((o) => o.orderCode === order) || (found.orders.length === 1 ? found.orders[0] : null)
      : null;
    select(exact?.orderNumber);
  };

  const orders = result?.orders || [];
  const total = result?.total || 0;
  const searched = Boolean(query.order || query.customer);
  const stillCopying = result?.sync && !result.sync.firstReadDone;

  return (
    <Box>
      <Stack component="form" onSubmit={search} direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3 }}>
        <TextField size="small" label="Sales Order" value={form.order} onChange={(e) => setForm((f) => ({ ...f, order: e.target.value }))} sx={{ width: { sm: 180 } }} />
        <TextField size="small" label="Customer Name" value={form.customer} onChange={(e) => setForm((f) => ({ ...f, customer: e.target.value }))} sx={{ width: { sm: 280 } }} />
        <Button type="submit" variant="contained" disabled={searching} startIcon={searching ? <CircularProgress size={14} /> : <SearchIcon />}>
          {searching ? 'Searching…' : 'Search'}
        </Button>
      </Stack>

      {searchError ? <Alert severity="error" sx={{ mb: 2 }}>{searchError}</Alert> : null}
      {result?.tajError ? (
        <Alert severity="warning" sx={{ mb: 2 }}>Only orders already in Tovus are shown. {result.tajError}</Alert>
      ) : null}
      {result && !orders.length && !searching ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          {searched ? 'No order matches this search.' : 'No orders yet. Open Sales Order and press "Sync now" to read them from the Taj ERP.'}
        </Alert>
      ) : null}

      {orders.length ? (
        <Box sx={{ mb: 3, opacity: searching ? 0.5 : 1 }}>
          <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: selected ? 330 : '65vh' }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  {['Order', 'Customer', 'Item Description', 'Product Description', 'Agent'].map((h) => (
                    <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {orders.map((o) => {
                  const active = String(o.orderNumber) === selected;
                  return (
                    <TableRow
                      key={o.orderNumber}
                      onClick={() => select(o.orderNumber)}
                      sx={{
                        cursor: 'pointer',
                        bgcolor: alpha(TEAL, active ? 0.45 : 0.15),
                        '&:hover': { bgcolor: alpha(TEAL, active ? 0.45 : 0.3) },
                        '& td': { verticalAlign: 'top', borderColor: alpha(TEAL, 0.5) },
                        '& td:first-of-type': { borderLeft: `5px solid ${TEAL}` }
                      }}
                    >
                      <TableCell>
                        <Box>
                          <Link component="button" type="button" color="text.primary" fontWeight={700} underline="hover" aria-current={active ? 'true' : undefined}>{o.orderCode}</Link>
                          -Sales Order
                        </Box>
                        <Typography variant="caption"><b>{o.status || 'No status'}</b> | Order Date: {fmtDay(o.orderDate)}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>{o.customerName || '—'}</Typography>
                        <Typography variant="caption"><b>Code: {o.customerCode || '—'}</b> | <Box component="span" sx={{ whiteSpace: 'nowrap' }}>{o.cnic || '—'}</Box></Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>{o.block || '—'}</Typography>
                        <Typography variant="caption">{o.orderType}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>{o.plotSize || '—'}</Typography>
                        <Typography variant="caption">{o.plotNumber} | <b>{o.paymentPlan}</b></Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>{o.agentName || '—'}</Typography>
                        <Typography variant="caption">Created On: <b>{fmtDay(o.createdDate)}</b></Typography>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            component="div"
            count={total}
            page={Math.min(query.page, Math.max(0, Math.ceil(total / query.limit) - 1))}
            rowsPerPage={query.limit}
            rowsPerPageOptions={PAGE_SIZES}
            onPageChange={(_, page) => find({ ...query, page })}
            onRowsPerPageChange={(e) => find({ ...query, page: 0, limit: Number(e.target.value) })}
            labelRowsPerPage="Orders per page"
            showFirstButton
            showLastButton
          />
          {stillCopying ? (
            <Typography variant="caption" color="text.secondary" display="block">
              Orders are still being copied from the Taj ERP, so more will appear here. Searching also finds the ones not copied yet.
            </Typography>
          ) : null}
        </Box>
      ) : null}

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {selected && loading && !data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : null}

      {selected && data?.order ? (
        <>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ borderBottom: 1, borderColor: 'divider', mb: 1 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ '& .MuiTab-root': { textTransform: 'none' }, '& .MuiTabs-indicator': { bgcolor: TEAL, height: 3 } }}>
              {views.map((v) => <Tab key={v.value} value={v.value} label={v.label} />)}
            </Tabs>
            <Button size="small" startIcon={loading ? <CircularProgress size={14} /> : <RefreshIcon />} disabled={loading} onClick={refresh}>Refresh</Button>
          </Stack>
          <Box sx={{ border: 1, borderColor: TEAL, px: 2, py: 1.25, mb: 2 }}>
            <Typography variant="h6" fontWeight={700} sx={{ color: TEAL }}>
              {[data.order.orderCode, data.order.status, data.order.plotSize, data.order.plotNumber].filter(Boolean).join(' - ').toUpperCase()}
            </Typography>
          </Box>
          <OrderAlerts data={data} />
          {views.find((v) => v.value === tab)?.render({ order: data.order, detail: data.detail, refresh })}
        </>
      ) : null}
    </Box>
  );
}
