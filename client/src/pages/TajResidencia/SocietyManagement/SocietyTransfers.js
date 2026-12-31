import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Grid, IconButton, LinearProgress, Link, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Add as AddIcon, CheckCircle as DoneIcon, FileDownload as ExportIcon, PhotoCamera as PhotoIcon, RadioButtonUnchecked as LaterIcon,
  Edit as EditIcon, Print as PrintIcon, ReceiptLong as ChallanIcon, Refresh as RefreshIcon, Schedule as WaitingIcon, SkipNext as ApproveIcon, SkipPrevious as SendBackIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import SocietyTransferCreate from './SocietyTransferCreate';
import { APPROVAL_STATES, DecideWindow, DetailsWindow, SendTransferWindow } from './SocietyApprovalDocuments';
import { CHARGES_URL } from './SocietyCharges';
import { LetterWindow, printTransferForm } from './SocietyPapers';
import { PhotoLink, TransferCancelWindow, TransferEditWindow, TransferFinishWindow } from './SocietyTransferWindows';
import { printChallan } from './societyStatementPrint';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

const BASE = '/taj-residencia/society-management/transfers';
const NO_SAVING = 'Not available yet: the Taj ERP has no API for approving transfers. Approve it in the Taj ERP.';
const STEPS = ['T&R', 'T&R Supervisor', 'Finance', 'Finance Supervisor'];
const STAGES = [...STEPS, 'Legal, Tax or Audit'];
// A thin line between the columns, and a stronger one between transfers: each takes several lines of text
const TABLE_LINES = {
  '& th:not(:last-of-type), & td:not(:last-of-type)': { borderRight: 1, borderRightColor: 'divider' },
  '& th, & td': { borderBottom: 2, borderBottomColor: 'text.disabled' }
};
const CLOSED_STATES = { finished: ['Finished', 'success'], cancelled: ['Cancelled', 'error'], converted: ['Converted', 'default'] };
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

const Person = ({ person, photo, children }) => (
  <>
    {person.tajId ? (
      <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/customers?view=${person.tajId}`} fontWeight={700} underline="hover">{person.name || 'No name'}</Link>
    ) : <Typography variant="body2" fontWeight={700}>{person.name || '—'}</Typography>}
    <Line label="Code">{person.code}</Line>
    <Line label="CNIC">{person.cnic}</Line>
    <Line label="Phone">{person.mobile}</Line>
    {children}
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

/** Once Tovus keeps the transfers: the stages of its approval, or how it ended */
const TovusProgress = ({ transfer: t }) => {
  if (CLOSED_STATES[t.state]) {
    const [label, color] = CLOSED_STATES[t.state];
    return (
      <>
        <Chip size="small" color={color} label={label} />
        <Typography variant="caption" display="block" color="text.secondary">{fmtDateTime(t.removedFromTajAt)}{t.closedByName ? ` by ${t.closedByName}` : ''}</Typography>
        {t.closeNote ? <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{t.closeNote}</Typography> : null}
      </>
    );
  }
  const a = t.approval;
  if (!a || a.state === 'rejected') return <Typography variant="body2" fontWeight={700}>{a ? 'Sent back to the transfer desk' : 'Not sent for approval yet'}</Typography>;
  return (
    <Stack spacing={0.25}>
      {a.stages.map((s, i) => {
        const Icon = i < a.stage ? DoneIcon : i === a.stage ? WaitingIcon : LaterIcon;
        const color = i < a.stage ? 'success.main' : i === a.stage ? 'warning.main' : 'text.disabled';
        return (
          // eslint-disable-next-line react/no-array-index-key
          <Stack key={i} direction="row" alignItems="center" spacing={0.75}>
            <Icon titleAccess={i < a.stage ? 'Approved' : i === a.stage ? 'Waiting' : 'Later'} sx={{ fontSize: 16, color }} />
            <Typography variant="body2" sx={{ fontWeight: i === a.stage ? 700 : 400 }}>{s.authorityName}</Typography>
          </Stack>
        );
      })}
    </Stack>
  );
};

/** The approval in Tovus (Approval Master); until the switch-over it is kept beside the Taj ERP's own */
const TovusApproval = ({ transfer: t, canEdit, inTovus, onOpen }) => {
  const a = t.approval;
  const [label, color] = a ? APPROVAL_STATES[a.state] : [];
  return (
    <Box sx={{ borderTop: 1, borderColor: 'divider', mt: 1, pt: 0.75 }}>
      {inTovus ? null : <Typography variant="caption" color="text.secondary" display="block">Approval in Tovus</Typography>}
      {a ? (
        <>
          <Chip size="small" color={color} label={a.state === 'pending' ? `${a.stage} of ${a.stages.length} approved` : label} onClick={() => onOpen('details', t)} aria-label={`Approval of transfer ${t.tajId}`} />
          {a.state === 'pending' && !inTovus ? <Typography variant="caption" display="block">Waiting for {a.stages[a.stage].authorityName}</Typography> : null}
          {a.inAudit ? <Typography variant="caption" display="block">Decided in Audit → Pre Audit</Typography> : null}
          {a.state === 'rejected' ? <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{a.history[a.history.length - 1]?.note}</Typography> : null}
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

/** What can be done with a transfer kept in Tovus, beside approving it */
function TovusActions({ transfer: t, canEdit, canCancel, letter, onOpen, onError }) {
  const [printing, setPrinting] = useState(false);
  const unpaid = (t.fees || []).filter((f) => f.left > 0);
  const print = async (voucherCode) => {
    setPrinting(true);
    onError('');
    try {
      const result = printChallan((await api.get(`${CHARGES_URL}/${t.orderNumber}/${encodeURIComponent(voucherCode)}/challan`)).data.data);
      if (result?.ok === false) onError(result.message);
    } catch (err) {
      onError(err.response?.data?.message || 'Could not prepare the challan');
    } finally {
      setPrinting(false);
    }
  };
  const printForm = async () => {
    setPrinting(true);
    onError('');
    try { await printTransferForm(t.tajId); } catch (err) { onError(err.response?.data?.message || 'Could not prepare the form'); } finally { setPrinting(false); }
  };
  const letterButton = <Button size="small" variant="outlined" startIcon={<PrintIcon />} onClick={() => onOpen('letter', t)} aria-label={`Letter of transfer ${t.tajId}`}>Letter</Button>;
  if (CLOSED_STATES[t.state]) return t.state === 'finished' ? letterButton : null;
  return (
    <Stack spacing={0.75} alignItems="flex-start">
      {letter ? letterButton : null}
      <Button size="small" startIcon={<PrintIcon />} disabled={printing} onClick={printForm} aria-label={`Transfer form of transfer ${t.tajId}`}>Form</Button>
      {t.at === 'finish' && canEdit ? <Button size="small" variant="contained" color="success" onClick={() => onOpen('finish', t)} aria-label={`Finish transfer ${t.tajId}`}>Finish</Button> : null}
      {unpaid.map((f) => (
        <Button key={f.voucherCode} size="small" startIcon={<ChallanIcon />} disabled={printing} onClick={() => print(f.voucherCode)} sx={{ textAlign: 'left' }}>Challan: {f.type}</Button>
      ))}
      {canEdit ? <Button size="small" startIcon={<EditIcon />} onClick={() => onOpen('edit', t)} aria-label={`Tax, photos and notes of transfer ${t.tajId}`}>Tax and photos</Button> : null}
      {canCancel ? <Button size="small" color="error" onClick={() => onOpen('cancel', t)} aria-label={`Cancel transfer ${t.tajId}`}>Cancel</Button> : null}
    </Stack>
  );
}

/**
 * Society Management → Transfer: plot transfers in progress, one page per approval step of the Taj ERP, with the approval in Tovus.
 * step: null = all transfers; 1-4 = the page of that step in the Taj ERP. at: the approval authorities of that page, once Tovus
 * keeps the transfers. special: only the Special Transfer ones.
 * letter: the Intimation Letter page (all special transfers, with the letter as action).
 */
function SocietyTransfers({ step = null, at = '', special = false, letter = false }) {
  const showsAll = step === null;
  const isCreate = showsAll && !letter;
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [query, setQuery] = useState({ filters: EMPTY_FILTERS, view: showsAll ? {} : { stage: step, at }, page: 0, limit: 25 });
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
      link.download = `Society-${special ? 'Special-' : ''}Transfers-${pakistanDay()}.xlsx`;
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
  const inTovus = Boolean(data?.inTovus);
  const places = data?.places || [];
  // The closed ones have no places: their number is known only while they are shown
  const [lastPlaces, setLastPlaces] = useState([]);
  useEffect(() => { if (data?.places) setLastPlaces(data.places); }, [data]);
  const known = places.length ? places : lastPlaces;
  const sumOf = (list) => list.reduce((s, p) => s + p.n, 0);
  const views = inTovus ? [
    ...(showsAll
      ? [{ label: 'All in progress', n: sumOf(known), view: {} }, ...known.map((p) => ({ label: p.label, n: p.n, view: { at: p.key } }))]
      : [{ label: 'Waiting here', n: sumOf(known.filter((p) => at.split(',').includes(p.key))), view: { stage: step, at } }, { label: 'Waiting here and passed on', view: { at, passed: 1 } }]),
    { label: 'Finished', view: { closed: 'finished' } }, { label: 'Cancelled', view: { closed: 'cancelled' } }
  ] : showsAll
    ? [{ label: 'All', n: from(0), view: {} }, ...STAGES.map((label, i) => ({ label: `At ${label}`, n: counts[i], view: { stage: i } }))]
    : [{ label: 'Waiting here', n: counts[step], view: { stage: step, at } }, ...(step < 4 ? [{ label: 'Waiting here and passed on', n: from(step), view: { reached: step } }] : [])];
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
              <Chip key={v.label} label={v.n === undefined ? v.label : `${v.label} (${v.n})`} color={active ? 'primary' : 'default'} variant={active ? 'filled' : 'outlined'}
                aria-pressed={active} onClick={() => setQuery((q) => ({ ...q, view: v.view, page: 0 }))} />
            );
          })}
        </Stack>
        <Stack direction="row" spacing={1}>
          <Button size="small" onClick={() => load(!inTovus)} disabled={refreshing} startIcon={refreshing ? <CircularProgress size={14} /> : <RefreshIcon />}>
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
                <TableCell>{inTovus ? 'Approval' : 'Progress in the Taj ERP'}</TableCell>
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
                        {t.orderStatus && t.orderStatus !== 'POSTED' && !t.removedFromTajAt ? <Tooltip title="The order's status now"><Chip size="small" color="warning" variant="outlined" label={t.orderStatus} sx={{ mt: 0.5 }} /></Tooltip> : null}
                        {t.isSpecial && !special ? <Chip size="small" color="info" variant="outlined" label="Special" sx={{ mt: 0.5 }} /> : null}
                        {t.hasCombinedPhoto && !t.photos?.combined?.id ? <Photo label="Combined photo" /> : null}
                      </Stack>
                      {t.photos?.combined?.id ? <PhotoLink tajId={t.tajId} kind="combined" label="Combined photo" /> : null}
                      {t.through ? <Line label="Through">{t.through}</Line> : null}
                      {t.notes ? <Typography variant="caption" color="text.secondary">Notes: {t.notes}</Typography> : null}
                    </TableCell>
                    <TableCell sx={{ minWidth: 180 }}><Person person={t.seller} photo={t.hasSellerPhoto && !t.photos?.seller?.id ? 'Seller photo' : ''}>{t.photos?.seller?.id ? <PhotoLink tajId={t.tajId} kind="seller" label="Seller photo" /> : null}</Person></TableCell>
                    <TableCell sx={{ minWidth: 180 }}>
                      <Person person={t.purchaser} photo={t.hasPurchaserPhoto && !t.photos?.purchaser?.id ? 'Purchaser photo' : ''}>
                        {t.jointPurchasers?.length ? <Line label="Joint with">{t.jointPurchasers.map((p) => p.name).join(', ')}</Line> : null}
                        {t.photos?.purchaser?.id ? <PhotoLink tajId={t.tajId} kind="purchaser" label="Purchaser photo" /> : null}
                      </Person>
                    </TableCell>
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
                    <TableCell sx={{ minWidth: 220 }}>
                      {inTovus ? <TovusProgress transfer={t} /> : <Progress stage={t.stage} />}
                      {inTovus && t.removedFromTajAt ? null : <TovusApproval transfer={t} canEdit={Boolean(data.canEdit)} inTovus={inTovus} onOpen={onOpen} />}
                    </TableCell>
                    <TableCell>
                      {inTovus ? <TovusActions transfer={t} canEdit={Boolean(data.canEdit)} canCancel={Boolean(data.canCancel)} letter={letter} onOpen={onOpen} onError={setError} /> : letter ? (
                        <Button size="small" variant="outlined" startIcon={<PrintIcon />} onClick={() => onOpen('letter', t)} aria-label={`Letter of transfer ${t.tajId}`}>Letter</Button>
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
        {inTovus ? 'Transfers are kept in Tovus: each one is approved here, and the last approval makes the purchaser the owner. Transfers finished in the Taj ERP are in Taj Records.' : null}
        {inTovus ? null : <>{special ? 'Special transfers' : 'Transfers'} in progress only{sync?.lastSuccessAt ? `, read from the Taj ERP ${fmtDateTime(sync.lastSuccessAt)}` : ''}. They are still approved in the Taj ERP; the approval in Tovus is kept beside it.
        Its API does not give the Legal, Tax and Audit approvals yet.</>}
      </Typography>

      {open?.window === 'send' ? <SendTransferWindow transfer={open.row} inTovus={inTovus} {...windowProps} /> : null}
      {open?.window === 'details' ? <DetailsWindow doc={open.row.approval} onClose={windowProps.onClose} /> : null}
      {open?.window === 'approve' || open?.window === 'reject' ? <DecideWindow doc={open.row.approval} action={open.window} {...windowProps} /> : null}
      {open?.window === 'edit' ? <TransferEditWindow transfer={open.row} {...windowProps} /> : null}
      {open?.window === 'letter' ? <LetterWindow kind="intimation" id={open.row.tajId} onClose={() => setOpen(null)} /> : null}
      {open?.window === 'cancel' ? <TransferCancelWindow transfer={open.row} {...windowProps} /> : null}
      {open?.window === 'finish' ? <TransferFinishWindow transfer={open.row} {...windowProps} /> : null}
      {isCreate ? <SocietyTransferCreate open={creating} onClose={() => setCreating(false)} onCreated={(message) => { setCreating(false); setSaved(message); load(); }} /> : null}
    </Box>
  );
}

// Numbers of the approval authorities in the Approval Master
const AT = { supervisor: '37,34', finance: '39', financeSupervisor: '29' };

export const TransferCreatePage = () => <SocietyTransfers />;
export const TransferSupervisorPage = () => <SocietyTransfers step={1} at={AT.supervisor} />;
export const TransferFinancePage = () => <SocietyTransfers step={2} at={AT.finance} />;
export const TransferFinanceSupervisorPage = () => <SocietyTransfers step={3} at={AT.financeSupervisor} />;
export const TransferLegalPage = () => <SocietyTransfers step={4} at="38" />;
export const TransferTaxPage = () => <SocietyTransfers step={4} at="31" />;
export const TransferAuditPage = () => <SocietyTransfers step={4} at="33,30" />;
export const SpecialSupervisorPage = () => <SocietyTransfers special step={1} at={AT.supervisor} />;
export const SpecialFinancePage = () => <SocietyTransfers special step={2} at={AT.finance} />;
export const SpecialFinanceSupervisorPage = () => <SocietyTransfers special step={3} at={AT.financeSupervisor} />;
export const SpecialLetterPage = () => <SocietyTransfers special letter />;
