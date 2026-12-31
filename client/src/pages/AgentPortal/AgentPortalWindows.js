import React, { useEffect, useRef, useState } from 'react';
import { Alert, Autocomplete, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Link, Stack, TextField, Typography } from '@mui/material';
import { AttachFile as FileIcon, PersonAdd as NewIcon } from '@mui/icons-material';
import SocietyCustomerForm from '../TajResidencia/SocietyManagement/SocietyCustomerForm';
import { messageOf, openFile, uploadForm } from '../TajResidencia/SocietyManagement/societyWork';
import portalApi from './portalApi';

const cnicOf = (v) => {
  const d = v.replace(/\D/g, '').slice(0, 13);
  return [d.slice(0, 5), d.slice(5, 12), d.slice(12)].filter(Boolean).join('-');
};

export const NewCustomerWindow = ({ setup, onSaved, onClose }) => (
  <SocietyCustomerForm setup={setup} onSaved={onSaved} onClose={onClose} post={(body) => portalApi.post('/customers', body)} />
);

/** Puts a customer on a form: one of the agent's own, a new one, or one registered before, found by the CNIC */
export function TagCustomerWindow({ form, onDone, onClose }) {
  const [data, setData] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [cnic, setCnic] = useState('');
  const [found, setFound] = useState(undefined); // null = nobody has this CNIC
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    portalApi.get('/customers').then((res) => setData(res.data.data)).catch((err) => setError(messageOf(err, 'Could not load your customers')));
  }, []);

  const run = async (work, fallback) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(messageOf(err, fallback));
    }
    setBusy(false);
  };
  const tag = (body) => run(async () => {
    const res = await portalApi.post(`/forms/${form.id}/customer`, body);
    onDone(`${res.data.data.customerName} is now on form ${res.data.data.formNumber}`);
  }, 'Could not tag the customer');
  const find = () => run(async () => setFound((await portalApi.post('/customers/find', { cnic })).data.data), 'Could not search');
  const added = async (made) => {
    setAdding(false);
    await tag({ customerId: made.tajId });
  };

  return (
    <>
      <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
        <DialogTitle>Tag customer on form {form.formNumber}</DialogTitle>
        <DialogContent>
          {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
          {form.customerName ? <Alert severity="info" sx={{ mb: 2 }}>Now on this form: {form.customerName}</Alert> : null}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ pt: 1 }}>
            <Autocomplete fullWidth size="small" options={data?.rows || []} loading={!data && !error} value={customer} onChange={(_, c) => setCustomer(c)} getOptionLabel={(c) => `${c.name} (${c.code})`} isOptionEqualToValue={(a, b) => a.id === b.id}
              renderOption={(li, c) => <li {...li} key={c.id}><Box><Typography variant="body2">{c.name}</Typography><Typography variant="caption" color="text.secondary">Code {c.code} · {c.cnic}</Typography></Box></li>}
              noOptionsText="No customer yet" renderInput={(params) => <TextField {...params} label="My customers" />} />
            <Button variant="contained" disabled={busy || !customer} onClick={() => tag({ customerId: customer.id })} sx={{ whiteSpace: 'nowrap' }}>Tag customer</Button>
          </Stack>
          <Divider sx={{ my: 2.5 }}>or</Divider>
          <Button fullWidth variant="outlined" startIcon={<NewIcon />} disabled={busy || !data?.on} onClick={() => setAdding(true)}>New customer</Button>
          <Divider sx={{ my: 2.5 }}>or a customer who is already registered</Divider>
          <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1} onSubmit={(e) => { e.preventDefault(); find(); }}>
            <TextField fullWidth size="small" label="CNIC" placeholder="00000-0000000-0" value={cnic} onChange={(e) => { setCnic(cnicOf(e.target.value)); setFound(undefined); }} />
            <Button type="submit" variant="outlined" disabled={busy || cnic.length !== 15}>Find</Button>
          </Stack>
          {found === null ? <Alert severity="info" sx={{ mt: 1.5 }}>Nobody is registered with this CNIC. Use &quot;New customer&quot;.</Alert> : null}
          {found ? <Alert severity="success" sx={{ mt: 1.5 }} action={<Button color="inherit" size="small" disabled={busy} onClick={() => tag({ cnic })}>Tag</Button>}>{found.name}, code {found.code}</Alert> : null}
        </DialogContent>
        <DialogActions><Button onClick={onClose} disabled={busy}>Close</Button></DialogActions>
      </Dialog>
      {adding ? <NewCustomerWindow setup={data} onSaved={added} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

export function FilesWindow({ form, canAdd, onAdded, onClose }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const pick = async (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      await portalApi.post(`/forms/${form.id}/files`, uploadForm({}, file));
      await onAdded();
    } catch (err) {
      setError(messageOf(err, 'Could not add the file'));
    }
    setBusy(false);
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Files of form {form.formNumber}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        <Stack spacing={1}>
          {form.files.length ? form.files.map((f) => (
            <Link key={f.id} component="button" type="button" variant="body2" sx={{ textAlign: 'left', overflowWrap: 'anywhere' }} onClick={() => openFile(`/forms/${form.id}/files/${f.id}`, f.name, '', portalApi).catch(() => setError('Could not open the file'))}>{f.name}</Link>
          )) : <Typography variant="body2" color="text.secondary">No file yet. Add the CNIC copy, the signed form or a receipt (PDF, JPG or PNG).</Typography>}
        </Stack>
        <input ref={input} type="file" hidden accept=".pdf,.jpg,.jpeg,.png" onChange={pick} />
      </DialogContent>
      <DialogActions>
        {canAdd ? <Button startIcon={busy ? <CircularProgress size={16} /> : <FileIcon />} disabled={busy} onClick={() => input.current.click()} sx={{ mr: 'auto' }}>Add a file</Button> : null}
        <Button onClick={onClose} disabled={busy}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
