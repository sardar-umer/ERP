import React, { useState } from 'react';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { approveIpcAsApprover, rejectIpcAsApprover } from '../../services/projectManagementService';

/** Approve & sign / Reject for the person the initiator picked on an IPC */
export default function IpcApproverActions({ ipc, onDone }) {
  const [decision, setDecision] = useState('approve'); // 'approve' | 'reject'
  const [asking, setAsking] = useState(false);
  const [comments, setComments] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const rejecting = decision === 'reject';

  const open = (d) => { setDecision(d); setAsking(true); setComments(''); setError(''); };
  const confirm = async () => {
    if (rejecting && !comments.trim()) { setError('Write the reason for rejection'); return; }
    try {
      setSaving(true);
      setError('');
      const res = await (rejecting ? rejectIpcAsApprover : approveIpcAsApprover)(ipc._id, comments.trim());
      setAsking(false);
      onDone(res.data?.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save your decision');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Button variant="outlined" color="error" onClick={() => open('reject')}>Reject</Button>
      <Button variant="contained" color="success" disableElevation onClick={() => open('approve')}>Approve &amp; sign</Button>
      <Dialog open={asking} onClose={() => !saving && setAsking(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{rejecting ? 'Reject' : 'Approve & sign'} IPC #{ipc.ipcNumber}</DialogTitle>
        <DialogContent dividers>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {rejecting
              ? 'It goes back to the initiator, who revises it and sends it to you again.'
              : ipc.givenBeforeTovus
                ? 'You confirm that this advance was already given before Tovus. Your signature and today\'s date go on it, later IPCs can deduct it, and Finance does not pay it.'
                : 'Your profile signature and today\'s date go on the certificate, and the IPC moves to Pre-Audit.'}
          </Typography>
          <TextField
            fullWidth multiline minRows={2} autoFocus required={rejecting}
            label={rejecting ? 'Reason for rejection' : 'Comments (optional)'}
            value={comments} onChange={(e) => setComments(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAsking(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" color={rejecting ? 'error' : 'success'} onClick={confirm} disabled={saving}>
            {saving ? 'Saving…' : rejecting ? 'Reject IPC' : 'Approve & sign IPC'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
