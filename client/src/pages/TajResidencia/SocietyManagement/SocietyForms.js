import React, { useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, InputAdornment, LinearProgress, Link, MenuItem, Pagination, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Add as AddIcon, Cached as ResetIcon, Cancel as NoIcon, CheckBoxOutlined as ReceivedIcon, Check as TickIcon, CheckCircle as YesIcon, Close as CloseIcon, Description as FormIcon, EditNote as EditIcon, FileCopyOutlined as SeriesIcon, FileDownload as ExportIcon,
  FormatListNumbered as CountIcon, Groups as AgentsIcon, Info as InfoIcon, MailOutline as ConfirmIcon, Person as AgentIcon, PersonAdd as AssignIcon, Place as SectorIcon, Search as SearchIcon, StickyNote2Outlined as NoteIcon, ShoppingCart as OrderIcon, VerifiedUserOutlined as VerifyIcon, Visibility as ViewIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import SocietyAgentField from './SocietyAgentField';
import { AssignWindow, FormEditWindow, HEAD, OrderWindow } from './SocietyFormWindows';
import { ChangeLog, ReasonWindow, makeField, useWorkList, useWorkSetup } from './SocietyWorkParts';
import { formDay } from './societyFormat';
import { WORK_URL, downloadExcel, messageOf, openFile, today } from './societyWork';

const PATH = '/forms';
const PAGE_SIZES = [10, 20, 30, 50, 100, 500, 1000];
const EMPTY = { formNumber: '', reference: '', agent: '', sector: '', ordered: '', confirmed: '', received: '' };
const BLUE = '#337ab7';
const STATUS = [['ordered', 'Order Created'], ['confirmed', 'Confirmed'], ['received', 'Received']];
const countOf = (n) => `${n} form${n === 1 ? '' : 's'}`;

/** Is this form genuine? Both of its numbers must be the ones in the series */
function VerifyWindow({ onClose }) {
  const [f, setF] = useState({ formNumber: '', reference: '' });
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const check = async (e) => {
    e.preventDefault();
    setError('');
    try {
      setResult((await api.get(`${WORK_URL}${PATH}/verify`, { params: f })).data.data);
    } catch (err) {
      setError(messageOf(err, 'Could not check this form'));
    }
  };
  const field = makeField(f, (change) => { setResult(null); setF(change); });
  const form = result?.form;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ component: 'form', onSubmit: check }}>
      <DialogTitle>Check a form</DialogTitle>
      <DialogContent>
        <Grid container spacing={2} sx={{ pt: 1 }}>{field('formNumber', 'Form number', { required: true })}{field('reference', 'Note number', { required: true })}</Grid>
        {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
        {result ? (
          <Alert severity={form && !form.isReplaced ? 'success' : 'error'} sx={{ mt: 2 }}>
            {!result.found ? 'This form number is not in the series.' : !form ? 'The form number exists, but not with this note number.' : (
              <>
                {form.isReplaced ? `Genuine, but replaced${form.replacedBy ? ` by ${form.replacedBy}` : ''}. ` : 'Genuine. '}
                {[form.type, form.sector, form.size, form.agentName && `Agent: ${form.agentName}`, form.isReceived ? 'Received' : 'Not received yet', form.isOrderCreated ? `Used on order ${form.orderNumber || '(not recorded)'}` : 'Not used yet'].filter(Boolean).join(' · ')}
              </>
            )}
          </Alert>
        ) : null}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button><Button type="submit" variant="contained">Check</Button></DialogActions>
    </Dialog>
  );
}

const YesNo = ({ yes }) => <Chip size="small" icon={yes ? <TickIcon /> : <CloseIcon />} label={yes ? 'Yes' : 'No'} sx={{ borderRadius: 0.75, color: '#fff', bgcolor: yes ? '#5bc0de' : '#9aa5b8', '& .MuiChip-icon': { color: '#fff' } }} />;

/** One titled block of the details: rows = [label, value] */
const Block = ({ title, icon: Icon, rows }) => (
  <Box sx={{ mb: 3 }}>
    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ color: HEAD, pb: 1, mb: 1.5, borderBottom: 1, borderColor: 'divider' }}><Icon fontSize="small" /><Typography variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>{title}</Typography></Stack>
    <Table size="small" sx={{ tableLayout: 'fixed', '& td, & th': { border: 1, borderColor: 'divider' } }}>
      <TableBody>
        {rows.map(([label, value]) => (
          <TableRow key={label}><TableCell component="th" scope="row" sx={{ width: '42%', fontWeight: 700 }}>{label}</TableCell><TableCell sx={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{typeof value === 'boolean' ? <YesNo yes={value} /> : value || 'N/A'}</TableCell></TableRow>
        ))}
      </TableBody>
    </Table>
  </Box>
);

function ViewWindow({ form, onDelete, onClose }) {
  const order = form.orderNumber ? <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${form.orderNumber}`}>{form.orderNumber}</Link> : '';
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle component="div" sx={{ bgcolor: HEAD, color: '#fff', py: 1.25 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <FormIcon fontSize="small" /><Typography variant="h6" component="h2" sx={{ flex: 1 }}>Form Details - {form.formNumber}</Typography>
          <IconButton size="small" color="inherit" aria-label="Close" onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        <Grid container columnSpacing={4}>
          <Grid item xs={12} md={6}>
            <Block title="Form Information" icon={InfoIcon} rows={[
              ['Form Number', form.formNumber], ['Note Ref Number', form.reference], ['Form Type', form.type], ['Narration', form.narration], ['Replaced', Boolean(form.isReplaced)], ...(form.isReplaced && form.replacedBy ? [['Replaced By', form.replacedBy]] : [])
            ]} />
          </Grid>
          <Grid item xs={12} md={6}>
            <Block title="Sector & Size Details" icon={SectorIcon} rows={[['Catalog Code', form.sectorCode], ['Sector / Title', form.sector], ['Size', form.size]]} />
            <Block title="Customer & Order Details" icon={AgentIcon} rows={[['Customer', form.customerName], ['Customer Code', form.customerCode], ['Order Code', order]]} />
          </Grid>
          <Grid item xs={12} md={6}><Block title="Agent Details" icon={AgentsIcon} rows={[['Associate', form.agentName], ['Associate Contact', form.agentMobile], ['Employee', form.agentEmployee]]} /></Grid>
          <Grid item xs={12} md={6}>
            <Block title="Status & Dates" icon={ReceivedIcon} rows={[
              ['Received', Boolean(form.isReceived)], ['Received Date', formDay(form.receivedAt)], ['Confirmation Sent', Boolean(form.isConfirmed)], ['Confirmation Date', formDay(form.confirmedAt)],
              ['Order Created', Boolean(form.isOrderCreated)], ['Created Date', formDay(form.addedAt)]
            ]} />
          </Grid>
          {form.files?.length ? (
            <Grid item xs={12} sx={{ mb: 2 }}>
              <Typography variant="subtitle2">Files from the agent</Typography>
              {form.files.map((f) => <Link key={f.id} component="button" type="button" variant="body2" display="block" onClick={() => openFile(`${PATH}/${form.tajId}/files/${f.id}`, f.name).catch(() => {})}>{f.name}</Link>)}
            </Grid>
          ) : null}
          {form.log?.length ? <Grid item xs={12}><ChangeLog log={form.log} /></Grid> : null}
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>{onDelete ? <Button color="error" onClick={onDelete} sx={{ mr: 'auto' }}>Delete form</Button> : null}<Button variant="outlined" onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

const icon = (Icon) => ({ startAdornment: <InputAdornment position="start"><Icon fontSize="small" /></InputAdornment> });
const Status = ({ yes, label }) => (
  <Stack direction="row" spacing={0.75} alignItems="center">{yes ? <YesIcon sx={{ fontSize: 15, color: '#00a65a' }} titleAccess="Yes" /> : <NoIcon sx={{ fontSize: 15, color: '#dd4b39' }} titleAccess="No" />}<span>{label}</span></Stack>
);

/** Society Management → Form Series, laid out as in the Taj ERP: the booking forms, who has them and which order used them */
export default function SocietyForms() {
  const [setup] = useWorkSetup(`${PATH}/setup`);
  const [typed, setTyped] = useState(EMPTY); // the numbers count only after "Search"
  const [filters, setFilters] = useState(EMPTY);
  const list = useWorkList(PATH, filters, WORK_URL, 50);
  const [chosen, setChosen] = useState([]);
  const [open, setOpen] = useState(null); // { what: 'add' | 'edit' | 'view' | 'delete' | 'assign' | 'confirm' | 'verify' | 'order', form }
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState('');
  const tickNext = useRef(null); // a new form is ticked, ready for "Assign Agent"
  const { data, loading, paging, setPaging } = list;
  const canSave = setup.on && setup.may.save;
  const rows = data?.rows || [];
  const pages = Math.max(1, Math.ceil((data?.total || 0) / paging.limit));
  useEffect(() => {
    setChosen((data?.rows || []).filter((r) => r.tajId === tickNext.current).map((r) => r.tajId));
    if (data) tickNext.current = null;
  }, [data]);

  const apply = (change) => { const next = { ...typed, ...change }; setTyped(next); setFilters(next); };
  const reset = () => { setTyped(EMPTY); setFilters(EMPTY); setPaging({ page: 0, limit: 50 }); };
  const saved = (text, severity = 'success') => { setOpen(null); setMessage({ severity, text }); list.load(); };
  const added = (text, tajId) => {
    tickNext.current = tajId;
    setTyped(EMPTY);
    setFilters(EMPTY);
    setPaging((p) => ({ ...p, page: 0 }));
    saved(text);
  };
  const many = async (action, agentId) => {
    const { data: res } = await api.post(`${WORK_URL}${PATH}/many`, { ids: chosen, action, agentId });
    const { done, skipped } = res.data;
    const left = skipped.length ? ` Left as they were: ${skipped.slice(0, 8).join('; ')}${skipped.length > 8 ? ` and ${skipped.length - 8} more` : ''}.` : '';
    const what = { assign: 'assigned to the agent', unassign: 'taken back from the agent', received: 'marked received', confirmed: 'marked confirmed' }[action];
    saved(`${countOf(done)} ${what}.${left}`, skipped.length ? 'warning' : 'success');
  };
  const withChosen = (work) => () => (chosen.length ? work() : setMessage({ severity: 'warning', text: 'Tick the forms in the list first.' }));
  const markReceived = async () => {
    setBusy('received');
    await many('received').catch((err) => setMessage({ severity: 'error', text: messageOf(err) }));
    setBusy('');
  };
  const exportExcel = async () => {
    setBusy('export');
    await downloadExcel(`${PATH}/export`, list.query, `Society-Form-Series-${today()}`).catch(() => setMessage({ severity: 'error', text: 'Could not export the forms' }));
    setBusy('');
  };
  const topButton = (label, Icon, color, onClick, key, text = '#fff') => (
    <Button size="small" disabled={Boolean(busy)} onClick={onClick} startIcon={busy === key ? <CircularProgress size={14} color="inherit" /> : <Icon />}
      sx={{ bgcolor: color, color: text, borderRadius: 0.5, textTransform: 'none', px: 1.5, '&:hover': { bgcolor: color, filter: 'brightness(0.92)' }, '&.Mui-disabled': { color: text, opacity: 0.6 } }}>{label}</Button>
  );
  const none = !STATUS.some(([k]) => typed[k]);
  const cell = { border: 1, borderColor: 'divider', fontSize: 13, lineHeight: 1.55, py: 0.75, px: 1 };

  return (
    <Paper variant="outlined" sx={{ borderColor: BLUE, borderRadius: 0 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1} sx={{ bgcolor: BLUE, color: '#fff', px: 2, py: 1.25 }}>
        <Box>
          <Stack direction="row" spacing={0.75} alignItems="center"><SeriesIcon fontSize="small" /><Typography variant="h6" component="h2" sx={{ fontWeight: 400, lineHeight: 1.3 }}>Form Series Management</Typography></Stack>
          <Typography variant="caption">manage form series, assignments and status</Typography>
        </Box>
        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
          {canSave ? topButton('Assign Agent', AssignIcon, '#659be0', withChosen(() => setOpen({ what: 'assign' }))) : null}
          {canSave ? topButton('Mark Received', ReceivedIcon, '#36c6d3', withChosen(markReceived), 'received') : null}
          {canSave ? topButton('Send Confirmation', ConfirmIcon, '#f1c40f', withChosen(() => setOpen({ what: 'confirm' }))) : null}
          {topButton('Export', ExportIcon, '#fff', exportExcel, 'export', '#333')}
          {canSave ? topButton('Add New', AddIcon, '#286090', () => setOpen({ what: 'add' })) : null}
        </Stack>
      </Stack>

      <Box sx={{ p: 2 }}>
        {data && setup.sizes && !setup.on ? <Alert severity="info" sx={{ mb: 2 }}>View only: forms are kept in the Taj ERP until the switch-over.</Alert> : null}
        {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
        {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}

        <Stack component="form" direction="row" flexWrap="wrap" useFlexGap spacing={1} alignItems="center" onSubmit={(e) => { e.preventDefault(); if (JSON.stringify(typed) === JSON.stringify(filters)) list.load(); else apply({}); }}>
          <TextField size="small" placeholder="Form number" value={typed.formNumber} onChange={(e) => setTyped((v) => ({ ...v, formNumber: e.target.value }))} InputProps={icon(FormIcon)} inputProps={{ 'aria-label': 'Form number' }} sx={{ width: 180 }} />
          <TextField size="small" placeholder="Note Number" value={typed.reference} onChange={(e) => setTyped((v) => ({ ...v, reference: e.target.value }))} InputProps={icon(NoteIcon)} inputProps={{ 'aria-label': 'Note number' }} sx={{ width: 180 }} />
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ width: 270 }}><AgentIcon fontSize="small" color="action" /><SocietyAgentField stay label="" placeholder="Select Agent" value={typed.agent} onChange={(agent) => apply({ agent })} /></Stack>
          <TextField select size="small" value={typed.sector} onChange={(e) => apply({ sector: e.target.value })} InputProps={icon(SectorIcon)} SelectProps={{ displayEmpty: true, SelectDisplayProps: { 'aria-label': 'Sector' } }} sx={{ width: 200 }}>
            <MenuItem value="">Select Sector</MenuItem>{(setup.sectors || []).map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
          </TextField>
          <TextField select size="small" value={paging.limit} onChange={(e) => setPaging({ page: 0, limit: Number(e.target.value) })} InputProps={icon(CountIcon)} SelectProps={{ SelectDisplayProps: { 'aria-label': 'Records on a page' } }} sx={{ width: 120 }}>
            {PAGE_SIZES.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="contained" startIcon={<SearchIcon />} sx={{ textTransform: 'none', bgcolor: BLUE }}>Search</Button>
          <Button variant="outlined" color="inherit" startIcon={<ResetIcon />} onClick={reset} sx={{ textTransform: 'none' }}>Reset</Button>
        </Stack>
        <Stack direction="row" flexWrap="wrap" alignItems="center" sx={{ mt: 0.5 }}>
          <Typography variant="body2" sx={{ mr: 1.5 }}>Status Filters:</Typography>
          {STATUS.map(([k, label]) => <FormControlLabel key={k} label={<Typography variant="body2">{label}</Typography>} control={<Checkbox size="small" checked={typed[k] === 'yes'} onChange={(e) => apply({ [k]: e.target.checked ? 'yes' : '' })} />} />)}
          <FormControlLabel label={<Typography variant="body2">All</Typography>} control={<Checkbox size="small" checked={none} onChange={() => apply({ ordered: '', confirmed: '', received: '' })} />} />
        </Stack>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ my: 1 }}>
          <Typography variant="body2" color="text.secondary">Showing <b>{data ? data.total : '…'}</b> Records{chosen.length ? <> · <b>{chosen.length}</b> ticked</> : null}</Typography>
          <Button size="small" startIcon={<VerifyIcon />} onClick={() => setOpen({ what: 'verify' })} sx={{ textTransform: 'none' }}>Check a form</Button>
        </Stack>

        <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
        <TableContainer sx={{ maxHeight: '62vh', border: 1, borderColor: 'divider' }}>
          <Table size="small" stickyHeader sx={{ minWidth: 1050 }}>
            <TableHead>
              <TableRow sx={{ '& th': { bgcolor: HEAD, color: '#fff', fontWeight: 700, whiteSpace: 'nowrap', px: 1 } }}>
                {canSave ? (
                  <TableCell padding="checkbox"><Checkbox size="small" sx={{ '&, &.Mui-checked, &.MuiCheckbox-indeterminate': { color: '#fff' } }} checked={Boolean(rows.length) && chosen.length === rows.length} indeterminate={chosen.length > 0 && chosen.length < rows.length}
                    onChange={(e) => setChosen(e.target.checked ? rows.map((r) => r.tajId) : [])} inputProps={{ 'aria-label': 'Tick all forms on this page' }} /></TableCell>
                ) : null}
                {['Form Details', 'Customer Details', 'Sector Details', 'Agent Details', 'Action Dates', 'Status', 'Actions'].map((h) => <TableCell key={h}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.tajId} hover sx={{ '&:nth-of-type(even)': { bgcolor: 'action.hover' }, '& td': cell }}>
                  {canSave ? <TableCell padding="checkbox"><Checkbox size="small" checked={chosen.includes(r.tajId)} onChange={(e) => setChosen((v) => (e.target.checked ? [...v, r.tajId] : v.filter((id) => id !== r.tajId)))} inputProps={{ 'aria-label': `Tick form ${r.formNumber}` }} /></TableCell> : null}
                  <TableCell>
                    <div>Form: {r.formNumber}</div><div>Note Ref: {r.reference || 'N/A'}</div><div>FormType: {r.type || 'N/A'}</div>
                    {r.isReplaced ? <Box sx={{ color: 'warning.main' }}>Replaced{r.replacedBy ? ` by ${r.replacedBy}` : ''}</Box> : null}
                  </TableCell>
                  <TableCell>
                    <div>{r.customerName || 'N/A'}</div><div>Customer Code: {r.customerCode || 'N/A'}</div>
                    <div>Order Code: {r.orderNumber ? <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${r.orderNumber}`}>{r.orderNumber}</Link> : 'N/A'}</div>
                  </TableCell>
                  <TableCell><div>Code: {r.sectorCode || 'N/A'}</div><div>Title: {r.sector || 'N/A'}</div><div>Size: {r.size || 'N/A'}</div></TableCell>
                  <TableCell><div>Associate: {r.agentName || 'N/A'}</div><div>{r.agentMobile || 'N/A'}</div><div>Employee: {r.agentEmployee || 'N/A'}</div></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}><div>Received: {formDay(r.receivedAt) || 'N/A'}</div><div>Created: {formDay(r.addedAt) || 'N/A'}</div></TableCell>
                  <TableCell><Status yes={r.isReceived} label="Received" /><Status yes={r.isOrderCreated} label="Order" /><Status yes={r.isConfirmed} label="Confirmed" /></TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {[['View', ViewIcon, '#659be0', 'view'], ...(canSave ? [['Edit', EditIcon, '#f1c40f', 'edit']] : [])].map(([label, Icon, color, what]) => (
                      <Tooltip title={label} key={what}><IconButton size="small" aria-label={`${label} form ${r.formNumber}`} onClick={() => setOpen({ what, form: r })} sx={{ bgcolor: color, color: '#fff', borderRadius: 0.5, p: 0.5, mr: 0.25, '&:hover': { bgcolor: color, filter: 'brightness(0.92)' } }}><Icon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
                    ))}
                    {canSave && r.isReceived && !r.isOrderCreated && !r.isReplaced ? (
                      <Tooltip title="Create Sales Order"><IconButton size="small" onClick={() => setOpen({ what: 'order', form: r })} aria-label={`Create Sales Order from form ${r.formNumber}`} sx={{ bgcolor: '#00a65a', color: '#fff', borderRadius: 0.5, p: 0.5, '&:hover': { bgcolor: '#00a65a', filter: 'brightness(0.92)' } }}><OrderIcon sx={{ fontSize: 16 }} /></IconButton></Tooltip>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
              {data && !rows.length ? <TableRow><TableCell colSpan={8} align="center" sx={{ py: 5, color: 'text.secondary' }}>No records found</TableCell></TableRow> : null}
            </TableBody>
          </Table>
        </TableContainer>
        <Stack alignItems="center" spacing={1} sx={{ mt: 2 }}>
          <Pagination count={pages} page={Math.min(paging.page + 1, pages)} onChange={(_, page) => setPaging((p) => ({ ...p, page: page - 1 }))} variant="outlined" shape="rounded" color="primary" showFirstButton showLastButton />
          <Typography variant="body2" color="text.secondary">Page {Math.min(paging.page + 1, pages)} of {pages}</Typography>
        </Stack>
      </Box>

      {open?.what === 'order' ? <OrderWindow form={open.form} onClose={() => setOpen(null)} onBooked={(orderNumber) => saved(`Sales order ${orderNumber} was created from form ${open.form.formNumber}`)} /> : null}
      {open?.what === 'verify' ? <VerifyWindow onClose={() => setOpen(null)} /> : null}
      {open?.what === 'view' ? <ViewWindow form={open.form} onClose={() => setOpen(null)} onDelete={canSave && setup.may.change && !open.form.isOrderCreated ? () => setOpen({ what: 'delete', form: open.form }) : null} /> : null}
      {open?.what === 'add' || open?.what === 'edit' ? <FormEditWindow form={open.form} setup={setup} onAdded={added} onSaved={saved} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'assign' ? <AssignWindow forms={rows.filter((r) => chosen.includes(r.tajId))} onSave={many} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'confirm' ? <ReasonWindow noReason title="Send Confirmation" button="Mark confirmed" text={`${countOf(chosen.length)} will be marked confirmed. Tovus does not send an SMS to the customer.`} onSave={() => many('confirmed')} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'delete' ? (
        <ReasonWindow title={`Delete form ${open.form.formNumber}?`} button="Delete" color="error" onClose={() => setOpen(null)}
          onSave={async (reason) => { await api.post(`${WORK_URL}${PATH}/${open.form.tajId}/delete`, { reason }); saved(`Form ${open.form.formNumber} was deleted`); }} />
      ) : null}
    </Paper>
  );
}
