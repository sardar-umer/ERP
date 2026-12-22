import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TablePagination, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { DeleteOutline as DeleteIcon, FastForward as ApproveIcon, Print as PrintIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { printOrderRequest } from './societyOrderRequestPrint';
import { BUYBACK, CANCELLATION, UPGRADE, requestsUrl } from './societyOrderRequestKinds';
import { ConfirmWindow, CreateWindow, NarrationWindow } from './SocietyOrderRequestWindows';
import SocietyUpgradeCreate, { ChangeCell } from './SocietyUpgradeCreate';
import { ClosingActions, ClosingStatus, ClosingWindow, isClosingWindow } from './SocietyClosingWindows';
import { fmtDateTime, fmtMoney } from './societyFormat';

const PAGE_SIZES = [25, 50, 100, 200];
const TABLE_LINES = { '& th, & td': { border: 1, borderColor: 'divider', verticalAlign: 'top' }, '& th': { fontWeight: 700 } };
const emptyText = (kind, view, steps) => {
  if (view === 'all') return `No ${kind.word} is in progress.`;
  return view === 'history' ? `There are no ${kind.plural} yet.` : `No ${kind.word} is waiting for ${steps[view]}.`;
};

// Gold and green of the Taj ERP, dark enough for white text
const PILL_COLORS = { waiting: '#8a6a1f', done: '#2e7d32', stopped: '#b3261e' };
const Pill = ({ kind, children }) => (
  <Box sx={{ bgcolor: PILL_COLORS[kind], color: '#fff', borderRadius: 5, px: 1.5, py: 0.25, fontSize: 12, textAlign: 'center', whiteSpace: 'nowrap' }}>{children}</Box>
);

const Status = ({ row, steps, kind }) => {
  // The Taj ERP's API gives only the order's status, not who has approved
  if (row.source === 'taj' && !(row.state === 'completed' && kind.completedMeansApproved)) {
    const waiting = row.state !== 'completed';
    return (
      <>
        <Pill kind={waiting ? 'waiting' : 'done'}>{waiting ? 'Awaiting Approval' : row.tajStatus}</Pill>
        <Typography variant="caption" color="text.secondary" display="block" textAlign="center">In the Taj ERP{waiting ? ', step not given' : ''}</Typography>
      </>
    );
  }
  const given = row.source === 'taj' ? steps.length : row.stage;
  return (
    <Stack spacing={0.4}>
      {row.state === 'deleted' ? <Pill kind="stopped">Deleted</Pill> : null}
      {steps.map((s, i) => {
        if (i < given) return <Pill key={s} kind="done">Approved By {s}</Pill>;
        return row.state === 'deleted' ? null : <Pill key={s} kind="waiting">Awaiting Approval By {s}</Pill>;
      })}
    </Stack>
  );
};

/** One list of requests (buyback, cancellation, or upgrade and downgrade). view: 'all' (Create page), 'history', or the step (0-2) whose requests are approved here */
function SocietyOrderRequests({ kind, view }) {
  const isStep = typeof view === 'number';
  const [form, setForm] = useState({ order: '', customer: '' });
  const [query, setQuery] = useState({ state: '', order: '', customer: '', page: 0, limit: PAGE_SIZES[0] });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [printing, setPrinting] = useState(null); // _id of the row
  const on = Boolean(data?.on); // carried out in Tovus
  const readsTaj = Boolean(data?.sync); // the Taj ERP is still the master
  const [open, setOpen] = useState(null); // { window: 'create' | 'narration' | 'approve' | 'delete', row }
  const latest = useRef(0);

  const load = useCallback(async ({ refresh = false } = {}) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get(requestsUrl(kind), { params: { ...query, page: query.page + 1, view, ...(refresh ? { refresh: 1 } : {}) } });
      if (mine !== latest.current) return;
      setData(res.data.data);
      setError('');
      // The last row of the last page is gone: go to the page before it
      const lastPage = Math.max(0, Math.ceil(res.data.data.total / query.limit) - 1);
      if (query.page > lastPage) setQuery((q) => ({ ...q, page: lastPage }));
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || `Could not load the ${kind.plural}`);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [query, view, kind]);
  useEffect(() => { load(); }, [load]);

  // The Taj ERP needs minutes for these orders: the last copy stays until then
  const refreshing = Boolean(data?.sync?.refreshing);
  useEffect(() => {
    if (!refreshing) return undefined;
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [refreshing, load]);

  const search = (e) => {
    e.preventDefault();
    setQuery((q) => ({ ...q, order: form.order.trim(), customer: form.customer.trim(), page: 0 }));
  };
  const openWindow = (window, row) => { setSaved(''); setOpen({ window, row }); };
  const close = () => setOpen(null);
  const onSaved = (message) => { close(); setSaved(message); load(); };

  const print = async (row) => {
    setPrinting(row._id);
    setError('');
    try {
      const res = await api.get(`/taj-residencia/society-management/sales-orders/${row.orderNumber}`);
      const result = printOrderRequest({ kind, request: row, steps: on && row.approval ? row.approval.stages.map((s) => s.name) : steps, ...res.data.data });
      if (result?.ok === false) setError(result.message);
    } catch (err) {
      setError(err.response?.data?.message || `Could not print this ${kind.word}`);
    } finally {
      setPrinting(null);
    }
  };

  const rows = data?.requests || [];
  const total = data?.total || 0;
  const steps = data?.steps || [];
  const canEdit = Boolean(data?.canEdit);
  const hasActions = on || canEdit || view === 'history';
  const columns = 5 + (kind.hasChange ? 1 : 0) + (on ? 1 : 0) + (hasActions ? 1 : 0);

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', lg: 'row' }} alignItems={{ lg: 'center' }} justifyContent="space-between" spacing={1.5}
        sx={{ pb: 2, mb: 1, borderBottom: 1, borderColor: 'divider' }}>
        <Typography fontWeight={700} sx={{ textTransform: 'uppercase' }}>{kind.title}</Typography>
        <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1} onSubmit={search}>
          <TextField size="small" label="Search order code" value={form.order} onChange={(e) => { const { value } = e.target; setForm((f) => ({ ...f, order: value })); }} />
          <TextField size="small" label="Search customer name" value={form.customer} onChange={(e) => { const { value } = e.target; setForm((f) => ({ ...f, customer: value })); }} />
          {view === 'history' ? (
            <TextField select size="small" label="Status" value={query.state} sx={{ minWidth: 150 }} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}
              onChange={(e) => { const state = e.target.value; setQuery((q) => ({ ...q, state, page: 0 })); }}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="in_progress">Awaiting approval</MenuItem>
              <MenuItem value="completed">{kind.completedMeansApproved ? 'Approved' : 'Completed'}</MenuItem>
              {on ? <MenuItem value="rejected">Rejected</MenuItem> : null}
              <MenuItem value="deleted">{on ? 'Withdrawn' : 'Deleted'}</MenuItem>
            </TextField>
          ) : null}
          <TextField select size="small" label="Number of records" value={query.limit} sx={{ minWidth: 150 }}
            onChange={(e) => { const limit = Number(e.target.value); setQuery((q) => ({ ...q, limit, page: 0 })); }}>
            {PAGE_SIZES.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="outlined">Search</Button>
          {(view === 'all' || (view === 'history' && kind.createInHistory)) && canEdit ? <Button variant="contained" onClick={() => openWindow('create')}>Create</Button> : null}
        </Stack>
      </Stack>
      <Box sx={{ height: 4, mb: 1 }}>{loading && !refreshing ? <LinearProgress /> : null}</Box>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {refreshing ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          Reading the {kind.word} orders from the Taj ERP. This takes {kind.readingTime}; the list below is the last copy and updates by itself.
        </Alert>
      ) : null}
      {data?.sync?.lastError ? (
        <Alert severity="warning" sx={{ mb: 2 }}>The Taj ERP did not give a new list, so this one may be old. {data.sync.lastError}</Alert>
      ) : null}
      {saved ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved('')}>{saved}</Alert> : null}

      {data ? (
        <>
          <TableContainer>
            <Table size="small" sx={TABLE_LINES}>
              <TableHead>
                <TableRow>
                  <TableCell>Order Code</TableCell>
                  <TableCell>Customer</TableCell>
                  {kind.hasChange ? <TableCell>Change</TableCell> : null}
                  <TableCell sx={on ? { minWidth: 210 } : undefined}>Narration</TableCell>
                  {on ? <TableCell align="right">Due to customer</TableCell> : null}
                  <TableCell sx={{ width: on ? 210 : 290 }}>Status</TableCell>
                  <TableCell>Created</TableCell>
                  {hasActions ? <TableCell sx={{ width: on ? 200 : 130 }}>Actions</TableCell> : null}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r._id} hover>
                    <TableCell>
                      <Link component={RouterLink} underline="hover" to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${r.orderNumber}`}>{r.orderCode}</Link>
                    </TableCell>
                    <TableCell>{r.customerName || '—'}</TableCell>
                    {kind.hasChange ? <TableCell sx={{ minWidth: 260 }}><ChangeCell change={r.change} /></TableCell> : null}
                    <TableCell>
                      {on ? <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{r.narration || r.taj?.narration || '—'}</Typography> : r.source === 'tovus'
                        ? <Link component="button" type="button" variant="body2" underline="hover" onClick={() => openWindow('narration', r)}>View Narration</Link>
                        : <Typography variant="body2" color="text.secondary">In the Taj ERP</Typography>}
                    </TableCell>
                    {on ? (
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {r.source === 'tovus' && !(r.kind === 'cancellation' && r.refund === null) ? fmtMoney(r.due) : '—'}
                        {r.source === 'tovus' && r.state === 'completed' && r.left > 0 ? <Typography variant="caption" color="warning.main" display="block">{fmtMoney(r.left)} not paid yet</Typography> : null}
                      </TableCell>
                    ) : null}
                    <TableCell>{on && r.source === 'tovus' ? <ClosingStatus row={r} /> : <Status row={r} steps={steps} kind={kind} />}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt || r.taj?.createdAt)}</TableCell>
                    {hasActions ? (
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {on && r.source === 'tovus' ? <ClosingActions row={r} canEdit={canEdit} onOpen={openWindow} /> : null}
                        {view === 'history' && r.state === 'completed' ? (
                          <Tooltip title="Print">
                            <span>
                              <IconButton size="small" color="primary" disabled={Boolean(printing)} aria-label={`Print order ${r.orderCode}`} onClick={() => print(r)}>
                                {printing === r._id ? <CircularProgress size={20} /> : <PrintIcon />}
                              </IconButton>
                            </span>
                          </Tooltip>
                        ) : view === 'history' ? kind.createInHistory && canEdit && r.source === 'tovus' && r.state === 'in_progress' && (
                          <Tooltip title="Delete">
                            <IconButton size="small" color="error" aria-label={`Delete order ${r.orderCode}`} onClick={() => openWindow('delete', r)}><DeleteIcon /></IconButton>
                          </Tooltip>
                        ) : on && r.source === 'tovus' ? null : r.source === 'taj' ? canEdit && (
                          <Tooltip title={on ? 'Go on with this request in Tovus' : 'Make a request for this order in Tovus'}>
                            <Button size="small" variant="outlined" aria-label={`Start request for order ${r.orderCode}`} onClick={() => openWindow('create', r)}>Start</Button>
                          </Tooltip>
                        ) : (
                          <>
                            {isStep ? (
                              <Tooltip title="Approve">
                                <IconButton size="small" color="primary" aria-label={`Approve order ${r.orderCode}`} onClick={() => openWindow('approve', r)}><ApproveIcon /></IconButton>
                              </Tooltip>
                            ) : null}
                            <Tooltip title="Delete">
                              <IconButton size="small" color="error" aria-label={`Delete order ${r.orderCode}`} onClick={() => openWindow('delete', r)}><DeleteIcon /></IconButton>
                            </Tooltip>
                          </>
                        )}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
                {!rows.length ? (
                  <TableRow>
                    <TableCell colSpan={columns} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                      {query.order || query.customer || query.state ? `No ${kind.word} matches this search.` : emptyText(kind, view, steps)}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={total} page={total ? Math.min(query.page, Math.ceil(total / query.limit) - 1) : 0}
            rowsPerPage={query.limit} rowsPerPageOptions={[]} onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))} />
          {!isStep && !on && readsTaj ? (
            <Stack direction="row" alignItems="center" spacing={1}>
              <Typography variant="body2" color="text.secondary">
                Taj ERP orders {data.sync?.lastSuccessAt ? `read ${fmtDateTime(data.sync.lastSuccessAt)}` : 'not fully read yet'}
              </Typography>
              <Button size="small" startIcon={<RefreshIcon />} disabled={refreshing} onClick={() => load({ refresh: true })}>Refresh</Button>
            </Stack>
          ) : null}
          <Typography variant="body2" color="text.secondary">
            {on ? (isStep ? 'Requests that wait at this step of the Approval Master.' : `${data.inTovus} made in Tovus, ${total - data.inTovus} from the Taj ERP. Press Start to go on with one that the Taj ERP left open.`) : isStep
              ? (readsTaj ? 'Only requests made in Tovus are approved here. Requests made in the Taj ERP are approved there.' : 'Requests that wait at this step.')
              : `${data.inTovus} made in Tovus, ${total - data.inTovus} ${readsTaj ? 'in the Taj ERP, whose API gives no narration, date or approval step' : 'from the Taj ERP'}.`}
          </Typography>
        </>
      ) : null}

      {open?.window === 'create' && kind.hasChange ? <SocietyUpgradeCreate onClose={close} onSaved={onSaved} /> : null}
      {open?.window === 'create' && !kind.hasChange ? <CreateWindow kind={kind} startWith={open.row?.orderCode || ''} on={on} taj={open.row?.taj} onClose={close} onSaved={onSaved} /> : null}
      {open?.window === 'narration' ? <NarrationWindow kind={kind} request={open.row} steps={steps} onClose={close} /> : null}
      {on && isClosingWindow(open?.window) ? <ClosingWindow window={open.window} row={open.row} url={requestsUrl(kind)} onClose={close} onSaved={onSaved} /> : null}
      {!on && (open?.window === 'approve' || open?.window === 'delete') ? (
        <ConfirmWindow kind={kind} request={open.row} action={open.window} step={view} steps={steps} onClose={close} onSaved={onSaved} />
      ) : null}
    </Paper>
  );
}

export const BuybackCreatePage = () => <SocietyOrderRequests kind={BUYBACK} view="all" />;
export const BuybackApprovalPage = () => <SocietyOrderRequests kind={BUYBACK} view={0} />;
export const BuybackFinancePage = () => <SocietyOrderRequests kind={BUYBACK} view={1} />;
export const BuybackFinanceSupervisorPage = () => <SocietyOrderRequests kind={BUYBACK} view={2} />;
export const BuybackHistoryPage = () => <SocietyOrderRequests kind={BUYBACK} view="history" />;

export const CancellationCreatePage = () => <SocietyOrderRequests kind={CANCELLATION} view="all" />;
export const CancellationSupervisorPage = () => <SocietyOrderRequests kind={CANCELLATION} view={0} />;
export const CancellationFinancePage = () => <SocietyOrderRequests kind={CANCELLATION} view={1} />;
export const CancellationFinanceSupervisorPage = () => <SocietyOrderRequests kind={CANCELLATION} view={2} />;
export const CancellationHistoryPage = () => <SocietyOrderRequests kind={CANCELLATION} view="history" />;

export const UpgradeCreatePage = () => <SocietyOrderRequests kind={UPGRADE} view="history" />;
export const UpgradeSupervisorPage = () => <SocietyOrderRequests kind={UPGRADE} view={0} />;
export const UpgradeFinancePage = () => <SocietyOrderRequests kind={UPGRADE} view={1} />;
