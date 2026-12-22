import React, { useState } from 'react';
import { Alert, Box, Button, Checkbox, FormControlLabel, Link, Stack, TextField, Typography } from '@mui/material';
import { PhotoCamera as PhotoIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { FormWindow, Reason } from './SocietyCharges';
import { fmtDateTime } from './societyFormat';

/** Windows for working on a transfer once Tovus keeps the transfers */
export const TRANSFERS_URL = '/taj-residencia/society-management/transfers';
const PHOTOS = [['seller', 'Seller photo'], ['purchaser', 'Purchaser photo'], ['combined', 'Combined photo']];
const MAX_MB = 10;

/** Opens a photo kept in Tovus in a new tab */
export function PhotoLink({ tajId, kind, label }) {
  const [error, setError] = useState('');
  const open = async () => {
    setError('');
    const tab = window.open('', '_blank'); // before the request, or the browser blocks it
    try {
      const res = await api.get(`${TRANSFERS_URL}/${tajId}/photos/${kind}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      if (tab) tab.location.href = url;
      setTimeout(() => window.URL.revokeObjectURL(url), 60 * 1000);
    } catch {
      tab?.close();
      setError(' (could not be opened)');
    }
  };
  return <Typography component="div" variant="body2"><Link component="button" type="button" onClick={open}>{label}</Link>{error}</Typography>;
}

/** Notes, tax receipts, the special mark and the photos */
export function TransferEditWindow({ transfer: t, onSaved, onClose }) {
  const [f, setF] = useState({ notes: t.notes || '', taxNote: t.taxNote || '', isSpecial: Boolean(t.isSpecial) });
  const [files, setFiles] = useState({});
  const [uploaded, setUploaded] = useState([]); // not sent again when a later one is refused
  const set = (key, value) => setF((v) => ({ ...v, [key]: value }));
  const changed = f.notes.trim() !== (t.notes || '') || f.taxNote.trim() !== (t.taxNote || '') || f.isSpecial !== Boolean(t.isSpecial);
  const save = async () => {
    const chosen = PHOTOS.filter(([kind]) => files[kind] && !uploaded.includes(files[kind]));
    if (!changed && !chosen.length && !uploaded.length) throw Object.assign(new Error(), { response: { data: { message: 'Nothing was changed' } } });
    for (const [kind] of chosen) {
      const form = new FormData();
      form.append('file', files[kind]);
      await api.post(`${TRANSFERS_URL}/${t.tajId}/photos/${kind}`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
      setUploaded((u) => [...u, files[kind]]);
    }
    if (changed) await api.put(`${TRANSFERS_URL}/${t.tajId}`, f);
    onSaved(`Transfer ${t.tajId} was saved`);
  };
  return (
    <FormWindow title={`Transfer ${t.tajId}, order ${t.orderCode}`} button="Save" onSave={save} onClose={onClose}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField fullWidth size="small" multiline minRows={2} label="Tax" helperText="Tax receipt numbers and amounts, or a remark" value={f.taxNote} inputProps={{ maxLength: 1000 }} onChange={(e) => set('taxNote', e.target.value)} />
        <TextField fullWidth size="small" multiline minRows={2} label="Notes" value={f.notes} inputProps={{ maxLength: 1000 }} onChange={(e) => set('notes', e.target.value)} />
        <FormControlLabel control={<Checkbox checked={f.isSpecial} onChange={(e) => set('isSpecial', e.target.checked)} />} label="Special transfer" />
        {PHOTOS.map(([kind, label]) => {
          const tooBig = files[kind]?.size > MAX_MB * 1024 * 1024;
          return (
            <Stack key={kind} direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
              <Button component="label" size="small" variant="outlined" startIcon={<PhotoIcon />}>
                {t.photos?.[kind]?.id ? `Replace ${label.toLowerCase()}` : label}
                <input hidden type="file" accept=".jpg,.jpeg,.png" onChange={(e) => { const file = e.target.files[0]; if (file) setFiles((x) => ({ ...x, [kind]: file })); e.target.value = ''; }} />
              </Button>
              <Typography variant="body2" color={tooBig ? 'error' : 'text.secondary'} sx={{ overflowWrap: 'anywhere' }}>
                {tooBig ? `Larger than ${MAX_MB} MB: choose a smaller picture` : files[kind]?.name || (t.photos?.[kind]?.id ? 'Saved already' : 'JPG or PNG')}
              </Typography>
            </Stack>
          );
        })}
        {t.log?.length ? (
          <Box>
            <Typography variant="body2" fontWeight={700}>What was done</Typography>
            {[...t.log].reverse().map((l) => <Typography key={`${l.at}${l.note}`} variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{fmtDateTime(l.at)}, {l.byName}: {l.note}</Typography>)}
          </Box>
        ) : null}
      </Stack>
    </FormWindow>
  );
}

export function TransferCancelWindow({ transfer: t, onSaved, onClose }) {
  const [reason, setReason] = useState('');
  const save = async () => {
    const { keptVouchers } = (await api.post(`${TRANSFERS_URL}/${t.tajId}/cancel`, { reason })).data.data;
    onSaved(`Transfer ${t.tajId} was cancelled.${keptVouchers.length ? ` Money was already received on voucher ${keptVouchers.join(' and ')}, so it stays on the order.` : ''}`);
  };
  return (
    <FormWindow title={`Cancel transfer ${t.tajId}?`} button="Cancel transfer" color="error" onSave={save} onClose={onClose}>
      <Typography sx={{ mb: 2 }}>Order {t.orderCode} stays with {t.seller.name || 'its owner'}. The unpaid transfer fee is taken off the order; a fee with money on it stays.</Typography>
      <Reason value={reason} onChange={setReason} />
    </FormWindow>
  );
}

/** All approvals are given, but making the purchaser the owner was cut off or refused */
export function TransferFinishWindow({ transfer: t, onSaved, onClose }) {
  const save = async () => {
    await api.post(`${TRANSFERS_URL}/${t.tajId}/finish`);
    onSaved(`${t.purchaser.name} is the owner of order ${t.orderCode} now`);
  };
  return (
    <FormWindow title={`Finish transfer ${t.tajId}?`} button="Finish" onSave={save} onClose={onClose}>
      <Alert severity="info">All approvals are given. {t.purchaser.name} becomes the owner of order {t.orderCode}.</Alert>
    </FormWindow>
  );
}
