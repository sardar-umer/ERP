import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Chip, Grid, Link, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { Block as RestrictIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow, Reason } from './SocietyCharges';
import { FileButton, OrderField, WorkTable, makeField, useWorkList } from './SocietyWorkParts';
import { fmtDay, orderStatusColor } from './societyFormat';
import { WORK_URL, messageOf, openFile, uploadForm } from './societyWork';

const PATH = '/restrictions';

function AddWindow({ setup, onSaved, onClose }) {
  const [f, setF] = useState({ orderNumber: '', status: setup.statuses[0], authority: setup.authorities[0], date: setup.today, reason: '' });
  const [file, setFile] = useState(null);
  const field = makeField(f, setF);
  const save = async () => {
    await api.post(`${WORK_URL}${PATH}`, uploadForm(f, file));
    onSaved(`Order ${f.orderNumber.trim()} is restricted`);
  };
  return (
    <FormWindow title="Restrict a plot" button="Restrict" color="error" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        <Grid item xs={12}><OrderField value={f.orderNumber} onChange={(orderNumber) => setF((v) => ({ ...v, orderNumber }))} /></Grid>
        {field('status', 'The order becomes', { choices: setup.statuses, sm: 12, required: true })}
        {field('authority', 'Issued by', { choices: setup.authorities, required: true })}
        {field('date', 'Date of the restriction', { type: 'date', required: true })}
        <Grid item xs={12}><Reason value={f.reason} onChange={(reason) => setF((v) => ({ ...v, reason }))} /></Grid>
        <Grid item xs={12}><FileButton file={file} onPick={setFile} label="Attach the order or letter" /></Grid>
        <Grid item xs={12}><Typography variant="body2" color="text.secondary">Until it is lifted, the order cannot be transferred, bought back, merged, cancelled or changed.</Typography></Grid>
      </Grid>
    </FormWindow>
  );
}

function LiftWindow({ row, today, onSaved, onClose }) {
  const [f, setF] = useState({ date: today, reason: '' });
  const field = makeField(f, setF);
  const save = async () => {
    const { data } = await api.post(`${WORK_URL}${PATH}/${row.tajId}/lift`, f);
    onSaved(`The restriction on order ${row.orderNumber} was lifted. The order is "${data.data.status}" again.`);
  };
  return (
    <FormWindow title={`Lift the restriction on order ${row.orderNumber}?`} button="Lift restriction" onSave={save} onClose={onClose}>
      <Typography sx={{ mb: 2 }}>{row.order?.customerName}. Issued by {row.authority || '—'}: {row.reason || '—'}</Typography>
      <Grid container spacing={2}>
        {field('date', 'Lifted on', { type: 'date', required: true, sm: 12 })}
        <Grid item xs={12}><Reason value={f.reason} onChange={(reason) => setF((v) => ({ ...v, reason }))} /></Grid>
      </Grid>
    </FormWindow>
  );
}

/** Society Management → Plot Restriction: plots that NAB, a court or somebody else has stopped */
export default function SocietyRestrictions() {
  const [filters, setFilters] = useState({ state: 'active', search: '' });
  const list = useWorkList(PATH, filters);
  const [open, setOpen] = useState(null); // 'add' or the restriction to lift
  const [message, setMessage] = useState(null);
  const { data } = list;
  const may = data?.may || {};
  const lifted = filters.state === 'lifted';
  const saved = (text) => { setOpen(null); setMessage({ severity: 'success', text }); list.load(); };
  const columns = [
    { key: 'orderNumber', label: 'Order', render: (r) => <Link component={RouterLink} fontWeight={700} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${r.orderNumber}`}>{r.orderNumber}</Link> },
    { key: 'customer', label: 'Customer', render: (r) => <>{r.order?.customerName || '—'}<Typography variant="caption" display="block" color="text.secondary">{r.order?.cnic}</Typography></> },
    { key: 'plot', label: 'Plot', render: (r) => [r.order?.block, r.order?.plotSize, r.order?.plotNumber].filter(Boolean).join(', ') || '—' },
    { key: 'status', label: 'Restriction', render: (r) => <Chip size="small" variant="outlined" color={lifted ? 'default' : orderStatusColor(r.status)} label={r.status} /> },
    { key: 'authority', label: 'Issued by' }, { key: 'date', label: 'Date', oneLine: true, render: (r) => fmtDay(r.date) }, { key: 'reason', label: 'Reason', minWidth: 200 },
    ...(lifted ? [{ key: 'liftedOn', label: 'Lifted on', oneLine: true, render: (r) => fmtDay(r.liftedOn) }, { key: 'liftReason', label: 'Why lifted', minWidth: 160 }] : []),
    {
      key: 'actions', label: '', align: 'right', oneLine: true,
      render: (r) => (
        <>
          {r.file?.id ? <Button size="small" onClick={() => openFile(`${PATH}/${r.tajId}/file`, r.file.name).catch((err) => setMessage({ severity: 'error', text: messageOf(err, 'Could not open the file') }))}>File</Button> : null}
          {data?.on && may.change && !lifted ? <Button size="small" onClick={() => { setMessage(null); setOpen(r); }}>Lift</Button> : null}
        </>
      )
    }
  ];
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Tabs value={filters.state} onChange={(_, state) => setFilters((v) => ({ ...v, state }))}><Tab value="active" label="Restricted now" /><Tab value="lifted" label="Lifted" /></Tabs>
        {data?.on && may.save ? <Button variant="contained" size="small" startIcon={<RestrictIcon />} onClick={() => { setMessage(null); setOpen('add'); }}>Restrict a plot</Button> : null}
      </Stack>
      {data && !data.on ? <Alert severity="info" sx={{ mb: 2 }}>View only: restrictions are set in the Taj ERP until the switch-over.</Alert> : null}
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <TextField size="small" label="Order, customer, plot, reason" value={filters.search} onChange={(e) => setFilters((v) => ({ ...v, search: e.target.value }))} sx={{ mb: 2, width: { xs: '100%', sm: 320 } }} />
      <WorkTable list={list} columns={columns} rowKey={(r) => r.tajId} empty={filters.search ? 'No restriction matches this search.' : lifted ? 'No restriction was lifted yet.' : 'No plot is restricted.'} />
      {open === 'add' ? <AddWindow setup={data} onSaved={saved} onClose={() => setOpen(null)} /> : null}
      {open?.tajId ? <LiftWindow row={open} today={data.today} onSaved={saved} onClose={() => setOpen(null)} /> : null}
    </Box>
  );
}
