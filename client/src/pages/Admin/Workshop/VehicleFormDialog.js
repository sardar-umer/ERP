import React, { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, MenuItem, TextField, Typography
} from '@mui/material';
import workshopApi, { errMsg } from './workshopApi';
import { CATEGORIES, DEPARTMENTS, FUELS, STATUSES, inputDate } from './workshopUi';
import { inSquadScope } from './workshopLocks';

const EMPTY = {
  category: 'lite', plate: '', make: '', model: '', name: '', year: '', colour: '', department: '', group: '', status: 'Working',
  fuel: 'Petrol', unit: 'KM', reading: '', expectedAverage: '', capacity: '', chassisNo: '', engineNo: '', purchaseDate: '', purchasePrice: '',
  driver: '', remarks: '', trakkerPhone: '', trakkerDeviceId: '', squad: { sr: '', regCity: '', cls: '', ownership: '', condition: '', sheetRemarks: '' }
};

/** Add / edit a workshop vehicle. `vehicle` null = new. `meta` from /workshop/meta. */
export default function VehicleFormDialog({ open, vehicle, defaultCategory, meta, onClose, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (vehicle) {
      setF({
        ...EMPTY, ...vehicle,
        year: vehicle.year ?? '', expectedAverage: vehicle.expectedAverage ?? '', capacity: vehicle.capacity ?? '', purchasePrice: vehicle.purchasePrice ?? '',
        purchaseDate: inputDate(vehicle.purchaseDate), driver: vehicle.driver?._id || vehicle.driver || '', squad: { ...EMPTY.squad, ...(vehicle.squad || {}) }
      });
    } else {
      const cat = defaultCategory && defaultCategory !== 'all' ? defaultCategory : 'lite';
      setF({ ...EMPTY, category: cat, unit: cat === 'heavy' ? 'HRS' : 'KM', fuel: cat === 'heavy' ? 'Diesel' : 'Petrol' });
    }
  }, [open, vehicle, defaultCategory]);

  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e?.target ? e.target.value : e }));
  const setSq = (k) => (e) => setF((p) => ({ ...p, squad: { ...p.squad, [k]: e.target.value } }));
  // Squad vehicles are added inside Personal Squad only; a squad vehicle being edited may still be moved to the fleet
  const squadHere = inSquadScope() || vehicle?.category === 'squad';
  const cats = CATEGORIES.filter((c) => (c.key === 'squad' ? Boolean(meta?.canSeeSquad) && squadHere : !(inSquadScope() && !vehicle)));
  const departments = [...new Set([...DEPARTMENTS, ...(meta?.departments || [])])].sort();

  const save = async () => {
    setError('');
    if (!f.plate.trim()) return setError('Enter the vehicle number (or machine code)');
    if (!f.name.trim() && !`${f.make} ${f.model}`.trim()) return setError('Enter the make / model or a name');
    setSaving(true);
    try {
      const body = { ...f, name: f.name.trim() || `${f.make} ${f.model}`.trim(), driver: f.driver || null };
      if (f.category !== 'squad') delete body.squad;
      const r = vehicle ? await workshopApi.updateVehicle(vehicle._id, body) : await workshopApi.createVehicle(body);
      onSaved?.(r.data, r.message);
    } catch (e) {
      setError(errMsg(e, 'Could not save the vehicle'));
    } finally {
      setSaving(false);
    }
  };

  const T = (k, label, props = {}) => <TextField fullWidth size="small" label={label} value={f[k] ?? ''} onChange={set(k)} {...props} />;

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>{vehicle ? `Edit ${vehicle.plate} — ${vehicle.name}` : 'Add vehicle'}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={4}>{T('category', 'Category', { select: true, disabled: Boolean(vehicle && vehicle.category === 'squad' && !meta?.canSeeSquad), children: cats.map((c) => <MenuItem key={c.key} value={c.key}>{c.one}</MenuItem>) })}</Grid>
          <Grid item xs={12} sm={4}>{T('plate', 'Vehicle no. / machine code', { required: true })}</Grid>
          <Grid item xs={12} sm={4}>{T('status', 'Status', { select: true, children: STATUSES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>) })}</Grid>
          <Grid item xs={12} sm={4}>{T('make', 'Make')}</Grid>
          <Grid item xs={12} sm={4}>{T('model', 'Model')}</Grid>
          <Grid item xs={12} sm={4}>{T('name', 'Display name', { placeholder: 'e.g. Toyota Double Cabin', helperText: 'Blank = make + model' })}</Grid>
          <Grid item xs={6} sm={3}>{T('year', 'Model year', { type: 'number' })}</Grid>
          <Grid item xs={6} sm={3}>{T('colour', 'Colour')}</Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete freeSolo options={departments} value={f.department || ''} onInputChange={(e, v) => setF((p) => ({ ...p, department: v }))}
              renderInput={(params) => <TextField {...params} size="small" label="Department / location" />} />
          </Grid>
          {f.category === 'bike' && <Grid item xs={12} sm={6}>{T('group', 'Group (e.g. Project Taj, TCM Taj)')}</Grid>}
          <Grid item xs={6} sm={3}>{T('fuel', 'Fuel', { select: true, children: FUELS.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>) })}</Grid>
          <Grid item xs={6} sm={3}>{T('unit', 'Meter', { select: true, children: [<MenuItem key="KM" value="KM">Odometer (KM)</MenuItem>, <MenuItem key="HRS" value="HRS">Engine hours</MenuItem>] })}</Grid>
          {!vehicle && <Grid item xs={6} sm={3}>{T('reading', f.unit === 'HRS' ? 'Current engine hours' : 'Current odometer (KM)', { type: 'number' })}</Grid>}
          <Grid item xs={6} sm={3}>{T('expectedAverage', f.unit === 'HRS' ? 'Expected L / hour' : 'Expected KM / litre', { type: 'number', inputProps: { step: 'any' } })}</Grid>
          <Grid item xs={12} sm={6}>
            {T('driver', 'Assigned driver / operator', { select: true, children: [<MenuItem key="" value=""><em>None</em></MenuItem>, ...(meta?.drivers || []).map((d) => <MenuItem key={d._id} value={d._id}>{d.code} — {d.name}</MenuItem>)] })}
          </Grid>

          {f.category === 'squad' && (
            <>
              <Grid item xs={12}><Divider><Typography variant="caption" fontWeight={700}>Personal Squad details</Typography></Divider></Grid>
              <Grid item xs={4} sm={2}><TextField fullWidth size="small" label="Sr no." type="number" value={f.squad.sr ?? ''} onChange={setSq('sr')} /></Grid>
              <Grid item xs={8} sm={3}><TextField fullWidth size="small" label="Reg (city)" value={f.squad.regCity || ''} onChange={setSq('regCity')} /></Grid>
              <Grid item xs={12} sm={3}><TextField fullWidth size="small" label="Class" value={f.squad.cls || ''} onChange={setSq('cls')} /></Grid>
              <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Ownership" value={f.squad.ownership || ''} onChange={setSq('ownership')} /></Grid>
              <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Condition" value={f.squad.condition || ''} onChange={setSq('condition')} placeholder="Good / Average / Below average" /></Grid>
              <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Remarks from sheet" value={f.squad.sheetRemarks || ''} onChange={setSq('sheetRemarks')} /></Grid>
            </>
          )}

          <Grid item xs={12}><Divider><Typography variant="caption" fontWeight={700}>Other details</Typography></Divider></Grid>
          <Grid item xs={12} sm={4}>{T('chassisNo', 'Chassis no.')}</Grid>
          <Grid item xs={12} sm={4}>{T('engineNo', 'Engine no.')}</Grid>
          <Grid item xs={6} sm={2}>{T('capacity', 'Seats', { type: 'number' })}</Grid>
          <Grid item xs={6} sm={2}>{T('purchasePrice', 'Purchase price', { type: 'number' })}</Grid>
          <Grid item xs={12} sm={4}>{T('purchaseDate', 'Purchase date', { type: 'date', InputLabelProps: { shrink: true } })}</Grid>
          <Grid item xs={12} sm={4}>{T('trakkerPhone', 'Trakker phone')}</Grid>
          <Grid item xs={12} sm={4}>{T('trakkerDeviceId', 'Trakker device ID / IMEI')}</Grid>
          <Grid item xs={12}>{T('remarks', 'Remarks', { multiline: true, minRows: 2 })}</Grid>
        </Grid>
        {!vehicle && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>The standard service plan (oil, filters, tyres, battery…) and document slots are added for the category; change them on the vehicle afterwards.</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : vehicle ? 'Save' : 'Add vehicle'}</Button>
      </DialogActions>
    </Dialog>
  );
}
