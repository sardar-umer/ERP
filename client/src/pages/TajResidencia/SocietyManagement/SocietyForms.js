import React, { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, Link, Stack, Tooltip, Typography } from '@mui/material';
import { Add as AddIcon, DeleteOutline as DeleteIcon, Edit as EditIcon, FileDownload as ExportIcon, VerifiedUser as VerifyIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow } from './SocietyCharges';
import { ChangeLog, Filters, ReasonWindow, WorkTable, makeField, useWorkList, useWorkSetup } from './SocietyWorkParts';
import { fmtDay } from './societyFormat';
import { WORK_URL, downloadExcel, messageOf, today } from './societyWork';

const PATH = '/forms';
const EMPTY = { formNumber: '', reference: '', agent: '', sector: '', type: '', received: '', confirmed: '', replaced: '', ordered: '' };
const YES_NO = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
const NONE = { value: '', label: 'None' };
const unique = (list) => [...new Set(list.filter(Boolean))];

function EditWindow({ form, setup, onSaved, onClose }) {
  const size = setup.sizes.find((s) => s.code === form?.sizeCode);
  const [f, setF] = useState({
    formNumber: form?.formNumber || '', reference: form?.reference || '', type: form?.type || setup.types[0], sector: form?.sector || '', plotType: size?.type || '', sizeCode: size ? form.sizeCode : '',
    agentId: form?.agentId || '', narration: form?.narration || '', isReplaced: Boolean(form?.isReplaced), replacedBy: form?.replacedBy || ''
  });
  const field = makeField(f, setF);
  const inSector = setup.sizes.filter((s) => s.sector === f.sector);
  const agents = setup.agents.map((a) => ({ value: a.id, label: a.name }));
  if (form?.agentId && !agents.some((a) => a.value === form.agentId)) agents.unshift({ value: form.agentId, label: form.agentName });
  const save = async () => {
    const body = { ...f, agentId: f.agentId || null };
    if (form) await api.put(`${WORK_URL}${PATH}/${form.tajId}`, { ...body, sizeCode: body.sizeCode || form.sizeCode, rev: form.rev ?? 0 });
    else await api.post(`${WORK_URL}${PATH}`, body);
    onSaved(`Form ${f.formNumber.trim()} was ${form ? 'changed' : 'added'}`);
  };
  return (
    <FormWindow title={form ? `Change form ${form.formNumber}` : 'New form'} button={form ? 'Save changes' : 'Add form'} onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('formNumber', 'Form number', { required: true })}
        {field('reference', 'Note reference number', { required: true })}
        {field('type', 'Form type', { choices: unique([...setup.types, form?.type]), required: true })}
        {field('agentId', 'Agent', { choices: [NONE, ...agents] })}
        {field('sector', 'Sector', { sm: 4, choices: unique([...setup.sizes.map((s) => s.sector), form?.sector]), required: !form, onChange: (e) => setF((v) => ({ ...v, sector: e.target.value, plotType: '', sizeCode: '' })) })}
        {field('plotType', 'Plot type', { sm: 4, choices: unique(inSector.map((s) => s.type)), required: !form, onChange: (e) => setF((v) => ({ ...v, plotType: e.target.value, sizeCode: '' })) })}
        {field('sizeCode', 'Size', { sm: 4, choices: inSector.filter((s) => s.type === f.plotType).map((s) => ({ value: s.code, label: s.size })), required: !form })}
        {field('narration', 'Narration', { sm: 12, multiline: true, minRows: 2, inputProps: { maxLength: 500 } })}
        <Grid item xs={12}><FormControlLabel control={<Checkbox checked={f.isReplaced} onChange={(e) => setF((v) => ({ ...v, isReplaced: e.target.checked }))} />} label="Replaced by another form" /></Grid>
        {f.isReplaced ? field('replacedBy', 'Number of the new form') : null}
        {form?.log?.length ? <Grid item xs={12}><ChangeLog log={form.log} /></Grid> : null}
      </Grid>
    </FormWindow>
  );
}

function AssignWindow({ count, agents, onSave, onClose }) {
  const [f, setF] = useState({ agentId: '' });
  return (
    <FormWindow title={`Give ${count} form${count === 1 ? '' : 's'} to an agent`} button="Give to agent" onSave={() => onSave(f.agentId)} onClose={onClose}>
      <Grid container sx={{ pt: 1 }}>{makeField(f, setF)('agentId', 'Agent', { sm: 12, required: true, choices: agents.map((a) => ({ value: a.id, label: a.name })) })}</Grid>
    </FormWindow>
  );
}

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
        <Grid container spacing={2} sx={{ pt: 1 }}>{field('formNumber', 'Form number', { required: true })}{field('reference', 'Note reference number', { required: true })}</Grid>
        {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
        {result ? (
          <Alert severity={form && !form.isReplaced ? 'success' : 'error'} sx={{ mt: 2 }}>
            {!result.found ? 'This form number is not in the series.' : !form ? 'The form number exists, but with another reference number.' : (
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

/** Society Management → Form Series: the application forms, who has them and which order used them */
export default function SocietyForms() {
  const [setup] = useWorkSetup(`${PATH}/setup`);
  const [filters, setFilters] = useState(EMPTY);
  const list = useWorkList(PATH, filters);
  const [chosen, setChosen] = useState([]);
  const [open, setOpen] = useState(null); // { what: 'add' | 'edit' | 'delete' | 'assign' | 'verify', form }
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState('');
  const { data } = list;
  const canSave = setup.on && setup.may.save;
  const rows = data?.rows || [];
  useEffect(() => { setChosen([]); }, [data]);

  const saved = (text, severity = 'success') => { setOpen(null); setMessage({ severity, text }); list.load(); };
  const many = async (action, agentId) => {
    const { data: res } = await api.post(`${WORK_URL}${PATH}/many`, { ids: chosen, action, agentId });
    const { done, skipped } = res.data;
    const left = skipped.length ? ` Left as they were: ${skipped.slice(0, 8).join('; ')}${skipped.length > 8 ? ` and ${skipped.length - 8} more` : ''}.` : '';
    saved(`${done} form${done === 1 ? '' : 's'} ${action === 'assign' ? 'given to the agent' : `marked ${action}`}.${left}`, skipped.length ? 'warning' : 'success');
  };
  const mark = async (action) => {
    setBusy(action);
    await many(action).catch((err) => setMessage({ severity: 'error', text: messageOf(err) }));
    setBusy('');
  };
  const exportExcel = async () => {
    setBusy('export');
    await downloadExcel(`${PATH}/export`, list.query, `Society-Form-Series-${today()}`).catch(() => setMessage({ severity: 'error', text: 'Could not export the forms' }));
    setBusy('');
  };
  const fields = useMemo(() => [
    { key: 'formNumber', label: 'Form number' }, { key: 'reference', label: 'Reference' },
    { key: 'agent', label: 'Agent', size: 3, choices: [{ value: 'none', label: 'Without an agent' }, ...(setup.agents || []).map((a) => ({ value: a.id, label: a.name }))] },
    { key: 'sector', label: 'Sector', choices: setup.sectors || [] }, { key: 'type', label: 'Form type', size: 3, choices: setup.usedTypes || [] },
    { key: 'received', label: 'Received', choices: YES_NO }, { key: 'confirmed', label: 'Confirmed', choices: YES_NO }, { key: 'replaced', label: 'Replaced', choices: YES_NO }, { key: 'ordered', label: 'Used on an order', choices: YES_NO }
  ], [setup]);
  const step = (yes, at) => (yes ? <Tooltip title={at ? fmtDay(at) : 'No date recorded'}><Chip size="small" color="success" variant="outlined" label="Yes" /></Tooltip> : 'No');
  const columns = [
    ...(canSave ? [{
      key: 'pick', padding: 'checkbox',
      head: <Checkbox size="small" checked={Boolean(rows.length) && chosen.length === rows.length} indeterminate={chosen.length > 0 && chosen.length < rows.length} onChange={(e) => setChosen(e.target.checked ? rows.map((r) => r.tajId) : [])} inputProps={{ 'aria-label': 'Choose all forms on this page' }} />,
      render: (r) => <Checkbox size="small" checked={chosen.includes(r.tajId)} onChange={(e) => setChosen((v) => (e.target.checked ? [...v, r.tajId] : v.filter((id) => id !== r.tajId)))} inputProps={{ 'aria-label': `Choose form ${r.formNumber}` }} />
    }] : []),
    { key: 'formNumber', label: 'Form', render: (r) => <><b>{r.formNumber || '—'}</b>{r.isReplaced ? <Typography variant="caption" color="warning.main" display="block">Replaced{r.replacedBy ? ` by ${r.replacedBy}` : ''}</Typography> : null}</> },
    { key: 'reference', label: 'Reference' }, { key: 'type', label: 'Type' }, { key: 'size', label: 'Sector and size', render: (r) => [r.sector, r.size].filter(Boolean).join(', ') || '—' },
    { key: 'agentName', label: 'Agent', minWidth: 150 }, { key: 'received', label: 'Received', render: (r) => step(r.isReceived, r.receivedAt) }, { key: 'confirmed', label: 'Confirmed', render: (r) => step(r.isConfirmed, r.confirmedAt) },
    {
      key: 'order', label: 'Order',
      render: (r) => (r.orderNumber ? <><Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${r.orderNumber}`}>{r.orderNumber}</Link><Typography variant="caption" display="block" color="text.secondary">{r.customerName}</Typography></> : r.isOrderCreated ? 'Used' : '—')
    },
    ...(canSave ? [{
      key: 'actions', label: '', align: 'right', oneLine: true,
      render: (r) => (
        <>
          <IconButton size="small" aria-label={`Change form ${r.formNumber}`} onClick={() => setOpen({ what: 'edit', form: r })}><EditIcon fontSize="small" /></IconButton>
          {setup.may.change && !r.isOrderCreated ? <IconButton size="small" aria-label={`Delete form ${r.formNumber}`} onClick={() => setOpen({ what: 'delete', form: r })}><DeleteIcon fontSize="small" /></IconButton> : null}
        </>
      )
    }] : [])
  ];
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary">{data ? `${data.total.toLocaleString('en-PK')} form${data.total === 1 ? '' : 's'}` : ' '}</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button size="small" startIcon={<VerifyIcon />} onClick={() => setOpen({ what: 'verify' })}>Check a form</Button>
          <Button size="small" variant="outlined" disabled={Boolean(busy) || !data?.total} onClick={exportExcel} startIcon={busy === 'export' ? <CircularProgress size={14} /> : <ExportIcon />}>Export</Button>
          {canSave ? <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setOpen({ what: 'add' })}>New form</Button> : null}
        </Stack>
      </Stack>
      {data && setup.sizes && !setup.on ? <Alert severity="info" sx={{ mb: 2 }}>View only: forms are kept in the Taj ERP until the switch-over.</Alert> : null}
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <Filters fields={fields} value={filters} onChange={setFilters} />
      {chosen.length ? (
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
          <Typography variant="body2"><b>{chosen.length}</b> chosen</Typography>
          <Button size="small" variant="outlined" disabled={Boolean(busy)} onClick={() => mark('received')}>Mark received</Button>
          <Button size="small" variant="outlined" disabled={Boolean(busy)} onClick={() => mark('confirmed')}>Mark confirmed</Button>
          <Button size="small" variant="outlined" disabled={Boolean(busy)} onClick={() => setOpen({ what: 'assign' })}>Give to an agent</Button>
        </Stack>
      ) : null}
      <WorkTable list={list} columns={columns} rowKey={(r) => r.tajId} empty="No form matches this search." />
      {open?.what === 'verify' ? <VerifyWindow onClose={() => setOpen(null)} /> : null}
      {open?.what === 'add' || open?.what === 'edit' ? <EditWindow form={open.form} setup={setup} onSaved={saved} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'assign' ? <AssignWindow count={chosen.length} agents={setup.agents} onSave={(agentId) => many('assign', agentId)} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'delete' ? (
        <ReasonWindow title={`Delete form ${open.form.formNumber}?`} button="Delete" color="error" onClose={() => setOpen(null)}
          onSave={async (reason) => { await api.post(`${WORK_URL}${PATH}/${open.form.tajId}/delete`, { reason }); saved(`Form ${open.form.formNumber} was deleted`); }} />
      ) : null}
    </Box>
  );
}
