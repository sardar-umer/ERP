import React, { useState } from 'react';
import { Alert, Autocomplete, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import {
  Cancel as NoIcon, CheckCircle as YesIcon, Close as CloseIcon, CommentOutlined as NarrationIcon, Description as FormIcon, InsertDriveFileOutlined as TypeIcon, OpenWith as SizeIcon, PersonAdd as AssignIcon, Place as SectorIcon,
  SaveOutlined as SaveIcon, ShoppingCart as OrderIcon, StickyNote2Outlined as NoteIcon, SwapHoriz as ReplacedIcon, Tag as NumberIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import SocietyAgentField from './SocietyAgentField';
import SocietyNewBooking from './SocietyNewBooking';
import { formDay } from './societyFormat';
import { WORK_URL, messageOf } from './societyWork';

export const HEAD = '#3c8dbc'; // the Taj ERP's blue
const unique = (list) => [...new Set(list.filter(Boolean))];

/** buttons: [{ label, icon, color, work, submit }]; the one with `submit` also runs on Enter */
function Window({ title, icon: Icon, buttons, maxWidth = 'sm', onClose, children }) {
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const run = async ({ label, work }) => {
    setSaving(label);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(messageOf(err, 'Could not save'));
      setSaving('');
    }
  };
  const submit = (e) => {
    e.preventDefault();
    e.stopPropagation(); // "New agent" opens a form of its own over this one
    run(buttons.find((b) => b.submit));
  };
  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth={maxWidth} fullWidth PaperProps={{ component: 'form', onSubmit: submit, 'aria-label': title }}>
      <DialogTitle component="div" sx={{ bgcolor: HEAD, color: '#fff', py: 1.25 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Icon fontSize="small" /><Typography variant="h6" component="h2" sx={{ flex: 1 }}>{title}</Typography>
          <IconButton size="small" color="inherit" aria-label="Close" disabled={Boolean(saving)} onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {children}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button disabled={Boolean(saving)} onClick={onClose}>Cancel</Button>
        {buttons.map((b) => (
          <Button key={b.label} variant={b.submit ? 'contained' : 'outlined'} color={b.color} type={b.submit ? 'submit' : 'button'} onClick={b.submit ? undefined : () => run(b)} disabled={Boolean(saving) || b.disabled}
            startIcon={saving === b.label ? <CircularProgress size={16} color="inherit" /> : b.icon}>{b.label}</Button>
        ))}
      </DialogActions>
    </Dialog>
  );
}

const Labelled = ({ label, required, id, sm = 6, children }) => (
  <Grid item xs={12} sm={sm}>
    <Typography component="label" htmlFor={id} variant="body2" sx={{ display: 'block', mb: 0.5, fontWeight: 500 }}>{label}{required ? <Box component="span" sx={{ color: 'error.main' }}> *</Box> : null}</Typography>
    {children}
  </Grid>
);
const startIcon = (Icon) => <InputAdornment position="start"><Icon fontSize="small" /></InputAdornment>;
const State = ({ yes, label }) => <Stack direction="row" spacing={0.75} alignItems="center">{yes ? <YesIcon sx={{ fontSize: 16, color: '#00a65a' }} titleAccess="Yes" /> : <NoIcon sx={{ fontSize: 16, color: '#dd4b39' }} titleAccess="No" />}<Typography variant="body2">{label}: {yes ? 'Yes' : 'No'}</Typography></Stack>;

/** A new form number, or changing one. The agent is given afterwards with "Assign Agent" */
export function FormEditWindow({ form, setup, onAdded, onSaved, onClose }) {
  const [f, setF] = useState({
    formNumber: form?.formNumber || '', reference: form?.reference || '', type: form?.type || '', sector: form?.sector || '', sizeCode: form?.sizeCode || '', narration: form?.narration || '', isReplaced: Boolean(form?.isReplaced), replacedBy: form?.replacedBy || ''
  });
  const set = (key) => (e) => setF((v) => ({ ...v, [key]: e.target.value }));
  const sizes = setup.sizes.filter((s) => s.sector === f.sector);
  const keepsOld = form?.sizeCode && f.sector === form.sector && !sizes.some((s) => s.code === form.sizeCode);
  const save = async () => {
    const number = f.formNumber.trim();
    if (form) {
      await api.put(`${WORK_URL}/forms/${form.tajId}`, { ...f, rev: form.rev ?? 0 });
      onSaved(`Form ${number} was changed`);
    } else {
      const { data } = await api.post(`${WORK_URL}/forms`, f);
      onAdded(`Form ${number} was added and is ticked in the list: press "Assign Agent" to give it to an agent.`, data.data.tajId);
    }
  };
  const box = (key, label, placeholder, Icon, { sm, ...props } = {}) => (
    <Labelled label={label} required={props.required} id={`form-${key}`} sm={sm}>
      <TextField fullWidth size="small" id={`form-${key}`} placeholder={placeholder} value={f[key]} onChange={set(key)} InputProps={{ startAdornment: startIcon(Icon) }} {...props} />
    </Labelled>
  );
  return (
    <Window title={form ? `Edit Form - ${form.formNumber}` : 'Add New Form'} icon={FormIcon} maxWidth="md" onClose={onClose} buttons={[{ label: 'Save Changes', icon: <SaveIcon />, work: save, submit: true }]}>
      <Grid container spacing={2}>
      {box('formNumber', 'Form Number', 'Enter Form Number', NumberIcon, { required: true, autoFocus: !form, inputProps: { maxLength: 50 } })}
      {box('reference', 'Note Number', 'Enter Note Reference Number', NoteIcon, { inputProps: { maxLength: 50 } })}
      <Labelled label="Form Type" id="form-type">
        <Autocomplete freeSolo fullWidth size="small" id="form-type" options={setup.types} filterOptions={(all) => all} inputValue={f.type} value={f.type || null} onInputChange={(_, type) => setF((v) => ({ ...v, type }))}
          renderInput={(params) => <TextField {...params} placeholder="Enter Form Type" inputProps={{ ...params.inputProps, maxLength: 50 }} InputProps={{ ...params.InputProps, startAdornment: startIcon(TypeIcon) }} />} />
      </Labelled>
      <Labelled label="Sector">
        <TextField select fullWidth size="small" value={f.sector} onChange={(e) => setF((v) => ({ ...v, sector: e.target.value, sizeCode: '' }))} InputProps={{ startAdornment: startIcon(SectorIcon) }} SelectProps={{ displayEmpty: true, SelectDisplayProps: { 'aria-label': 'Sector' } }}>
          <MenuItem value="">Select Sector</MenuItem>{unique([...setup.sizes.map((s) => s.sector), form?.sector]).map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
        </TextField>
      </Labelled>
      <Labelled label="Catalog Size">
        <TextField select fullWidth size="small" disabled={!f.sector} value={f.sizeCode} onChange={set('sizeCode')} InputProps={{ startAdornment: startIcon(SizeIcon) }} SelectProps={{ displayEmpty: true, SelectDisplayProps: { 'aria-label': 'Catalog Size' } }}>
          <MenuItem value="">Select Catalog Size</MenuItem>
          {keepsOld ? <MenuItem value={form.sizeCode}>{form.size}</MenuItem> : null}
          {sizes.map((s) => <MenuItem key={s.code} value={s.code}>{[s.size, s.type].filter(Boolean).join(' - ')}</MenuItem>)}
        </TextField>
      </Labelled>
      <Grid item xs={12} sm={6} sx={{ alignSelf: 'end' }}><FormControlLabel label={<Typography variant="body2">Mark as replaced</Typography>} control={<Checkbox size="small" checked={f.isReplaced} onChange={(e) => setF((v) => ({ ...v, isReplaced: e.target.checked }))} />} /></Grid>
      {f.isReplaced ? box('replacedBy', 'Replaced by form number', 'Enter the new form number', ReplacedIcon, { inputProps: { maxLength: 50 } }) : null}
      {box('narration', 'Narration', 'Enter narration/comments', NarrationIcon, { sm: 12, multiline: true, minRows: 3, inputProps: { maxLength: 500 } })}
      {form ? (
        <>
          <Labelled label="Status"><State yes={form.isReceived} label="Received" /><State yes={form.isConfirmed} label="Confirmation" /><State yes={form.isOrderCreated} label="Order Created" /></Labelled>
          <Labelled label="Dates"><Typography variant="body2">Created: {formDay(form.addedAt) || '-'}</Typography><Typography variant="body2">Received: {formDay(form.receivedAt) || '-'}</Typography></Labelled>
        </>
      ) : null}
      </Grid>
    </Window>
  );
}

/** The ticked forms go to one agent, or are taken back */
export function AssignWindow({ forms, onSave, onClose }) {
  const [agentId, setAgentId] = useState('');
  return (
    <Window title="Assign Agent" icon={AssignIcon} onClose={onClose} buttons={[
      { label: 'Un Assign', icon: <CloseIcon />, color: 'error', work: () => onSave('unassign'), disabled: !forms.some((f) => f.agentId !== null) },
      { label: 'Save Assignment', icon: <SaveIcon />, work: () => onSave('assign', agentId), submit: true, disabled: agentId === '' }
    ]}>
      <Grid container sx={{ mb: 2 }}><Labelled label="Select Agent" sm={12}><SocietyAgentField label="" placeholder="Select Agent" value={agentId} onChange={setAgentId} /></Labelled></Grid>
      <Alert severity="info" sx={{ mb: 1.5 }}><b>Selected Forms:</b> {forms.length}</Alert>
      <Box sx={{ border: 1, borderColor: 'divider' }}>
        {forms.map((f) => (
          <Stack key={f.tajId} direction="row" spacing={1} alignItems="center" sx={{ px: 1.5, py: 1, '&:not(:last-of-type)': { borderBottom: 1, borderColor: 'divider' } }}>
            <FormIcon fontSize="small" /><Typography variant="body2" sx={{ flex: 1 }}>{f.formNumber}</Typography><Typography variant="caption" color="text.secondary">{f.agentName || 'No agent'}</Typography>
          </Stack>
        ))}
      </Box>
    </Window>
  );
}

/** The sales order of a received form: the booking of the Sales Order page, filled in from the form. A click beside it does not close it */
export function OrderWindow({ form, onBooked, onClose }) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open maxWidth="lg" fullWidth onClose={(_, reason) => { if (reason === 'escapeKeyDown' && !saving) onClose(); }} PaperProps={{ 'aria-label': 'Create Sales Order' }}>
      <DialogTitle component="div" sx={{ bgcolor: HEAD, color: '#fff', py: 1.25 }}>
        <Stack direction="row" alignItems="center" spacing={1}>
          <OrderIcon fontSize="small" /><Typography variant="h6" component="h2" sx={{ flex: 1 }}>Create Sales Order - Form {form.formNumber}</Typography>
          <IconButton size="small" color="inherit" aria-label="Close" disabled={saving} onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers><SocietyNewBooking formId={form.tajId} onBack={onClose} onBooked={onBooked} onSaving={setSaving} /></DialogContent>
    </Dialog>
  );
}
