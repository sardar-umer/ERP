import React, { useEffect, useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { changeIpcApprover, submitIpc } from '../../services/projectManagementService';
import IpcApproverPicker from './IpcApproverPicker';
import { pkr } from './ipcCertificateDocument';

/**
 * Submit a Draft IPC to its approver, or move an unsigned one to another approver.
 * `ipc` = the IPC, or null when closed; whichever action fits its stage is done.
 */
export default function IpcSubmitDialog({ ipc, onClose, onDone }) {
  const [approver, setApprover] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const changing = ipc?.approvalStatus === 'Pending Approver';
  const current = String(ipc?.approver?._id || ipc?.approver || '');

  useEffect(() => {
    setApprover(current);
    setError('');
  }, [ipc?._id, current]);

  const save = async () => {
    if (!approver) { setError('Select the approver'); return; }
    try {
      setSaving(true);
      setError('');
      const res = changing ? await changeIpcApprover(ipc._id, approver) : await submitIpc(ipc._id, { approver });
      onDone(res.data?.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(ipc)} onClose={() => !saving && onClose()} maxWidth="sm" fullWidth>
      <DialogTitle>{changing ? 'Change approver' : 'Submit for approval'} · IPC #{ipc?.ipcNumber}</DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {changing
            ? 'The IPC moves to the person you select, and they get an alert. The present approver can no longer sign it.'
            : ipc?.givenBeforeTovus
              ? `The advance of ${pkr(ipc.grossAmount)}, given before Tovus, goes to the approver. Once they sign, IPCs can deduct it. It does not go to Audit, the CEO or Finance.`
              : `${pkr(ipc?.netPayableAmount || ipc?.invoiceAmount)} goes to the approver first, then Pre-Audit → Audit Director → CEO Secretariat → CEO. It can't be edited after this unless it is rejected.`}
        </Typography>
        {ipc && <IpcApproverPicker value={approver} onChange={setApprover} initiator={ipc.createdBy} recordOnly={Boolean(ipc.givenBeforeTovus)} />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !approver || (changing && approver === current)}>
          {saving ? 'Saving…' : changing ? 'Change approver' : 'Submit'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
