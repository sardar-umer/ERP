import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, LinearProgress,
  Box, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as RemoveIcon, EditOutlined as EditIcon } from '@mui/icons-material';
import api from '../../../services/api';

const BASE = '/taj-residencia/society-management/check-list/items';

/** Transfer Category Checklist, as in the Taj ERP: pick a transfer type, then add, change or remove its items */
export default function SocietyCheckListItems() {
  const [data, setData] = useState(null);
  const [type, setType] = useState('');
  const [form, setForm] = useState(null); // { id, name, isRequired } while the window is open
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get(BASE);
      setData(res.data.data);
      setType((t) => t || res.data.data.types[0] || '');
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the check list');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (request, done) => {
    setBusy(true);
    setSaveError('');
    try {
      await request();
      done();
      await load();
    } catch (err) {
      setSaveError(err.response?.data?.message || 'Could not save the check list');
    } finally {
      setBusy(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    const { id, ...values } = form;
    save(() => (id ? api.put(`${BASE}/${id}`, values) : api.post(BASE, { ...values, transferType: type })), () => setForm(null));
  };
  const openForm = (values) => { setSaveError(''); setForm(values); };
  const items = (data?.items || []).filter((i) => i.transferType === type);

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} justifyContent="space-between" spacing={1.5}
        sx={{ pb: 2, mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Typography fontWeight={700} sx={{ textTransform: 'uppercase' }}>Transfer Category Checklist</Typography>
        <Stack direction="row" spacing={1}>
          <TextField select size="small" value={type} onChange={(e) => setType(e.target.value)} sx={{ width: { xs: '100%', md: 340 } }}
            SelectProps={{ SelectDisplayProps: { 'aria-label': 'Transfer type' } }}>
            {(data?.types || []).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
          </TextField>
          {data?.canEdit ? (
            <Button variant="contained" startIcon={<AddIcon />} disabled={!type} sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}
              onClick={() => openForm({ id: null, name: '', isRequired: false })}>Add New</Button>
          ) : null}
        </Stack>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {!data && !error ? <LinearProgress /> : null}
      {data ? (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell sx={{ width: 80 }}>Sr #</TableCell>
                <TableCell>Display Name</TableCell>
                <TableCell sx={{ width: 140 }}>Is Mandatory</TableCell>
                {data.canEdit ? <TableCell sx={{ width: 120 }}>Actions</TableCell> : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((i, n) => (
                <TableRow key={i._id} hover>
                  <TableCell>{n + 1}</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{i.name}</TableCell>
                  <TableCell>{i.isRequired ? 'Yes' : 'No'}</TableCell>
                  {data.canEdit ? (
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Tooltip title="Edit">
                        <IconButton size="small" aria-label={`Edit ${i.name}`} onClick={() => openForm({ id: i._id, name: i.name, isRequired: i.isRequired })}><EditIcon fontSize="small" /></IconButton>
                      </Tooltip>
                      <Tooltip title="Delete">
                        <IconButton size="small" aria-label={`Delete ${i.name}`} onClick={() => { setSaveError(''); setRemoving(i); }}><RemoveIcon fontSize="small" /></IconButton>
                      </Tooltip>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
              {!items.length ? (
                <TableRow><TableCell colSpan={4} align="center" sx={{ py: 4, color: 'text.secondary' }}>No items for this transfer type yet.</TableCell></TableRow>
              ) : null}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}

      {form ? (
        <Dialog open onClose={busy ? undefined : () => setForm(null)} fullWidth maxWidth="sm">
          <Box component="form" onSubmit={submit}>
            <DialogTitle>
              {form.id ? 'Edit item' : 'Add new item'}
              <Typography variant="body2" color="text.secondary">{type}</Typography>
            </DialogTitle>
            <DialogContent dividers>
              {saveError ? <Alert severity="error" sx={{ mb: 2 }}>{saveError}</Alert> : null}
              <TextField autoFocus required fullWidth multiline minRows={3} label="Display Name" value={form.name} inputProps={{ maxLength: 500 }}
                onChange={(e) => { const { value } = e.target; setForm((f) => ({ ...f, name: value })); }} />
              <FormControlLabel sx={{ mt: 1 }} label="Is Mandatory" control={(
                <Checkbox checked={form.isRequired} onChange={(e) => { const { checked } = e.target; setForm((f) => ({ ...f, isRequired: checked })); }} />
              )} />
            </DialogContent>
            <DialogActions>
              <Button type="submit" variant="contained" disabled={busy || !form.name.trim()}>Submit</Button>
              <Button variant="outlined" disabled={busy} onClick={() => setForm(null)}>Close</Button>
            </DialogActions>
          </Box>
        </Dialog>
      ) : null}

      {removing ? (
        <Dialog open onClose={busy ? undefined : () => setRemoving(null)} fullWidth maxWidth="xs">
          <DialogTitle>Delete this item?</DialogTitle>
          <DialogContent>
            {saveError ? <Alert severity="error" sx={{ mb: 2 }}>{saveError}</Alert> : null}
            <Typography sx={{ overflowWrap: 'anywhere' }}>&quot;{removing.name}&quot; comes off the check list of {type}, also for transfers where it was ticked.</Typography>
          </DialogContent>
          <DialogActions>
            <Button color="error" variant="contained" disabled={busy} onClick={() => save(() => api.delete(`${BASE}/${removing._id}`), () => setRemoving(null))}>Delete</Button>
            <Button variant="outlined" disabled={busy} onClick={() => setRemoving(null)}>Close</Button>
          </DialogActions>
        </Dialog>
      ) : null}
    </Paper>
  );
}
