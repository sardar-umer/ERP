import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TablePagination, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { Check as ApproveIcon, Close as RejectIcon, EditNote as EditIcon, ListAlt as DetailsIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { MERGERS_URL, MergerDecisionWindow, MergerDetailsWindow, MergerWindow } from './SocietyMergerWindows';
import { ClosingActions, ClosingStatus, ClosingWindow, isClosingWindow } from './SocietyClosingWindows';
import { fmtDateTime, fmtMoney } from './societyFormat';

const PAGE_SIZES = [25, 50, 100, 200];
const STATES = { pending: ['Pending', 'warning'], approved: ['Approved', 'success'], rejected: ['Rejected', 'error'], deleted: ['Withdrawn', 'default'] };
const TABLE_LINES = { '& th, & td': { border: 1, borderColor: 'divider', verticalAlign: 'top' }, '& th': { fontWeight: 700 } };

const mergedInto = (r) => {
  if (!r.targets.length && r.taj?.lines.length) return r.taj.lines.map((t) => [t.customer, t.name, fmtMoney(t.amount)].filter(Boolean).join(' | ')).join(', ');
  if (r.targets.length) return r.targets.map((t) => [t.code, t.name, r.source === 'tovus' ? fmtMoney(t.amount) : ''].filter(Boolean).join(' | ')).join(', ');
  return r.targetsUnclear ? `Customer codes as written in the Taj ERP: ${r.targetsUnclear}` : 'Not given by the Taj ERP';
};

/** Merger requests. Create page: make and change them; Approve Request page: also approve and reject */
function SocietyMergers({ canDecide }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState({ search: '', state: '', page: 0, limit: PAGE_SIZES[0] });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [open, setOpen] = useState(null); // { window: 'create' | 'edit' | 'details' | 'approve' | 'reject', row }
  const latest = useRef(0);

  const load = useCallback(async ({ refresh = false } = {}) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get(MERGERS_URL, { params: { ...query, page: query.page + 1, ...(refresh ? { refresh: 1 } : {}) } });
      if (mine !== latest.current) return;
      setData(res.data.data);
      setError('');
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the merger requests');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [query]);
  useEffect(() => { load(); }, [load]);

  const refreshing = Boolean(data?.sync?.refreshing);
  useEffect(() => {
    if (!refreshing) return undefined;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [refreshing, load]);

  const openWindow = (window, row) => { setSaved(''); setOpen({ window, row }); };
  const close = () => setOpen(null);
  const onSaved = (message) => { close(); setSaved(message); load(); };
  const rows = data?.requests || [];
  const total = data?.total || 0;
  const canEdit = Boolean(data?.canEdit);
  const on = Boolean(data?.on); // carried out in Tovus

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} justifyContent="space-between" spacing={1.5} sx={{ pb: 2, mb: 1, borderBottom: 1, borderColor: 'divider' }}>
        <Typography fontWeight={700}>Merger Requests</Typography>
        <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1} onSubmit={(e) => { e.preventDefault(); setQuery((q) => ({ ...q, search: search.trim(), page: 0 })); }}>
          <TextField size="small" label="Order no. or customer name" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 230 }} />
          <TextField select size="small" label="Status" value={query.state} sx={{ minWidth: 130 }} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}
            onChange={(e) => { const state = e.target.value; setQuery((q) => ({ ...q, state, page: 0 })); }}>
            <MenuItem value="">All</MenuItem>
            {Object.entries(STATES).map(([key, [label]]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="outlined">Search</Button>
          {!canDecide && canEdit ? <Button variant="contained" onClick={() => openWindow('create')}>Create</Button> : null}
        </Stack>
      </Stack>
      <Box sx={{ height: 4, mb: 1 }}>{loading || refreshing ? <LinearProgress /> : null}</Box>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {data?.sync?.lastError ? <Alert severity="warning" sx={{ mb: 2 }}>The Taj ERP did not give a new list, so its mergers here may be old. {data.sync.lastError}</Alert> : null}
      {saved ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved('')}>{saved}</Alert> : null}

      {data ? (
        <>
          <TableContainer>
            <Table size="small" sx={TABLE_LINES}>
              <TableHead>
                <TableRow>
                  {['Request ID', 'Orders To Merge', 'Customer To Merge Into'].map((h) => <TableCell key={h}>{h}</TableCell>)}
                  <TableCell align="right">Amount</TableCell>
                  <TableCell align="right">Merger Fee</TableCell>
                  {['Created Date', 'Status', 'Actions'].map((h) => <TableCell key={h}>{h}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => {
                  const own = r.source === 'tovus';
                  const [label, color] = STATES[r.state];
                  const name = own ? `TM-${r.requestNumber}` : '';
                  return (
                    <TableRow key={r._id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {own ? <Link component="button" type="button" fontWeight={700} underline="hover" onClick={() => openWindow('details', r)}>{name}</Link> : <Typography variant="body2" color="text.secondary">In the Taj ERP</Typography>}
                      </TableCell>
                      <TableCell>
                        {r.client.name || 'No name'} |{' '}
                        {r.orders.map((o, i) => (
                          <React.Fragment key={o.orderNumber}>{i ? ', ' : ''}<Link component={RouterLink} underline="hover" to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${o.orderNumber}`}>{o.orderCode}</Link></React.Fragment>
                        ))}
                      </TableCell>
                      <TableCell sx={{ overflowWrap: 'anywhere', ...(own || r.targets.length ? {} : { color: 'text.secondary' }) }}>{mergedInto(r)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {own ? fmtMoney(r.amount) : r.taj?.lines.length ? fmtMoney(r.taj.lines.reduce((s, t) => s + t.amount, 0)) : '—'}
                        {!own && r.paid !== null ? <Typography variant="caption" color="text.secondary" display="block">Paid {fmtMoney(r.paid)}</Typography> : null}
                      </TableCell>
                      <TableCell align="right">{own ? fmtMoney(r.fee) : r.taj ? fmtMoney(r.taj.fee) : '—'}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt || r.taj?.createdAt)}</TableCell>
                      <TableCell>{on && own ? <ClosingStatus row={r} /> : <Chip size="small" color={color} label={label} />}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {on && own ? (
                          <ClosingActions row={r} canEdit={canEdit} onOpen={openWindow}>
                            {canEdit && r.state === 'pending' && (r.canSend || (r.approval?.state === 'pending' && r.approval.stage === 0)) ? <Tooltip title="Edit"><IconButton size="small" color="warning" aria-label={`Edit ${name}`} onClick={() => openWindow('edit', r)}><EditIcon fontSize="small" /></IconButton></Tooltip> : null}
                          </ClosingActions>
                        ) : null}
                        {on && !own && r.state === 'pending' && canEdit ? <Tooltip title="Go on with this merger in Tovus"><Button size="small" variant="outlined" aria-label={`Start merger of order ${r.orders[0].orderCode}`} onClick={() => openWindow('create', r)}>Start</Button></Tooltip> : null}
                        {!on && own && r.state === 'pending' && canEdit ? (
                          <>
                            {canDecide ? (
                              <>
                                <Tooltip title="Approve"><IconButton size="small" color="success" aria-label={`Approve ${name}`} onClick={() => openWindow('approve', r)}><ApproveIcon /></IconButton></Tooltip>
                                <Tooltip title="Reject"><IconButton size="small" color="error" aria-label={`Reject ${name}`} onClick={() => openWindow('reject', r)}><RejectIcon /></IconButton></Tooltip>
                              </>
                            ) : null}
                            <Tooltip title="Edit"><IconButton size="small" color="warning" aria-label={`Edit ${name}`} onClick={() => openWindow('edit', r)}><EditIcon /></IconButton></Tooltip>
                          </>
                        ) : null}
                        {!on && own ? <Tooltip title="Details"><IconButton size="small" color="primary" aria-label={`Details of ${name}`} onClick={() => openWindow('details', r)}><DetailsIcon /></IconButton></Tooltip> : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!rows.length ? <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>{query.search || query.state ? 'No merger request matches this search.' : 'There are no merger requests yet.'}</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={total} page={Math.min(query.page, Math.max(0, Math.ceil(total / query.limit) - 1))} rowsPerPage={query.limit} rowsPerPageOptions={PAGE_SIZES}
            onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))} onRowsPerPageChange={(e) => { const limit = Number(e.target.value); setQuery((q) => ({ ...q, limit, page: 0 })); }} />
          {on ? null : <Stack direction="row" alignItems="center" spacing={1}>
            <Typography variant="body2" color="text.secondary">Taj ERP mergers {data.sync?.lastSuccessAt ? `read ${fmtDateTime(data.sync.lastSuccessAt)}` : 'not read yet'}</Typography>
            <Button size="small" startIcon={<RefreshIcon />} disabled={refreshing} onClick={() => load({ refresh: true })}>Refresh</Button>
          </Stack>}
          <Typography variant="body2" color="text.secondary">
            {on ? `${data.inTovus} made in Tovus, ${total - data.inTovus} orders from the Taj ERP. Press Start to go on with a merger that the Taj ERP left open.` : null}
            {on ? null : `${data.inTovus} made in Tovus, ${total - data.inTovus} in the Taj ERP, whose API does not give the request number, merger fee, date or the amount per customer. Those are approved in the Taj ERP.`}
          </Typography>
        </>
      ) : null}

      {open?.window === 'create' ? <MergerWindow on={on} taj={open.row?.taj} onClose={close} onSaved={onSaved} /> : null}
      {open?.window === 'edit' ? <MergerWindow on={on} request={open.row} onClose={close} onSaved={onSaved} /> : null}
      {on && isClosingWindow(open?.window) ? <ClosingWindow window={open.window} row={open.row} url={MERGERS_URL} onClose={close} onSaved={onSaved} /> : null}
      {!on && open?.window === 'details' ? <MergerDetailsWindow request={open.row} onClose={close} /> : null}
      {!on && (open?.window === 'approve' || open?.window === 'reject') ? <MergerDecisionWindow request={open.row} action={open.window} onClose={close} onSaved={onSaved} /> : null}
    </Paper>
  );
}

export const MergerCreatePage = () => <SocietyMergers canDecide={false} />;
export const MergerApprovePage = () => <SocietyMergers canDecide />;
