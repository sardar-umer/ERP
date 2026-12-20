import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Paper, Stack, Typography } from '@mui/material';
import { Add as AddIcon } from '@mui/icons-material';
import api from '../../../services/api';

export const APPROVALS_URL = '/taj-residencia/society-management/approval-master';
export const RECORDS = [10, 25, 50, 100];
export const TABLE_LINES = { '& th': { fontWeight: 700 }, '& td': { verticalAlign: 'top' } };
const messageOf = (err, fallback) => err.response?.data?.message || fallback;

/** Types, authorities with their users, and stages */
export function useApprovalSetup() {
  const [setup, setSetup] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setSetup((await api.get(`${APPROVALS_URL}/setup`)).data.data);
      setError('');
    } catch (err) {
      setError(messageOf(err, 'Could not load the approval setup'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  return { setup, error, load };
}

/** Frame of every Approval Master page */
export const ApprovalPage = ({ title, addLabel, onAdd, loading, error, message, children }) => (
  <Paper variant="outlined" sx={{ p: 2 }}>
    <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} alignItems="center" justifyContent="space-between" sx={{ pb: 2, mb: 1, borderBottom: 1, borderColor: 'divider' }}>
      <Typography fontWeight={700} sx={{ textTransform: 'uppercase' }}>{title}</Typography>
      {onAdd ? <Button variant="contained" startIcon={<AddIcon />} onClick={onAdd}>{addLabel}</Button> : null}
    </Stack>
    <Box sx={{ height: 4, mb: 1 }}>{loading ? <LinearProgress /> : null}</Box>
    {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
    {message ? <Alert severity="success" sx={{ mb: 2 }}>{message}</Alert> : null}
    {children}
  </Paper>
);

/** A window that saves something: stays open with the reason when it is refused. onSave returns the request. */
export function SaveWindow({ title, saveLabel = 'Save', color = 'primary', disabled, maxWidth = 'sm', onSave, onSaved, onClose, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSave();
      onSaved();
    } catch (err) {
      setError(messageOf(err, 'Could not save'));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth={maxWidth}>
      <Box component="form" onSubmit={submit} sx={{ display: 'contents' }}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            {children}
            {error ? <Alert severity="error">{error}</Alert> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button variant="outlined" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="contained" color={color} disabled={busy || disabled}>{busy ? 'Saving…' : saveLabel}</Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
