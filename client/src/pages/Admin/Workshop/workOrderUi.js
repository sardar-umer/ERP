import React, { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Stack,
  Step, StepLabel, Stepper, Table, TableBody, TableCell, TableHead, TableRow, TextField
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as DelIcon } from '@mui/icons-material';
import workshopApi, { errMsg } from './workshopApi';
import { DEPARTMENTS, Pill, todayInput } from './workshopUi';

export const STAGES = [
  ['requested', 'Request received'],
  ['inspection', 'Fault finding'],
  ['approval', 'Cash approval'],
  ['approved', 'Approved'],
  ['repair', 'Repair in progress'],
  ['completed', 'Completed']
];
export const STAGE_LABEL = Object.fromEntries([...STAGES, ['rejected', 'Rejected']]);
const STAGE_STATE = { requested: 'info', inspection: 'due', approval: 'due', approved: 'info', repair: 'due', completed: 'ok', rejected: 'over' };
export const StagePill = ({ stage }) => <Pill state={STAGE_STATE[stage]}>{STAGE_LABEL[stage] || stage}</Pill>;

/** Six-step progress bar; a rejected job shows the cash-approval step in red. */
export function WoStepper({ stage }) {
  const rejected = stage === 'rejected';
  const idx = rejected ? 2 : STAGES.findIndex((s) => s[0] === stage);
  return (
    <Stepper activeStep={stage === 'completed' ? STAGES.length : idx} alternativeLabel sx={{ my: 2 }}>
      {STAGES.map(([k, l], i) => (
        <Step key={k} completed={stage === 'completed' || i < idx}>
          <StepLabel error={rejected && i === 2}>{rejected && i === 2 ? 'Rejected' : l}</StepLabel>
        </Step>
      ))}
    </Stepper>
  );
}

/** Register a new work order (from the Work Orders list, the Dashboard or a vehicle). */
export function NewWorkOrderDialog({ open, onClose, onSaved, vehicle: fixedVehicle }) {
  const [vehicles, setVehicles] = useState([]);
  const [f, setF] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setError('');
    setF({ vehicle: fixedVehicle || null, department: fixedVehicle?.department || '', requestedBy: '', date: todayInput(), priority: 'Normal', complaint: '' });
    if (!fixedVehicle) workshopApi.vehicles({}).then((r) => setVehicles(r.data.filter((v) => v.status !== 'Condemned'))).catch(() => {});
  }, [open, fixedVehicle]);
  const save = async () => {
    setBusy(true); setError('');
    try {
      const r = await workshopApi.createWorkOrder({ ...f, vehicle: f.vehicle?._id });
      onSaved(r);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>New work order</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Autocomplete
            options={vehicles} value={f.vehicle || null} disabled={!!fixedVehicle}
            onChange={(e, v) => setF({ ...f, vehicle: v, department: f.department || v?.department || '' })}
            getOptionLabel={(v) => `${v.plate} — ${v.name}${v.department ? ` (${v.department})` : ''}`}
            isOptionEqualToValue={(a, b) => a._id === b._id}
            renderInput={(p) => <TextField {...p} label="Vehicle / machine" required />}
          />
          <Stack direction="row" gap={2}>
            <Autocomplete freeSolo options={DEPARTMENTS} value={f.department || ''} onInputChange={(e, v) => setF((x) => ({ ...x, department: v }))} sx={{ flex: 1 }}
              renderInput={(p) => <TextField {...p} label="Requesting department" required />} />
            <TextField label="Requested by" value={f.requestedBy || ''} onChange={(e) => setF({ ...f, requestedBy: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField type="date" label="Request date" InputLabelProps={{ shrink: true }} value={f.date || ''} onChange={(e) => setF({ ...f, date: e.target.value })} sx={{ flex: 1 }} />
            <TextField select label="Priority" value={f.priority || 'Normal'} onChange={(e) => setF({ ...f, priority: e.target.value })} sx={{ flex: 1 }}>
              <MenuItem value="Normal">Normal</MenuItem><MenuItem value="High">High</MenuItem>
            </TextField>
          </Stack>
          <TextField label="Complaint / problem reported" multiline minRows={3} required value={f.complaint || ''} onChange={(e) => setF({ ...f, complaint: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !f.vehicle || !String(f.department || '').trim() || !String(f.complaint || '').trim()} onClick={save}>Register work order</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Editable table of rows. cols: [{ key, label, type: text|number|select|check|item, options, width, def }]
 * type 'item' = Workshop Store item picker (items prop), shown only when row.source === 'Store'.
 */
export function RowsEditor({ rows, onChange, cols, items = [], addLabel = 'Add line' }) {
  const blank = () => Object.fromEntries(cols.map((c) => [c.key, c.def ?? (c.type === 'check' ? false : '')]));
  const set = (i, k, v) => onChange(rows.map((r, j) => {
    if (j !== i) return r;
    const n = { ...r, [k]: v };
    if (k === 'item') { const it = items.find((x) => x._id === v); if (it) { n.name = n.name || it.name; n.unit = it.unit; if ('unitCost' in n && !Number(n.unitCost)) n.unitCost = it.unitCost; } }
    if (k === 'source' && v !== 'Store') n.item = '';
    return n;
  }));
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" sx={{ minWidth: cols.reduce((t, c) => t + (c.width || 90), 50), tableLayout: 'fixed', '& td, & th': { px: 0.5 }, '& .MuiInputBase-input': { px: 1 }, '& .MuiSelect-select': { pr: '28px !important' } }}>
        <TableHead><TableRow>{cols.map((c) => <TableCell key={c.key} sx={{ width: c.width || 90 }}>{c.label}</TableCell>)}<TableCell sx={{ width: 50 }} /></TableRow></TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i}>
              {cols.map((c) => (
                <TableCell key={c.key} sx={{ py: 0.5 }}>
                  {c.type === 'check' ? <Checkbox size="small" checked={!!r[c.key]} onChange={(e) => set(i, c.key, e.target.checked)} />
                    : c.type === 'item' ? (r.source === 'Store' ? (
                      <TextField select size="small" fullWidth value={r.item || ''} onChange={(e) => set(i, 'item', e.target.value)}>
                        <MenuItem value="">—</MenuItem>
                        {items.map((it) => <MenuItem key={it._id} value={it._id}>{it.sku} · {it.name} ({it.stock} {it.unit} left)</MenuItem>)}
                      </TextField>
                    ) : <Box sx={{ color: 'text.disabled', px: 1 }}>—</Box>)
                      : c.type === 'select' ? (
                        <TextField select size="small" fullWidth value={r[c.key] ?? ''} onChange={(e) => set(i, c.key, e.target.value)}>
                          {c.options.map((o) => <MenuItem key={o} value={o}>{o}</MenuItem>)}
                        </TextField>
                      ) : (
                        <TextField size="small" fullWidth type={c.type === 'number' ? 'number' : 'text'} value={r[c.key] ?? ''} onChange={(e) => set(i, c.key, e.target.value)} inputProps={c.type === 'number' ? { min: 0 } : undefined} />
                      )}
                </TableCell>
              ))}
              <TableCell sx={{ py: 0.5 }}><IconButton size="small" onClick={() => onChange(rows.filter((_, j) => j !== i))}><DelIcon fontSize="small" /></IconButton></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Button size="small" startIcon={<AddIcon />} onClick={() => onChange([...rows, blank()])} sx={{ mt: 1 }}>{addLabel}</Button>
    </Box>
  );
}
