import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Chip, Link, Paper, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow } from './SocietyCharges';
import { LETTER_NAMES, LetterWindow } from './SocietyPapers';
import { ChangeLog, Filters, WorkTable, useWorkList, useWorkSetup } from './SocietyWorkParts';
import { fmtDateTime } from './societyFormat';
import { WORK_URL } from './societyWork';

const PARTS = [['subject', 'Subject line', 1], ['opening', 'First sentence', 2], ['notes', 'Notes, one on each line', 6], ['closing', 'Last sentence', 1], ['signatory', 'Under the signature line', 2]];

function WordingWindow({ text, onSaved, onClose }) {
  const [f, setF] = useState(Object.fromEntries(PARTS.map(([k]) => [k, text[k] || ''])));
  const save = async () => { await api.put(`${WORK_URL}/letters/texts/${text.type}`, { ...f, rev: text.rev }); onSaved(); };
  return (
    <FormWindow title={`Wording: ${text.name}`} button={text.confirmed ? 'Save' : 'Confirm this wording'} maxWidth="md" onSave={save} onClose={onClose}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        {PARTS.map(([k, label, minRows]) => <TextField key={k} fullWidth size="small" multiline={k !== 'subject'} minRows={minRows} label={label} value={f[k]} onChange={(e) => setF((v) => ({ ...v, [k]: e.target.value }))} />)}
        <Typography variant="body2" color="text.secondary">Name, plot, prices and date are put in by Tovus. {'{size}'} becomes the plot size, and {'{date}'} the due date of the open down payment. A changed wording is used from now on, also when an old letter is printed again.</Typography>
        <ChangeLog log={text.log} />
      </Stack>
    </FormWindow>
  );
}

function Wording() {
  const [setup, load] = useWorkSetup('/letters/texts');
  const [open, setOpen] = useState(null);
  return (
    <Stack spacing={2}>
      {(setup.texts || []).map((t) => (
        <Paper key={t.type} variant="outlined" sx={{ p: 2 }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
            <Typography fontWeight={700}>{t.name}</Typography>
            <Chip size="small" variant="outlined" color={t.confirmed ? 'success' : 'warning'} label={t.confirmed ? 'In use' : 'To be confirmed'} />
            <Box sx={{ flex: 1 }} />
            {setup.canWrite ? <Button size="small" variant={t.confirmed ? 'outlined' : 'contained'} onClick={() => setOpen(t)} aria-label={`Wording of the ${t.name}`}>{t.confirmed ? 'Change' : 'Check and confirm'}</Button> : null}
          </Stack>
          {!t.confirmed ? <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Compare it with a letter printed by the Taj ERP. Until it is confirmed, only drafts can be printed.</Typography> : null}
          {PARTS.filter(([k]) => t[k]).map(([k, label]) => <Typography key={k} variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 0.5 }}><b>{label}:</b> {t[k]}</Typography>)}
        </Paper>
      ))}
      {open ? <WordingWindow text={open} onSaved={() => { setOpen(null); load(); }} onClose={() => setOpen(null)} /> : null}
    </Stack>
  );
}

function Register() {
  const [filters, setFilters] = useState({ type: '', from: '', to: '', search: '' });
  const list = useWorkList('/letters', filters);
  const [open, setOpen] = useState(null);
  const types = Object.entries(LETTER_NAMES).map(([value, label]) => ({ value, label }));
  const columns = [
    { key: 'number', label: 'Letter number' }, { key: 'type', label: 'Letter', render: (r) => LETTER_NAMES[r.type] },
    { key: 'orderNumber', label: 'Order', render: (r) => (r.orderNumber ? <Link component={RouterLink} fontWeight={700} to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${r.orderNumber}`}>{r.orderNumber}</Link> : '—') },
    { key: 'customerName', label: 'Customer', render: (r) => <>{r.customerName || '—'}<Typography variant="caption" display="block" color="text.secondary">{r.cnic}</Typography></> },
    { key: 'issuedAt', label: 'Given on', oneLine: true, render: (r) => fmtDateTime(r.issuedAt) }, { key: 'byName', label: 'By' },
    { key: 'actions', label: '', align: 'right', render: (r) => (r.orderNumber && (r.type !== 'intimation' || r.transferId) ? <Button size="small" onClick={() => setOpen(r)} aria-label={`Print letter ${r.number}`}>Print</Button> : null) }
  ];
  return (
    <>
      <Filters value={filters} onChange={setFilters} size={3} fields={[{ key: 'type', label: 'Letter', choices: types }, { key: 'from', label: 'From', type: 'date', size: 2 }, { key: 'to', label: 'To', type: 'date', size: 2 }, { key: 'search', label: 'Letter number, order, name or CNIC', size: 5 }]} />
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <WorkTable list={list} columns={columns} rowKey={(r) => r._id} empty="No letter matches this search." />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>A new letter is given on the order: Ops, Sales Ops, tab Letters. The transfer intimation is on the transfer itself, or under Special Transfer, Intimation Letter.</Typography>
      {open ? <LetterWindow kind={open.type} id={open.type === 'intimation' ? open.transferId : open.orderNumber} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/** Society Management → Letters: the numbered letters given to customers, and their wording */
export default function SocietyLetters() {
  const [tab, setTab] = useState('register');
  return (
    <Box>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}><Tab value="register" label="Letters given" /><Tab value="wording" label="Wording" /></Tabs>
      {tab === 'register' ? <Register /> : <Wording />}
    </Box>
  );
}
