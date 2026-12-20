import React, { useRef, useState } from 'react';
import {
  Alert, Button, CircularProgress, Dialog, DialogContent, DialogTitle, List, ListItemButton, ListItemText, Stack, TextField, Typography
} from '@mui/material';
import api from '../../../services/api';

/** Find a society customer by name, CNIC or code */
export default function SocietyCustomerPicker({ title, onPick, onClose }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const search = async (e) => {
    e.preventDefault();
    const typed = text.trim();
    if (!typed) return;
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError('');
    const digits = typed.replace(/\D/g, '');
    let by = { name: typed };
    if (/^[\d\s-]+$/.test(typed)) by = digits.length > 6 ? { cnic: typed } : { code: digits };
    try {
      const res = await api.get('/taj-residencia/society-management/customers', { params: { ...by, limit: 25, sortBy: 'name', sortDir: 'asc' } });
      if (mine === latest.current) setFound(res.data.data);
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not search the customers');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack component="form" direction="row" spacing={1} onSubmit={search} sx={{ pt: 1 }}>
          <TextField size="small" autoFocus fullWidth label="Name, CNIC or customer code" value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" variant="contained" disabled={loading}>{loading ? <CircularProgress size={20} /> : 'Search'}</Button>
        </Stack>
        {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
        {found && !found.customers.length ? <Typography color="text.secondary" sx={{ mt: 2 }}>No customer found.</Typography> : null}
        <List dense>
          {(found?.customers || []).map((c) => (
            <ListItemButton key={c.tajId} onClick={() => onPick({ tajId: c.tajId, code: c.code, name: c.name, cnic: c.cnic })}>
              <ListItemText primary={c.name || 'No name'} secondary={[c.cnic, `Code ${c.code}`, c.mobile].filter(Boolean).join(' · ')} />
            </ListItemButton>
          ))}
        </List>
        {found?.total > found?.customers.length ? <Typography variant="caption">Showing 25 of {found.total}. Type more to narrow it down.</Typography> : null}
      </DialogContent>
    </Dialog>
  );
}
