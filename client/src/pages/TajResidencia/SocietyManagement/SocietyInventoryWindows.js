import React, { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Autocomplete, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Link, Stack, TextField, Typography } from '@mui/material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow } from './SocietyCharges';
import { ChangeLog, ReasonWindow, makeField } from './SocietyWorkParts';
import { fmtDay } from './societyFormat';
import { WORK_URL, messageOf } from './societyWork';

const URL = `${WORK_URL}/inventory`;
const named = (list) => (list || []).map((i) => ({ value: i.code, label: i.name }));

/** Add or change a sector, street, category or plot type. item: { itemKey, name, description, offered } */
export function ItemWindow({ kind, label, item, setup, onSaved, onClose }) {
  const [f, setF] = useState({ name: item?.name || '', description: item?.description || '', isOpen: item ? item.offered !== 'No' : true, sectorCode: '' });
  const field = makeField(f, setF);
  const save = async () => {
    if (item) await api.put(`${URL}/items/${kind}/${encodeURIComponent(item.itemKey)}`, f);
    else await api.post(`${URL}/items/${kind}`, f);
    onSaved(`${label} ${f.name.trim()} was ${item ? 'changed' : 'added'}`);
  };
  return (
    <FormWindow title={item ? `Change ${label.toLowerCase()} ${item.name}` : `New ${label.toLowerCase()}`} button={item ? 'Save changes' : 'Add'} onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {kind === 'street' && !item ? field('sectorCode', 'Sector', { sm: 12, required: true, choices: named(setup.sectors) }) : null}
        {field('name', kind === 'street' ? 'Street number' : 'Name', { sm: 12, required: true, helperText: item ? 'A new name also goes to its plots and orders' : undefined })}
        {field('description', 'Description', { sm: 12, multiline: true, minRows: 2, inputProps: { maxLength: 500 } })}
        <Grid item xs={12}><FormControlLabel control={<Checkbox checked={f.isOpen} onChange={(e) => setF((v) => ({ ...v, isOpen: e.target.checked }))} />} label="Offered for new plots" /></Grid>
      </Grid>
    </FormWindow>
  );
}
export const DeleteItemWindow = ({ kind, label, item, onSaved, onClose }) => (
  <ReasonWindow title={`Delete ${label.toLowerCase()} ${item.name}?`} button="Delete" color="error" onClose={onClose}
    onSave={async (reason) => { await api.post(`${URL}/items/${kind}/${encodeURIComponent(item.itemKey)}/delete`, { reason }); onSaved(`${label} ${item.name} was deleted`); }} />
);

function PlotForm({ plot, order, setup, onSaved, onClose }) {
  const [f, setF] = useState({
    plotNumber: plot?.plotNumber || '', sectorCode: plot?.sectorCode || '', streetCode: plot?.streetCode || '', type: plot?.type || '', sizeCode: plot?.sizeCode || '', categories: (plot?.category || '').split(',').map((c) => c.trim()).filter(Boolean),
    status: plot?.status || 'Active', development: plot?.development || '', area: plot?.area || '', map: plot?.map || '', rdaNumber: plot?.rdaNumber || '', description: plot?.description || ''
  });
  const field = makeField(f, setF);
  const open = (list, code) => (list || []).filter((i) => i.isOpen !== false || i.code === code);
  const sizes = setup.sizes.filter((s) => s.sectorCode === f.sectorCode || s.code === plot?.sizeCode);
  const keep = (list, value) => [{ value: '', label: 'None' }, ...[...new Set([...(list || []), value].filter(Boolean))].map((v) => ({ value: v, label: v }))];
  const statuses = [...new Set([...setup.statuses, plot?.status].filter(Boolean))];
  const save = async () => {
    const { data } = plot ? await api.put(`${URL}/plots/${plot.tajId}`, { ...f, rev: plot.rev }) : await api.post(`${URL}/plots`, f);
    onSaved(`Plot ${f.plotNumber.trim()} was ${plot ? 'changed' : 'added'}`, data.data.tajId);
  };
  return (
    <FormWindow title={plot ? `Change plot ${plot.plotNumber}` : 'New plot'} button={plot ? 'Save changes' : 'Add plot'} maxWidth="md" onSave={save} onClose={onClose}>
      {order ? <Alert severity="info" sx={{ mb: 1 }}>This plot is on order {order.orderNumber}: changes to its number, sector, size and street also go to the order.</Alert> : null}
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('plotNumber', 'Plot number', { sm: 4, required: true })}
        {field('sectorCode', 'Sector', { sm: 4, required: true, choices: named(open(setup.sectors, plot?.sectorCode)), onChange: (e) => setF((v) => ({ ...v, sectorCode: e.target.value, streetCode: '', type: '', sizeCode: '' })) })}
        {field('streetCode', 'Street', { sm: 4, required: !plot || Boolean(plot.streetCode), choices: named(open(setup.streets, plot?.streetCode).filter((s) => s.sectorCode === f.sectorCode)) })}
        {field('type', 'Plot type', { sm: 4, required: !plot || Boolean(plot.sizeCode), choices: [...new Set([...sizes.map((s) => s.type), f.type].filter(Boolean))], onChange: (e) => setF((v) => ({ ...v, type: e.target.value, sizeCode: '' })) })}
        {field('sizeCode', 'Size', { sm: 4, required: !plot || Boolean(plot.sizeCode), choices: sizes.filter((s) => s.type === f.type).map((s) => ({ value: s.code, label: s.size })) })}
        {field('status', 'Status', { sm: 4, required: true, choices: statuses, disabled: Boolean(order) })}
        <Grid item xs={12}>
          <Autocomplete multiple size="small" options={[...new Set([...open(setup.categories).map((c) => c.name), ...f.categories])]} value={f.categories} onChange={(_, categories) => setF((v) => ({ ...v, categories }))}
            renderInput={(params) => <TextField {...params} label="Categories" />} />
        </Grid>
        {field('development', 'Development', { sm: 4, choices: keep(setup.developments, plot?.development) })}
        {field('area', 'Area', { sm: 4, choices: keep(setup.areas, plot?.area) })}
        {field('map', 'Map version', { sm: 4, choices: keep(setup.maps, plot?.map) })}
        {field('rdaNumber', 'RDA number', { sm: 4 })}
        {field('description', 'Description', { sm: 8, inputProps: { maxLength: 500 } })}
      </Grid>
    </FormWindow>
  );
}

function StatusForm({ plot, onSaved, onClose }) {
  const reserve = plot.status === 'Active';
  const [f, setF] = useState({ comments: '' });
  const save = async () => {
    await api.post(`${URL}/plots/${plot.tajId}/status`, { status: reserve ? 'Reserve' : 'Active', comments: f.comments });
    onSaved(`Plot ${plot.plotNumber} is ${reserve ? 'reserved' : 'free again'}`, plot.tajId);
  };
  return (
    <FormWindow title={reserve ? `Reserve plot ${plot.plotNumber}?` : `Make plot ${plot.plotNumber} free again?`} button={reserve ? 'Reserve' : 'Make free'} onSave={save} onClose={onClose}>
      <Typography sx={{ mb: 2 }}>{reserve ? 'A reserved plot is not offered for bookings or allotment.' : 'It will be offered for bookings and allotment.'}</Typography>
      <Grid container>{makeField(f, setF)('comments', 'Comments', { sm: 12, required: true, multiline: true, minRows: 2, inputProps: { maxLength: 500 } })}</Grid>
    </FormWindow>
  );
}

function PossessionForm({ plot, setup, onSaved, onClose }) {
  const [f, setF] = useState({ code: '', date: setup.today, remarks: '' });
  const field = makeField(f, setF);
  const save = async () => { await api.post(`${URL}/plots/${plot.tajId}/possession`, f); onSaved(`The possession of plot ${plot.plotNumber} was marked`, plot.tajId); };
  return (
    <FormWindow title={`Possession of plot ${plot.plotNumber}`} button="Mark" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('code', 'Status', { required: true, choices: named(setup.possession) })}
        {field('date', 'Date', { type: 'date', required: true })}
        {field('remarks', 'Remarks', { sm: 12, inputProps: { maxLength: 500 } })}
      </Grid>
    </FormWindow>
  );
}

/** One plot: what it is, its order, its history, and what can be done with it. plotId 'new' = a new plot */
export function PlotWindow({ plotId, setup, onChanged, onClose }) {
  const [id, setId] = useState(plotId);
  const [data, setData] = useState(null);
  const [reads, setReads] = useState(0);
  const [open, setOpen] = useState('');
  const [message, setMessage] = useState(null);
  useEffect(() => {
    if (id === 'new') return undefined;
    let here = true;
    api.get(`${URL}/plots/${id}`).then((res) => { if (here) setData(res.data.data); }).catch((err) => { if (here) setMessage({ severity: 'error', text: messageOf(err, 'Could not load this plot') }); });
    return () => { here = false; };
  }, [id, reads]);
  const saved = (text, tajId) => { setOpen(''); setMessage({ severity: 'success', text }); setId(tajId); setReads((n) => n + 1); onChanged(); };
  const close = () => setOpen('');
  if (id === 'new') return <PlotForm setup={setup} onSaved={saved} onClose={onClose} />;
  const { plot, order, history } = data || {};
  if (open === 'edit') return <PlotForm plot={plot} order={order} setup={setup} onSaved={saved} onClose={close} />;
  if (open === 'status') return <StatusForm plot={plot} onSaved={saved} onClose={close} />;
  if (open === 'possession') return <PossessionForm plot={plot} setup={setup} onSaved={saved} onClose={close} />;
  if (open === 'delete') {
    return (
      <ReasonWindow title={`Delete plot ${plot.plotNumber}?`} button="Delete" color="error" text="It is switched off: no longer offered, but it stays on record." onClose={close}
        onSave={async (reason) => { await api.post(`${URL}/plots/${plot.tajId}/delete`, { reason }); saved(`Plot ${plot.plotNumber} was deleted`, plot.tajId); }} />
    );
  }
  const can = setup.on && plot;
  const facts = plot ? [
    ['Sector', plot.sector], ['Street', plot.street], ['Size', [plot.size, plot.type].filter(Boolean).join(', ')], ['Category', plot.category], ['Status', plot.isActive ? plot.status : `${plot.status} (switched off)`],
    ['Possession', plot.possession && `${plot.possession}, ${fmtDay(plot.possessionDate)}`], ['Development', plot.development], ['Area', plot.area], ['Map version', plot.map], ['RDA number', plot.rdaNumber], ['Item code', plot.itemCode], ['Description', plot.description]
  ] : [];
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Plot {plot?.plotNumber}</DialogTitle>
      <DialogContent>
        {message ? <Alert severity={message.severity} sx={{ mb: 2 }}>{message.text}</Alert> : null}
        {!plot && !message ? <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress /></Box> : null}
        {plot ? (
          <Stack spacing={2}>
            <Grid container spacing={1}>{facts.map(([label, value]) => <Grid item xs={12} sm={6} key={label}><Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{label}: <b>{value || '—'}</b></Typography></Grid>)}</Grid>
            <Typography variant="body2">
              {order ? <>On order <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${order.orderNumber}`}>{order.orderNumber}</Link>: {[order.customerName, order.status].filter(Boolean).join(', ')}</> : 'Not on an order'}
            </Typography>
            <ChangeLog log={history} newestFirst={false} />
          </Stack>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {can && setup.may.change && plot.isActive && !order ? <Button color="error" onClick={() => setOpen('delete')}>Delete</Button> : null}
        {can && setup.may.save ? <Button onClick={() => setOpen('possession')}>Mark possession</Button> : null}
        {can && setup.may.save && plot.isActive && !order && ['Active', 'Reserve', 'Hold'].includes(plot.status) ? <Button onClick={() => setOpen('status')}>{plot.status === 'Active' ? 'Reserve' : 'Make free again'}</Button> : null}
        {can && setup.may.change ? <Button onClick={() => setOpen('edit')}>Change</Button> : null}
        <Button variant="contained" onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}
