import React, { useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid,
  IconButton, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography
} from '@mui/material';
import { Add as AddIcon, Close as CloseIcon, DeleteOutline as RemoveIcon } from '@mui/icons-material';

/**
 * Taj Banks: add or edit an entry with its details.
 *   Bank       — bank, then one or more accounts (branch, branch code, title, current / savings, account no.)
 *                Each account becomes its own entry, picked separately on deposits.
 *   Cash       — name only
 *   Adjustment — no money moves (waiver / correction), name only
 */

export const PAKISTAN_BANKS = [
  'Allied Bank', 'Askari Bank', 'Bank Alfalah', 'Bank Al Habib', 'Bank Islami', 'Bank of Khyber', 'Bank of Punjab',
  'Dubai Islamic Bank', 'Faysal Bank', 'First Women Bank', 'Habib Bank (HBL)', 'Habib Metropolitan Bank', 'JS Bank',
  'MCB Bank', 'MCB Islamic Bank', 'Meezan Bank', 'National Bank of Pakistan', 'Samba Bank', 'Silk Bank', 'Sindh Bank',
  'Soneri Bank', 'Standard Chartered', 'Summit Bank', 'United Bank (UBL)', 'Al Baraka Bank', 'Bank of Azad Jammu & Kashmir'
];

export const KIND_INFO = {
  bank: { label: 'Bank', color: 'primary' },
  cash: { label: 'Cash', color: 'success' },
  adjustment: { label: 'Non-cash adjustment', color: 'warning' }
};
export const ACCOUNT_TYPE_LABEL = { current: 'Current', savings: 'Savings' };

const emptyAccount = () => ({ branch: '', branchCode: '', accountTitle: '', accountType: '', accountNumber: '' });

const AccountFields = ({ value, onChange, index, onRemove }) => {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value });
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      {index !== null && (
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
          <Typography variant="subtitle2">Account {index + 1}</Typography>
          {onRemove && <IconButton size="small" onClick={onRemove} title="Remove this account"><RemoveIcon fontSize="small" /></IconButton>}
        </Stack>
      )}
      <Grid container spacing={2}>
        <Grid item xs={12} sm={8}>
          <TextField fullWidth size="small" label="Branch *" placeholder="e.g. Centaurus, Islamabad" value={value.branch} onChange={set('branch')} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <TextField fullWidth size="small" label="Branch code" placeholder="e.g. 0129" value={value.branchCode} onChange={set('branchCode')} />
        </Grid>
        <Grid item xs={12} sm={8}>
          <TextField fullWidth size="small" label="Account title *" placeholder="e.g. Taj Residencia" value={value.accountTitle} onChange={set('accountTitle')} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <ToggleButtonGroup
            fullWidth size="small" exclusive color="primary"
            value={value.accountType || null}
            onChange={(_, v) => v && onChange({ ...value, accountType: v })}
          >
            <ToggleButton value="current">Current</ToggleButton>
            <ToggleButton value="savings">Savings</ToggleButton>
          </ToggleButtonGroup>
        </Grid>
        <Grid item xs={12}>
          <TextField
            fullWidth size="small" label="Account number / IBAN *"
            placeholder="e.g. PK81ABPA0010000076780246 or 0010000076780246"
            value={value.accountNumber} onChange={set('accountNumber')}
            inputProps={{ style: { fontFamily: 'monospace' } }}
          />
        </Grid>
      </Grid>
    </Paper>
  );
};

const TajBankDetailsDialog = ({ open, bank, onClose, onSave }) => {
  const editing = Boolean(bank);
  const [kind, setKind] = useState('bank');
  const [name, setName] = useState('');
  const [bankName, setBankName] = useState('');
  const [accounts, setAccounts] = useState([emptyAccount()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setSaving(false);
    if (bank) {
      setKind(bank.kind || 'bank');
      setName(bank.name || '');
      setBankName(bank.bankName || '');
      setAccounts([{
        branch: bank.branch || '',
        branchCode: bank.branchCode || '',
        accountTitle: bank.accountTitle || '',
        accountType: bank.accountType || '',
        accountNumber: bank.accountNumber || ''
      }]);
    } else {
      setKind('bank');
      setName('');
      setBankName('');
      setAccounts([emptyAccount()]);
    }
  }, [open, bank]);

  const submit = async () => {
    setError('');
    let payload;
    if (kind === 'bank') {
      if (!bankName.trim()) { setError('Choose the bank'); return; }
      payload = editing ? { kind, bankName, ...accounts[0] } : { kind, bankName, accounts };
    } else {
      if (!name.trim()) { setError(kind === 'cash' ? 'Enter a name, e.g. Cash – Office counter' : 'Enter a name, e.g. CAM charges adjustment'); return; }
      payload = { kind, name };
    }
    try {
      setSaving(true);
      await onSave(payload);
    } catch (err) {
      setError(err?.response?.data?.message || err.message || 'Could not save');
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>{editing ? `Bank details — ${bank.name}` : 'Add Bank / Cash'}</span>
        <IconButton onClick={onClose} size="small" disabled={saving}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {editing && bank.used > 0 && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {bank.used} deposit(s) / payment(s) use this entry, so its name stays "{bank.name}". The details below are saved with it.
          </Alert>
        )}

        <Typography variant="subtitle2" gutterBottom>Type</Typography>
        <ToggleButtonGroup fullWidth exclusive color="primary" value={kind} onChange={(_, v) => v && setKind(v)} sx={{ mb: 2 }}>
          <ToggleButton value="bank">Bank</ToggleButton>
          <ToggleButton value="cash">Cash</ToggleButton>
          <ToggleButton value="adjustment">Non-cash adjustment</ToggleButton>
        </ToggleButtonGroup>

        {kind === 'bank' ? (
          <>
            <Autocomplete
              freeSolo
              options={PAKISTAN_BANKS}
              value={bankName}
              onChange={(_, v) => setBankName(v || '')}
              onInputChange={(_, v) => setBankName(v || '')}
              renderInput={(params) => <TextField {...params} size="small" label="Bank *" placeholder="Choose or type the bank" />}
              sx={{ mb: 2 }}
            />
            <Stack spacing={2}>
              {accounts.map((a, i) => (
                <AccountFields
                  key={i}
                  index={editing ? null : i}
                  value={a}
                  onChange={(v) => setAccounts((list) => list.map((x, j) => (j === i ? v : x)))}
                  onRemove={!editing && accounts.length > 1 ? () => setAccounts((list) => list.filter((_, j) => j !== i)) : null}
                />
              ))}
            </Stack>
            {!editing && (
              <Button startIcon={<AddIcon />} sx={{ mt: 1.5 }} onClick={() => setAccounts((list) => [...list, { ...emptyAccount(), accountTitle: list[list.length - 1]?.accountTitle || '' }])}>
                Add another account
              </Button>
            )}
            <Divider sx={{ my: 2 }} />
            <Typography variant="caption" color="text.secondary">
              Each account is listed on its own on deposits, e.g. "{bankName || 'Allied Bank'} · {accounts[0]?.branch || 'Centaurus'} · {ACCOUNT_TYPE_LABEL[accounts[0]?.accountType] || 'Current'} · …{(accounts[0]?.accountNumber || '0246').replace(/[\s-]/g, '').slice(-4)}".
            </Typography>
          </>
        ) : (
          <Box>
            <TextField
              autoFocus fullWidth size="small"
              label={kind === 'cash' ? 'Name *' : 'Name *'}
              placeholder={kind === 'cash' ? 'e.g. Cash – Office counter' : 'e.g. CAM charges adjustment'}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={editing && bank.used > 0}
            />
            <Typography variant="caption" color="text.secondary" display="block" mt={1}>
              {kind === 'cash' ? 'Cash received in hand. No bank or account number.' : 'No money moves: the bill is reduced (waiver / correction).'}
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
          {editing ? 'Save' : kind === 'bank' && accounts.length > 1 ? `Add ${accounts.length} accounts` : 'Add'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default TajBankDetailsDialog;
