import React, { useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography
} from '@mui/material';
import AssignmentTurnedInIcon from '@mui/icons-material/AssignmentTurnedIn';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { SIGNATORY_OPTIONS } from '../../utils/voucherSignatories';

/** Today in Pakistan as YYYY-MM-DD */
const pkToday = () => new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * Marks a payment's voucher(s) signed without going to Bank Reconciliation. The server refuses while finance
 * signatures are missing. `vouchers`: [{ _id, entryNumber }] still to be marked, in order; `details` is shown in
 * the dialog; `onDone` runs after anything was saved.
 */
const MarkVoucherSignedButton = ({ vouchers, details, onDone }) => {
  const [dialog, setDialog] = useState(null);
  const names = (vouchers || []).map((v) => v.entryNumber).join(' and ');
  if (!vouchers?.length) return null;

  const close = () => {
    if (dialog.saving) return;
    setDialog(null);
    if (dialog.savedSome) onDone?.();
  };

  const save = async () => {
    let savedSome = dialog.savedSome;
    setDialog((d) => ({ ...d, saving: true, error: '' }));
    try {
      for (const voucher of vouchers) {
        await api.put(`/finance/journal-entries/${voucher._id}/signed-document`, {
          signedDocumentStatus: 'signed',
          signedDocumentAt: `${dialog.signedOn}T12:00:00+05:00`,
          signedBySignatory: dialog.signatory
        });
        savedSome = true;
      }
      toast.success(`${names} marked as signed`);
      setDialog(null);
      onDone?.();
    } catch (err) {
      setDialog((d) => ({
        ...d, saving: false, savedSome, error: err.response?.data?.message || 'Could not mark the voucher as signed'
      }));
    }
  };

  return (
    <>
      <Button
        size="small"
        variant="contained"
        color="success"
        startIcon={<AssignmentTurnedInIcon />}
        sx={{ mt: 0.5, whiteSpace: 'nowrap', textTransform: 'none' }}
        onClick={() => setDialog({ signedOn: pkToday(), signatory: SIGNATORY_OPTIONS[0].value, saving: false, savedSome: false, error: '' })}
      >
        Mark as signed
      </Button>
      {dialog && (
        <Dialog open onClose={close} fullWidth maxWidth="xs">
          <DialogTitle>Mark voucher as signed</DialogTitle>
          <DialogContent>
            <Typography variant="body2" sx={{ mb: 2 }}><strong>{names}</strong> — {details}</Typography>
            {dialog.error && <Alert severity="error" sx={{ mb: 2 }}>{dialog.error}</Alert>}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                label="Signed date" type="date" fullWidth value={dialog.signedOn}
                InputLabelProps={{ shrink: true }} inputProps={{ max: pkToday() }}
                onChange={(e) => setDialog((d) => ({ ...d, signedOn: e.target.value }))}
              />
              <TextField
                select label="Signed by" fullWidth value={dialog.signatory}
                onChange={(e) => setDialog((d) => ({ ...d, signatory: e.target.value }))}
              >
                {SIGNATORY_OPTIONS.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
              </TextField>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={close} disabled={dialog.saving}>Cancel</Button>
            <Button variant="contained" color="success" onClick={save} disabled={dialog.saving || !dialog.signedOn}>
              {dialog.saving ? 'Saving…' : 'Mark as signed'}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
};

export default MarkVoucherSignedButton;
