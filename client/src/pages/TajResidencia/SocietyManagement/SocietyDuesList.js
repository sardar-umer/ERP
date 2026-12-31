import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TablePagination, TableRow, TableSortLabel, TextField, Typography
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { FileDownload as ExportIcon, Search as SearchIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { fmtDay, fmtRupees } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

const BASE = '/taj-residencia/society-management';
const TEAL = '#36c6d3'; // the Taj ERP's own color, so staff recognise the page
const PAGE_SIZES = [25, 50, 100, 200];
const NO_SEARCH = { order: '', customer: '', cnic: '', block: '', status: 'POSTED', show: 'overdue' };
const COLUMNS = [
  { key: 'orderNumber', label: 'Order' },
  { key: 'customerName', label: 'Customer' },
  { label: 'Plot' },
  { key: 'lateCount', label: 'Late installments', right: true },
  { key: 'oldestDue', label: 'Oldest due date' },
  { key: 'overdue', label: 'Overdue (Rs)', right: true },
  { key: 'surcharge', label: 'Surcharge (Rs)', right: true },
  { key: 'payable', label: 'Payable now (Rs)', right: true },
  { key: 'notDue', label: 'Not due yet (Rs)', right: true }
];

/** Who owes what today; click an order for its unpaid installments */
export default function SocietyDuesList({ onOpen }) {
  const [form, setForm] = useState(NO_SEARCH);
  const [query, setQuery] = useState({ ...NO_SEARCH, sortBy: 'payable', sortDir: 'desc', page: 0, limit: 50 });
  const [choices, setChoices] = useState({ statuses: ['POSTED'], blocks: [] });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError('');
    try {
      const res = await api.get(`${BASE}/dues`, { params: { ...query, page: query.page + 1 } });
      if (mine === latest.current) setData(res.data?.data || null);
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the dues');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [query]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api.get(`${BASE}/sales-orders/filters`).then((res) => setChoices((c) => ({ ...c, ...res.data?.data }))).catch(() => {}); // the search works without them
  }, []);

  const search = (e) => {
    e.preventDefault();
    setQuery((q) => ({ ...q, ...form, page: 0 }));
  };
  const sortBy = (key) => setQuery((q) => ({
    ...q, page: 0, sortBy: key, sortDir: q.sortBy === key && q.sortDir === 'desc' ? 'asc' : 'desc'
  }));
  const field = (name) => ({ size: 'small', value: form[name], onChange: (e) => setForm((f) => ({ ...f, [name]: e.target.value })) });

  const exportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      const res = await api.get(`${BASE}/dues/export`, { params: query, responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Society-Statement-of-Dues-${pakistanDay()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the dues');
    } finally {
      setExporting(false);
    }
  };

  const rows = data?.rows || [];
  const total = data?.total || 0;
  return (
    <Box>
      <Stack component="form" onSubmit={search} direction="row" flexWrap="wrap" useFlexGap spacing={1.5} sx={{ mb: 2 }}>
        <TextField label="Sales Order" {...field('order')} sx={{ width: { xs: '100%', sm: 130 } }} />
        <TextField label="Customer name or code" {...field('customer')} sx={{ width: { xs: '100%', sm: 220 } }} />
        <TextField label="CNIC" {...field('cnic')} sx={{ width: { xs: '100%', sm: 170 } }} />
        <TextField select label="Sector" {...field('block')} sx={{ width: { xs: '100%', sm: 160 } }}>
          <MenuItem value="">All sectors</MenuItem>
          {choices.blocks.map((b) => <MenuItem key={b} value={b}>{b}</MenuItem>)}
        </TextField>
        <TextField select label="Order status" {...field('status')} sx={{ width: { xs: '100%', sm: 190 } }}>
          <MenuItem value="">All statuses</MenuItem>
          {choices.statuses.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
        </TextField>
        <TextField select label="Show" {...field('show')} sx={{ width: { xs: '100%', sm: 230 } }}>
          <MenuItem value="overdue">Only orders with dues</MenuItem>
          <MenuItem value="all">All orders</MenuItem>
        </TextField>
        <Button type="submit" variant="contained" startIcon={<SearchIcon />}>Search</Button>
        <Button variant="outlined" onClick={exportExcel} disabled={exporting || !total} startIcon={exporting ? <CircularProgress size={14} /> : <ExportIcon />}>
          Export to Excel
        </Button>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {data?.notCopied ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {fmtRupees(data.notCopied)} matching orders are missing here: their installments are not copied from the Taj ERP yet. The Surcharge page has the button to copy them.
        </Alert>
      ) : null}
      {data ? (
        <Typography sx={{ mb: 1.5 }}>
          <b>{fmtRupees(total)}</b> orders · Overdue <b>Rs {fmtRupees(data.totals.overdue)}</b> · Surcharge <b>Rs {fmtRupees(data.totals.surcharge)}</b> · Payable now <Box component="b" sx={{ color: 'error.main' }}>Rs {fmtRupees(data.totals.payable)}</Box>
        </Typography>
      ) : null}

      <Paper variant="outlined">
        <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: alpha(TEAL, 0.3), '& th': { fontWeight: 700 }, '& th:first-of-type': { borderLeft: `5px solid ${TEAL}` } }}>
                {COLUMNS.map((c) => (
                  <TableCell key={c.label} align={c.right ? 'right' : 'left'} sortDirection={query.sortBy === c.key ? query.sortDir : false}>
                    {c.key ? (
                      <TableSortLabel active={query.sortBy === c.key} direction={query.sortBy === c.key ? query.sortDir : 'desc'} onClick={() => sortBy(c.key)}>{c.label}</TableSortLabel>
                    ) : c.label}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.orderNumber} hover onClick={() => onOpen(r.orderNumber)} sx={{ cursor: 'pointer', '& td': { verticalAlign: 'top' } }}>
                  <TableCell>
                    <Link component="button" type="button" fontWeight={700} underline="hover">{r.orderCode}</Link>
                    <Typography variant="caption" color="text.secondary" display="block">{r.status}</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{r.customerName || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{r.cnic}</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{r.block || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{[r.plotSize, r.plotNumber].filter(Boolean).join(' | ')}</Typography>
                  </TableCell>
                  <TableCell align="right">{r.lateCount}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(r.oldestDue)}</TableCell>
                  <TableCell align="right">{fmtRupees(r.overdue)}</TableCell>
                  <TableCell align="right">{fmtRupees(r.surcharge)}</TableCell>
                  <TableCell align="right"><b>{fmtRupees(r.payable)}</b></TableCell>
                  <TableCell align="right">{fmtRupees(r.notDue)}</TableCell>
                </TableRow>
              ))}
              {data && !rows.length && !loading ? (
                <TableRow><TableCell colSpan={COLUMNS.length} align="center" sx={{ py: 5, color: 'text.secondary' }}>No order matches this search.</TableCell></TableRow>
              ) : null}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={total}
          page={Math.min(query.page, Math.max(0, Math.ceil(total / query.limit) - 1))}
          rowsPerPage={query.limit}
          rowsPerPageOptions={PAGE_SIZES}
          onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))}
          onRowsPerPageChange={(e) => setQuery((q) => ({ ...q, page: 0, limit: Number(e.target.value) }))}
          labelRowsPerPage="Orders per page"
          showFirstButton
          showLastButton
        />
      </Paper>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
        The list uses Tovus's last copy of the installments. Opening an order reads its figures from the Taj ERP again.
      </Typography>
    </Box>
  );
}
