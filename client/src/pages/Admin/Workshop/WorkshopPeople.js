import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, LinearProgress,
  MenuItem, Snackbar, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon } from '@mui/icons-material';
import workshopApi, { errMsg } from './workshopApi';
import { CATEGORIES, PageHead, Pill, Plate, fd, inputDate, usePaged } from './workshopUi';

const expiry = (date) => {
  if (!date) return <Typography variant="body2" color="text.secondary">Not entered</Typography>;
  const left = Math.floor((new Date(date) - Date.now()) / 86400000) + 1;
  return <Pill state={left < 0 ? 'over' : left <= 30 ? 'due' : 'ok'}>{fd(date)} · {left < 0 ? `expired ${-left} d ago` : `${left} d left`}</Pill>;
};

const CONFIG = {
  staff: {
    title: 'Staff', sub: 'Transport department staff · mechanics can be assigned to work orders',
    list: (p) => workshopApi.staff(p), save: (b) => workshopApi.saveStaff(b), remove: (id) => workshopApi.removeStaff(id),
    blank: { name: '', role: '', section: '', duties: '', isMechanic: false, mechanicFor: [], phone: '', cnic: '', cnicExpiry: '', licenseNo: '', licenseExpiry: '', joinDate: '', notes: '' },
    dates: ['cnicExpiry', 'licenseExpiry', 'joinDate']
  },
  drivers: {
    title: 'Drivers', sub: 'Drivers and machine operators, their licences and assigned vehicles',
    list: (p) => workshopApi.drivers(p), save: (b) => workshopApi.saveDriver(b), remove: (id) => workshopApi.removeDriver(id),
    blank: { name: '', category: 'Lite vehicle driver', phone: '', cnic: '', licenseNo: '', licenseType: 'LTV', licenseExpiry: '', vehicle: '', status: 'On duty', notes: '' },
    dates: ['licenseExpiry']
  }
};
const DRIVER_CATS = ['Lite vehicle driver', 'Heavy machine operator', 'Tractor driver', 'Motorbike rider', 'Squad driver', 'Other'];
const DRIVER_STATUS = ['On duty', 'On leave', 'Off duty', 'Left'];

export default function WorkshopPeople({ kind }) {
  const cfg = CONFIG[kind];
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [edit, setEdit] = useState(null);
  const [saving, setSaving] = useState(false);

  const [pageRows, pageRowsPager] = usePaged(rows);
  const load = useCallback(() => cfg.list().then((r) => setRows(r.data)).catch((e) => setError(errMsg(e))), [cfg]);
  useEffect(() => {
    load();
    workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {});
    if (kind === 'drivers') workshopApi.vehicles({}).then((r) => setVehicles(r.data)).catch(() => {});
  }, [load, kind]);

  const open = useCallback((row) => {
    const b = { ...cfg.blank, ...(row || {}) };
    cfg.dates.forEach((k) => { b[k] = inputDate(b[k]); });
    if (kind === 'drivers') b.vehicle = row?.vehicle?._id || '';
    setEdit(b);
  }, [cfg, kind]);
  useEffect(() => {
    const id = params.get('open');
    if (id && rows) { const r = rows.find((x) => x._id === id); if (r) open(r); setParams({}, { replace: true }); }
  }, [params, rows, open, setParams]);

  const save = async () => {
    setSaving(true);
    try { const r = await cfg.save({ ...edit, vehicle: edit.vehicle || null }); setMsg(r.message); setEdit(null); load(); } catch (e) { setMsg(errMsg(e)); } finally { setSaving(false); }
  };
  const set = (k) => (e) => setEdit((p) => ({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const F = (k, label, props = {}) => <TextField fullWidth size="small" label={label} value={edit?.[k] ?? ''} onChange={set(k)} {...props} />;
  const D = (k, label) => F(k, label, { type: 'date', InputLabelProps: { shrink: true } });

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead title={cfg.title} sub={cfg.sub} actions={meta?.canCreate && <Button variant="contained" startIcon={<AddIcon />} onClick={() => open(null)}>Add</Button>} />
      {error && <Alert severity="error">{error}</Alert>}
      {!rows ? <LinearProgress /> : (
        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              {kind === 'staff' ? (
                <TableRow><TableCell>Code</TableCell><TableCell>Name</TableCell><TableCell>Role / section</TableCell><TableCell>Phone</TableCell><TableCell>CNIC expiry</TableCell><TableCell>Licence expiry</TableCell><TableCell /></TableRow>
              ) : (
                <TableRow><TableCell>Code</TableCell><TableCell>Name</TableCell><TableCell>Category</TableCell><TableCell>Phone</TableCell><TableCell>Licence</TableCell><TableCell>Licence expiry</TableCell><TableCell>Vehicle</TableCell><TableCell>Status</TableCell><TableCell /></TableRow>
              )}
            </TableHead>
            <TableBody>
              {pageRows.map((r) => (
                <TableRow key={r._id} hover>
                  <TableCell>{r.code}</TableCell>
                  <TableCell><b>{r.name}</b>{r.isMechanic && <Typography variant="caption" display="block" color="primary">Mechanic · {(r.mechanicFor || []).join(', ') || 'all'}</Typography>}</TableCell>
                  {kind === 'staff' ? (
                    <>
                      <TableCell>{r.role}<Typography variant="caption" display="block" color="text.secondary">{r.section}</Typography></TableCell>
                      <TableCell>{r.phone || '—'}</TableCell><TableCell>{expiry(r.cnicExpiry)}</TableCell><TableCell>{r.licenseNo ? expiry(r.licenseExpiry) : '—'}</TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell>{r.category}</TableCell><TableCell>{r.phone || '—'}</TableCell><TableCell>{r.licenseNo || '—'}{r.licenseType ? ` (${r.licenseType})` : ''}</TableCell>
                      <TableCell>{expiry(r.licenseExpiry)}</TableCell>
                      <TableCell>{r.vehicle ? <Box sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/vehicles/${r.vehicle._id}`)}><Plate>{r.vehicle.plate}</Plate> {r.vehicle.name}</Box> : '—'}</TableCell>
                      <TableCell><Pill state={r.status === 'On duty' ? 'ok' : r.status === 'Left' ? 'over' : 'due'}>{r.status}</Pill></TableCell>
                    </>
                  )}
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {meta?.canUpdate && <IconButton size="small" onClick={() => open(r)}><EditIcon fontSize="small" /></IconButton>}
                    {meta?.canDelete && <IconButton size="small" onClick={() => window.confirm(`Remove ${r.name}?`) && cfg.remove(r._id).then((x) => { setMsg(x.message); load(); }).catch((e) => setMsg(errMsg(e)))}><DeleteIcon fontSize="small" /></IconButton>}
                  </TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={9}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No one added yet.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
          {pageRowsPager}
        </Box>
      )}

      <Dialog open={Boolean(edit)} onClose={() => !saving && setEdit(null)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>{edit?._id ? `Edit ${edit.name}` : `Add ${kind === 'staff' ? 'staff member' : 'driver'}`}</DialogTitle>
        {edit && (
          <DialogContent dividers>
            <Grid container spacing={1.5}>
              <Grid item xs={12} sm={6}>{F('name', 'Name', { required: true })}</Grid>
              {kind === 'staff' ? (
                <>
                  <Grid item xs={12} sm={6}>{F('role', 'Role / designation')}</Grid>
                  <Grid item xs={12} sm={6}>{F('section', 'Section')}</Grid>
                  <Grid item xs={12} sm={6}>{F('phone', 'Phone')}</Grid>
                  <Grid item xs={12}>{F('duties', 'Duties', { multiline: true, minRows: 2 })}</Grid>
                  <Grid item xs={12} sm={4}><FormControlLabel control={<Checkbox checked={Boolean(edit.isMechanic)} onChange={set('isMechanic')} />} label="Mechanic (can do work orders)" /></Grid>
                  {edit.isMechanic && (
                    <Grid item xs={12} sm={8}>
                      {F('mechanicFor', 'Works on', { select: true, SelectProps: { multiple: true }, value: edit.mechanicFor || [], children: CATEGORIES.map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>) })}
                    </Grid>
                  )}
                  <Grid item xs={12} sm={4}>{F('cnic', 'CNIC')}</Grid>
                  <Grid item xs={12} sm={4}>{D('cnicExpiry', 'CNIC expiry')}</Grid>
                  <Grid item xs={12} sm={4}>{D('joinDate', 'Joining date')}</Grid>
                  <Grid item xs={12} sm={6}>{F('licenseNo', 'Driving licence no.')}</Grid>
                  <Grid item xs={12} sm={6}>{D('licenseExpiry', 'Licence expiry')}</Grid>
                </>
              ) : (
                <>
                  <Grid item xs={12} sm={6}>{F('category', 'Category', { select: true, children: DRIVER_CATS.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>) })}</Grid>
                  <Grid item xs={12} sm={4}>{F('phone', 'Phone')}</Grid>
                  <Grid item xs={12} sm={4}>{F('cnic', 'CNIC')}</Grid>
                  <Grid item xs={12} sm={4}>{F('status', 'Status', { select: true, children: DRIVER_STATUS.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>) })}</Grid>
                  <Grid item xs={12} sm={4}>{F('licenseNo', 'Licence no.')}</Grid>
                  <Grid item xs={12} sm={4}>{F('licenseType', 'Licence type', { select: true, children: ['LTV', 'HTV', 'Motorcycle', 'PSV', 'Tractor', 'Other'].map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>) })}</Grid>
                  <Grid item xs={12} sm={4}>{D('licenseExpiry', 'Licence expiry')}</Grid>
                  <Grid item xs={12}>
                    {F('vehicle', 'Assigned vehicle', { select: true, children: [<MenuItem key="" value=""><em>None</em></MenuItem>, ...vehicles.map((v) => <MenuItem key={v._id} value={v._id}>{v.plate} — {v.name}{v.driver && v.driver._id !== edit._id ? ` (now: ${v.driver.name})` : ''}</MenuItem>)] })}
                  </Grid>
                </>
              )}
              <Grid item xs={12}>{F('notes', 'Notes', { multiline: true, minRows: 2 })}</Grid>
            </Grid>
          </DialogContent>
        )}
        <DialogActions>
          <Button onClick={() => setEdit(null)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={save} disabled={saving || !String(edit?.name || '').trim()}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogActions>
      </Dialog>
      <Snackbar open={Boolean(msg)} autoHideDuration={3000} onClose={() => setMsg('')} message={msg} />
    </Box>
  );
}
