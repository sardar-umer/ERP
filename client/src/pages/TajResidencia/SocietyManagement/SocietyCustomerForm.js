import React, { useEffect, useState } from 'react';
import {
  Alert, Button, Checkbox, Chip, FormControlLabel, Grid, IconButton, MenuItem, Paper, Radio, Stack, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as DeleteIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { FormWindow } from './SocietyCharges';

export const CUSTOMERS_URL = '/taj-residencia/society-management/customers';
const OFF = { on: false, canSave: false, relations: [], addressTypes: [], genders: [] };

/** May this user add and change customers, and the choices of the form */
export const useCustomerSetup = () => {
  const [setup, setSetup] = useState(OFF);
  useEffect(() => {
    let here = true;
    api.get(`${CUSTOMERS_URL}/setup`).then((res) => { if (here) setSetup(res.data.data); }).catch(() => {}); // without it the page is view only
    return () => { here = false; };
  }, []);
  return setup;
};

/** 9999900000001 → 99999-0000000-1 while typing */
const cnicOf = (v) => {
  const d = v.replace(/\D/g, '').slice(0, 13);
  return [d.slice(0, 5), d.slice(5, 12), d.slice(12)].filter(Boolean).join('-');
};
let made = 0;
const newId = () => { made += 1; return `new-${Date.now()}-${made}`; };

const FIELDS = ['firstName', 'lastName', 'relationName', 'cnic', 'mobile', 'landline', 'email', 'referralName', 'referralCnic', 'notes'];

/** Add a customer, or change one (customer = the record from the server, with its addresses and next of kin). post: how a new one is saved, for the Agent Portal */
export default function SocietyCustomerForm({ customer, setup, onSaved, onClose, post = (body) => api.post(CUSTOMERS_URL, body) }) {
  const [f, setF] = useState(() => ({
    ...Object.fromEntries(FIELDS.map((k) => [k, customer?.[k] || ''])), isFiler: Boolean(customer?.isFiler),
    addresses: customer?.addresses || [], contacts: customer?.contacts || []
  }));
  const set = (key, value) => setF((v) => ({ ...v, [key]: value }));
  const setRow = (list, id, values) => setF((v) => ({ ...v, [list]: v[list].map((r) => (r.id === id ? { ...r, ...values } : r)) }));
  const dropRow = (list, id) => setF((v) => ({ ...v, [list]: v[list].filter((r) => r.id !== id) }));
  const addAddress = () => setF((v) => ({
    ...v, addresses: [...v.addresses, { id: newId(), type: 'Permanent', text: '', city: '', country: 'Pakistan', isCurrent: !v.addresses.some((a) => a.isCurrent) }]
  }));
  const addContact = () => setF((v) => ({ ...v, contacts: [...v.contacts, { id: newId(), relation: '', name: '', cnic: '', mobile: '', email: '', gender: '' }] }));
  const choices = (list, value) => (value && !list.includes(value) ? [value, ...list] : list);

  const field = (key, label, props = {}, sm = 4) => (
    <Grid item xs={12} sm={sm}>
      <TextField fullWidth size="small" label={label} value={f[key]} inputProps={{ maxLength: 100 }} {...props}
        onChange={(e) => set(key, e.target.value)} />
    </Grid>
  );
  const rowField = (list, r, key, label, sm, props = {}) => {
    const { isCnic, ...rest } = props;
    return (
      <Grid item xs={12} sm={sm}>
        <TextField fullWidth size="small" label={label} value={r[key] || ''} {...rest}
          onChange={(e) => setRow(list, r.id, { [key]: isCnic ? cnicOf(e.target.value) : e.target.value })} />
      </Grid>
    );
  };

  const save = async () => {
    const res = customer
      ? await api.put(`${CUSTOMERS_URL}/${customer.tajId}`, { ...f, rev: customer.rev })
      : await post(f);
    onSaved(res.data.data);
  };

  return (
    <FormWindow title={customer ? `Change customer ${customer.code}` : 'New customer'} button={customer ? 'Save changes' : 'Add customer'} maxWidth="md" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('firstName', 'First name', { required: true, autoFocus: !customer })}
        {field('lastName', 'Last name', { required: true })}
        {field('relationName', 'S/O, D/O or W/O', { required: customer?.relationName !== '' })}
        <Grid item xs={12} sm={4}>
          <TextField fullWidth required size="small" label="CNIC" value={f.cnic} placeholder="00000-0000000-0" onChange={(e) => set('cnic', cnicOf(e.target.value))} />
        </Grid>
        {field('mobile', 'Mobile', { required: true, placeholder: '0300-0000000' })}
        {field('landline', 'Landline')}
        {field('email', 'Email', { type: 'email' })}
        {field('referralName', 'Referral name')}
        <Grid item xs={12} sm={4}>
          <TextField fullWidth size="small" label="Referral CNIC" value={f.referralCnic} placeholder="00000-0000000-0" onChange={(e) => set('referralCnic', cnicOf(e.target.value))} />
        </Grid>
        {field('notes', 'Notes', { multiline: true, minRows: 1, inputProps: { maxLength: 1000 } }, 8)}
        <Grid item xs={12} sm={4}>
          <FormControlLabel control={<Checkbox checked={f.isFiler} onChange={(e) => set('isFiler', e.target.checked)} />} label="Tax filer" />
        </Grid>
      </Grid>
      {customer && f.cnic !== customer.cnic ? <Alert severity="info" sx={{ mt: 2 }}>The new CNIC will also show on this customer&apos;s orders.</Alert> : null}

      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 3, mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={700}>Addresses</Typography>
        <Button size="small" startIcon={<AddIcon />} onClick={addAddress}>Add address</Button>
      </Stack>
      {f.addresses.length ? null : <Typography variant="body2" color="text.secondary">No address yet.</Typography>}
      {f.addresses.map((a) => (
        <Paper key={a.id} variant="outlined" sx={{ p: 1.5, mb: 1 }}>
          <Grid container spacing={1.5} alignItems="center">
            {rowField('addresses', a, 'type', 'Type', 3, { select: true, required: true, children: choices(setup.addressTypes, a.type).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>) })}
            {rowField('addresses', a, 'text', 'Address', 9, { required: true, multiline: true, inputProps: { maxLength: 500 } })}
            {rowField('addresses', a, 'city', 'City', 3)}
            {rowField('addresses', a, 'country', 'Country', 3)}
            <Grid item xs={9} sm={5}>
              <FormControlLabel label="Current address (printed on papers)"
                control={<Radio size="small" checked={Boolean(a.isCurrent)} onChange={() => setF((v) => ({ ...v, addresses: v.addresses.map((x) => ({ ...x, isCurrent: x.id === a.id })) }))} />} />
            </Grid>
            <Grid item xs={3} sm={1} sx={{ textAlign: 'right' }}>
              <Tooltip title="Take this address off"><IconButton size="small" aria-label="Take this address off" onClick={() => dropRow('addresses', a.id)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
            </Grid>
          </Grid>
        </Paper>
      ))}

      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 3, mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={700}>Next of kin</Typography>
        <Button size="small" startIcon={<AddIcon />} onClick={addContact}>Add next of kin</Button>
      </Stack>
      {f.contacts.length ? null : <Typography variant="body2" color="text.secondary">No next of kin yet.</Typography>}
      {f.contacts.map((c) => (
        <Paper key={c.id} variant="outlined" sx={{ p: 1.5, mb: 1 }}>
          <Grid container spacing={1.5} alignItems="center">
            {rowField('contacts', c, 'relation', 'Relation', 3, { select: true, required: true, children: choices(setup.relations, c.relation).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>) })}
            {rowField('contacts', c, 'name', 'Name', 5, { required: true })}
            {rowField('contacts', c, 'cnic', 'CNIC', 4, { isCnic: true })}
            {rowField('contacts', c, 'mobile', 'Mobile', 3)}
            {rowField('contacts', c, 'email', 'Email', 5)}
            {rowField('contacts', c, 'gender', 'Gender', 3, { select: true, children: choices(setup.genders, c.gender).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>) })}
            <Grid item xs={12} sm={1} sx={{ textAlign: 'right' }}>
              <Tooltip title="Take this person off"><IconButton size="small" aria-label="Take this person off" onClick={() => dropRow('contacts', c.id)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
            </Grid>
          </Grid>
        </Paper>
      ))}
    </FormWindow>
  );
}

/** Addresses and next of kin of a customer, to look at */
export function CustomerPeople({ customer }) {
  const box = (title, rows, empty) => (
    <Grid item xs={12} md={6}>
      <Paper variant="outlined" sx={{ p: 2.5, height: '100%' }}>
        <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>{title}</Typography>
        {rows.length ? <Stack spacing={1.5}>{rows}</Stack> : <Typography variant="body2" color="text.secondary">{empty}</Typography>}
      </Paper>
    </Grid>
  );
  return (
    <Grid container spacing={2} sx={{ mt: 0 }}>
      {box('Addresses', customer.addresses.map((a) => (
        <div key={a.id}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="caption" color="text.secondary">{a.type || 'Address'}</Typography>
            {a.isCurrent ? <Chip size="small" color="success" variant="outlined" label="Current" /> : null}
          </Stack>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{[a.text, a.city, a.country].filter(Boolean).join(', ')}</Typography>
        </div>
      )), 'No address.')}
      {box('Next of kin', customer.contacts.map((c) => (
        <div key={c.id}>
          <Typography variant="body2" fontWeight={600}>{c.name || 'No name'}{c.relation ? ` (${c.relation})` : ''}</Typography>
          <Typography variant="body2" color="text.secondary">{[c.cnic, c.mobile, c.email].filter(Boolean).join(' · ') || 'No contact details'}</Typography>
        </div>
      )), 'No next of kin.')}
    </Grid>
  );
}
