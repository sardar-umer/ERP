import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Grid, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Add as AddIcon, CheckCircle as DoneIcon, FileDownload as ExportIcon, PhotoCamera as PhotoIcon, RadioButtonUnchecked as LaterIcon,
  Print as PrintIcon, Refresh as RefreshIcon, Schedule as WaitingIcon, SkipNext as ApproveIcon, SkipPrevious as SendBackIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import SocietyTransferCreate from './SocietyTransferCreate';
import { APPROVAL_STATES, DecideWindow, DetailsWindow, SendTransferWindow } from './SocietyApprovalDocuments';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';

const BASE = '/taj-residencia/society-management/transfers';
const NO_SAVING = 'Not available yet: the Taj ERP has no API for approving transfers. Approve it in the Taj ERP.';
const NO_LETTER = 'Not available yet: the wording of the intimation letter has to be given first.';
const STEPS = ['T&R', 'T&R Supervisor', 'Finance', 'Finance Supervisor'];
const STAGES = [...STEPS, 'Legal, Tax or Audit'];
// A thin line between the columns, and a stronger one between transfers: each takes several lines of text
const TABLE_LINES = {
  '& th:not(:last-of-type), & td:not(:last-of-type)': { borderRight: 1, borderRightColor: 'divider' },
  '& th, & td': { borderBottom: 2, borderBottomColor: 'text.disabled' }
};
const EMPTY_FILTERS = { order: '', customer: '', type: '', from: '', to: '' };

const Line = ({ label, children }) => (
  <Stack direction="row" justifyContent="space-between" spacing={1}>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="body2" align="right" sx={{ overflowWrap: 'anywhere' }}>{children || '—'}</Typography>
  </Stack>
);

const Photo = ({ label }) => (
  <Tooltip title={`${label} is in the Taj ERP. Its API does not give pictures yet.`}>
    <Chip size="small" variant="outlined" icon={<PhotoIcon />} label={label} sx={{ mt: 0.5 }} />
  </Tooltip>
);

const Person = ({ person, photo }) => (
  <>
    {person.tajId ? (
      <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/customers?view=${person.tajId}`} fontWeight={700} underline="hover">{person.name || 'No name'}</Link>
    ) : <Typography variant="body2" fontWeight={700}>{person.name || '—'}</Typography>}
    <Line label="Code">{person.code}</Line>
    <Line label="CNIC">{person.cnic}</Line>
    <Line label="Phone">{person.mobile}</Line>
    {photo ? <Photo label={photo} /> : null}
  </>
);

const feeState = (t) => {
  const settled = t.feePaid + t.feeDiscount;
  if (!t.fee) return settled ? { label: 'Paid', color: 'success' } : { label: 'No fee set', color: 'default' };
  if (settled >= t.fee) return { label: t.feePaid ? 'Paid' : 'Waived', color: 'success' };
  return settled ? { label: 'Partly paid', color: 'warning' } : { label: 'Not paid', color: 'error' };
};

const Progress = ({ stage }) => (
  <Stack spacing={0.25}>
    {STEPS.map((label, i) => {
      const state = i < stage ? { Icon: DoneIcon, color: 'success.main', text: i === 0 ? 'Cleared' : 'Approved' }
        : i === stage ? { Icon: WaitingIcon, color: 'warning.main', text: 'Waiting' }
          : { Icon: LaterIcon, color: 'text.disabled', text: 'Later' };
      return (
        <Stack key={label} direction="row" alignItems="center" spacing={0.75}>
          <state.Icon sx={{ fontSize: 16, color: state.color }} />
          <Typography variant="body2" sx={{ flex: 1, whiteSpace: 'nowrap', fontWeight: i === stage ? 700 : 400 }}>{label}</Typography>
          <Typography variant="caption" sx={{ color: state.color }}>{state.text}</Typography>
        </Stack>
      );
    })}
  </Stack>
);

/** The approval in Tovus (Approval Master), beside the Taj ERP's own */
const TovusApproval = ({ transfer: t, canEdit, onOpen }) => {
  const a = t.approval;
  const [label, color] = a ? APPROVAL_STATES[a.state] : [];
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider', mt: 1, pt: 0.75 }}>
      <Typography variant="caption" color="text.secondary" display="block">Approval in Tovus</Typography>
      {a ? (
        <>
          <Chip size="small" color={color} label={a.state === 'pending' ? `${a.stage} of ${a.stages.length} approved` : label} onClick={() => onOpen('details', t)} aria-label={`Approval of transfer ${t.tajId}`} />
          {a.state === 'pending' ? <Typography variant="caption" display="block">Waiting for {a.stages[a.stage].authorityName}</Typography> : null}
          {a.transfer.isChanged && a.state !== 'rejected' ? <Typography variant="caption" color="error" display="block">Changed in the Taj ERP after it was sent</Typography> : null}
          {a.canDecide ? (
            <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
              <Button size="small" variant="contained" aria-label={`Approve transfer ${t.tajId} in Tovus`} onClick={() => onOpen('approve', t)}>Approve</Button>
              <Button size="small" color="error" aria-label={`Reject transfer ${t.tajId} in Tovus`} onClick={() => onOpen('reject', t)}>Reject</Button>
            </Stack>
          ) : null}
        </>
      ) : null}
      {canEdit && (!a || a.state === 'rejected') ? (
        <Button size="small" variant="outlined" sx={{ display: 'block', mt: 0.5 }} aria-label={`Send transfer ${t.tajId} for approval`} onClick={() => onOpen('send', t)}>{a ? 'Send Again' : 'Send for Approval'}</Button>
      ) : null}
      {!a && !canEdit ? <Typography variant="caption">Not sent yet</Typography> : null}
    </Box>
  );
};

/**
 * Society Management → Transfer: plot transfers in progress, one page per approval step of the Taj ERP, with the approval in Tovus.
 * step: null = all transfers; 1-4 = the page of that step. special: only the Special Transfer ones.
 * letter: the Intimation Letter page (all special transfers, with the letter as action).
 */
function SocietyTransfers({ step = null, special = false, letter = false }) {
  const showsAll = step === null;
  const isCreate = showsAll && !letter;
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [query, setQuery] = useState({ filters: EMPTY_FILTERS, view: showsAll ? {} : { stage: step }, page: 0, limit: 25 });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [open, setOpen] = useState(null); // approval window: { window, row }
  const latest = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery((q) => (JSON.stringify(q.filters) === JSON.stringify(filters) ? q : { ...q, filters, page: 0 }));
    }, 350);
    return () => clearTimeout(t);
  }, [filters]);

  const load = useCallback(async (refresh = false) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get(BASE, {
        params: { ...query.filters, ...query.view, ...(special ? { special: 'yes' } : {}), page: query.page + 1, limit: query.limit, ...(refresh ? { refresh: 1 } : {}) }
      });
      if (mine !== latest.current) return;
      setData(res.data?.data || null);
      setError('');
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the transfers');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [query, special]);
  useEffect(() => { load(); }, [load]);

  // The Taj ERP needs up to 20 seconds for a new list: the old one stays until then
  const refreshing = Boolean(data?.sync?.refreshing);
  useEffect(() => {
    if (!refreshing) return undefined;
    const t = setInterval(() => load(), 4000);
    return () => clearInterval(t);
  }, [refreshing, load]);

  const exportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      const res = await api.get(`${BASE}/export`, { params: { ...query.filters, ...query.view, ...(special ? { special: 'yes' } : {}) }, responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Society-${special ? 'Special-' : ''}Transfers-${new Date().toLocaleDateString('en-CA')}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the transfers');
    } finally {
      setExporting(false);
    }
  };

  const onOpen = (window, row) => { setSaved(''); setOpen({ window, row }); };
  const windowProps = { onClose: () => setOpen(null), onSaved: (message) => { setOpen(null); setSaved(message); load(); } };
  const counts = data?.stageCounts || [0, 0, 0, 0, 0];
  const from = (i) => counts.slice(i).reduce((s, n) => s + n, 0);
  const views = showsAll
    ? [{ label: 'All', n: from(0), view: {} }, ...STAGES.map((label, i) => ({ label: `At ${label}`, n: counts[i], view: { stage: i } }))]
    : [{ label: 'Waiting here', n: counts[step], view: { stage: step } }, ...(step < 4 ? [{ label: 'Waiting here and passed on', n: from(step), view: { reached: step } }] : [])];
  const setFilter = (key) => (e) => { const { value } = e.target; setFilters((f) => ({ ...f, [key]: value })); };
  const filtered = Object.values(query.filters).some((v) => String(v).trim());
  const transfers = data?.transfers || [];
  const sync = data?.sync;

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
          {views.map((v) => {
            const active = JSON.stringify(query.view) === JSON.stringify(v.view);
            return (
              <Chip key={v.label} label={`${v.label} (${v.n})`} color={active ? 'primary' : 'default'} variant={active ? 'filled' : 'outlined'}
                aria-pressed={active} onClick={() => setQuery((q) => ({ ...q, view: v.view, page: 0 }))} />
            );
          })}
        </Stack>
        <Stack direction="row" spacing={1}>
          <Button size="small" onClick={() => load(true)} disabled={refreshing} startIcon={refreshing ? <CircularProgress size={14} /> : <RefreshIcon />}>
            {refreshing ? 'Reading…' : 'Refresh'}
          </Button>
          <Button size="small" variant="outlined" onClick={exportExcel} disabled={exporting || !data?.total}
            startIcon={exporting ? <CircularProgress size={14} /> : <ExportIcon />}>
            Export
          </Button>
          {isCreate ? <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>Create</Button> : null}
        </Stack>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {saved ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved('')}>{saved}</Alert> : null}
      {sync?.lastError ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The Taj ERP did not give a new list{sync.lastSuccessAt ? `, so this is the one of ${fmtDateTime(sync.lastSuccessAt)}` : ''}. {sync.lastError}
        </Alert>
      ) : null}

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={6} md={2}><TextField fullWidth size="small" label="Order code" value={filters.order} onChange={setFilter('order')} /></Grid>
          <Grid item xs={12} sm={6} md={3}><TextField fullWidth size="small" label="Seller or purchaser (name, code, CNIC)" value={filters.customer} onChange={setFilter('customer')} /></Grid>
          <Grid item xs={12} sm={4} md={3}>
            <TextField select fullWidth size="small" label="Type" value={filters.type} onChange={setFilter('type')} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
              <MenuItem value="">All types</MenuItem>
              {(data?.types || []).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={4} md={2}><TextField fullWidth size="small" type="date" label="Transfer date from" value={filters.from} onChange={setFilter('from')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={6} sm={4} md={2}><TextField fullWidth size="small" type="date" label="Transfer date to" value={filters.to} onChange={setFilter('to')} InputLabelProps={{ shrink: true }} /></Grid>
        </Grid>
      </Paper>

      <Paper variant="outlined">
        <Box sx={{ height: 4 }}>{loading && !refreshing ? <LinearProgress /> : null}</Box>
        <TableContainer sx={{ maxHeight: '70vh' }}>
          <Table size="small" stickyHeader sx={TABLE_LINES}>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell>Transfer</TableCell>
                <TableCell>Seller</TableCell>
                <TableCell>Purchaser</TableCell>
                <TableCell>Fee and tax</TableCell>
                <TableCell>Progress in the Taj ERP</TableCell>
                <TableCell>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {transfers.map((t) => {
                const fee = feeState(t);
                return (
                  <TableRow key={t.tajId} hover sx={{ '& td': { verticalAlign: 'top', py: 1.5 } }}>
                    <TableCell sx={{ minWidth: 190 }}>
                      <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${t.orderCode}`} fontWeight={700} underline="hover">
                        Order {t.orderCode}
                      </Link>
                      <Line label="Transfer ID">{t.tajId}</Line>
                      <Line label="Type">{t.typeName}</Line>
                      <Line label="Size">{t.plotSize}</Line>
                      <Line label="Date">{fmtDay(t.transferDate)}</Line>
                      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={0.5}>
                        {t.isSpecial && !special ? <Chip size="small" color="info" variant="outlined" label="Special" sx={{ mt: 0.5 }} /> : null}
                        {t.hasCombinedPhoto ? <Photo label="Combined photo" /> : null}
                      </Stack>
                      {t.notes ? <Typography variant="caption" color="text.secondary">Notes: {t.notes}</Typography> : null}
                    </TableCell>
                    <TableCell sx={{ minWidth: 180 }}><Person person={t.seller} photo={t.hasSellerPhoto ? 'Seller photo' : ''} /></TableCell>
                    <TableCell sx={{ minWidth: 180 }}><Person person={t.purchaser} photo={t.hasPurchaserPhoto ? 'Purchaser photo' : ''} /></TableCell>
                    <TableCell sx={{ minWidth: 190, maxWidth: 260 }}>
                      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                        <Typography variant="body2" fontWeight={700}>Rs {fmtMoney(t.fee)}</Typography>
                        <Chip size="small" variant="outlined" color={fee.color} label={fee.label} />
                      </Stack>
                      {t.feePaid ? <Line label="Paid">{fmtMoney(t.feePaid)}</Line> : null}
                      {t.feeDiscount ? <Line label="Discount">{fmtMoney(t.feeDiscount)}</Line> : null}
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
                        Tax: {t.taxNote || 'not recorded'}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ minWidth: 220 }}><Progress stage={t.stage} /><TovusApproval transfer={t} canEdit={Boolean(data.canEdit)} onOpen={onOpen} /></TableCell>
                    <TableCell>
                      {letter ? (
                        <Tooltip title={NO_LETTER}>
                          <span><Button size="small" variant="outlined" startIcon={<PrintIcon />} disabled aria-label={`Print letter of transfer ${t.tajId}`}>Letter</Button></span>
                        </Tooltip>
                      ) : t.stage === (step ?? 0) ? (
                        <Tooltip title={NO_SAVING}>
                          <Stack direction="row" component="span" sx={{ display: 'inline-flex' }}>
                            <IconButton size="small" disabled aria-label={`Approve transfer ${t.tajId}`}><ApproveIcon /></IconButton>
                            <IconButton size="small" disabled aria-label={`Send back transfer ${t.tajId}`}><SendBackIcon /></IconButton>
                          </Stack>
                        </Tooltip>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
              {data && !transfers.length ? (
                <TableRow>
                  <TableCell colSpan={6} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    {refreshing && !sync?.lastSuccessAt ? 'Reading the transfers from the Taj ERP. This takes up to 20 seconds.'
                      : filtered ? 'No transfer matches this search.' : 'No transfers here.'}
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
          rowsPerPageOptions={[25, 50, 100]}
          onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))}
          onRowsPerPageChange={(e) => setQuery((q) => ({ ...q, page: 0, limit: Number(e.target.value) }))}
        />
      </Paper>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        {special ? 'Special transfers' : 'Transfers'} in progress only{sync?.lastSuccessAt ? `, read from the Taj ERP ${fmtDateTime(sync.lastSuccessAt)}` : ''}. They are still approved in the Taj ERP; the approval in Tovus is kept beside it.
        Its API does not give the Legal, Tax and Audit approvals yet.
      </Typography>

      {open?.window === 'send' ? <SendTransferWindow transfer={open.row} {...windowProps} /> : null}
      {open?.window === 'details' ? <DetailsWindow doc={open.row.approval} onClose={windowProps.onClose} /> : null}
      {open?.window === 'approve' || open?.window === 'reject' ? <DecideWindow doc={open.row.approval} action={open.window} {...windowProps} /> : null}
      {isCreate ? <SocietyTransferCreate open={creating} onClose={() => setCreating(false)} /> : null}
    </Box>
  );
}

export const TransferCreatePage = () => <SocietyTransfers />;
export const TransferSupervisorPage = () => <SocietyTransfers step={1} />;
export const TransferFinancePage = () => <SocietyTransfers step={2} />;
export const TransferFinanceSupervisorPage = () => <SocietyTransfers step={3} />;
export const TransferLegalPage = () => <SocietyTransfers step={4} />;
export const SpecialSupervisorPage = () => <SocietyTransfers special step={1} />;
export const SpecialFinancePage = () => <SocietyTransfers special step={2} />;
export const SpecialFinanceSupervisorPage = () => <SocietyTransfers special step={3} />;
export const SpecialLetterPage = () => <SocietyTransfers special letter />;
