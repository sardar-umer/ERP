import React, { useEffect, useState } from 'react';
import { Alert, Chip, MenuItem, TextField, Tooltip } from '@mui/material';
import api from '../../services/api';
import { fetchPayFromAccounts } from '../../utils/payFromAccounts';

/** Land accounts of Taj Residencia and the default for purchases / transfers. Empty until `active`. */
export const useLandAccounts = (active = true) => {
  const [data, setData] = useState({ accounts: [], defaults: {}, companies: [], companyId: '' });
  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    api.get('/finance/land-payments/accounts')
      .then((res) => { if (!cancelled) setData(res.data.data); })
      .catch(() => { if (!cancelled) setData({ accounts: [], defaults: {}, companies: [], companyId: '' }); });
    return () => { cancelled = true; };
  }, [active]);
  return data;
};

/**
 * Company that pays (Taj Residencia unless another is chosen) and its bank / cash accounts. The choice is made here,
 * not taken from the company selected in Finance, so a land voucher never lands in a company nobody picked.
 */
export const usePayingCompany = (land) => {
  const [chosen, setCompanyId] = useState('');
  const [bankAccounts, setBankAccounts] = useState([]);
  const companyId = chosen || land.companyId || '';
  useEffect(() => {
    setBankAccounts([]);
    if (!companyId) return undefined;
    let cancelled = false;
    fetchPayFromAccounts(api, { companyId })
      .then((list) => { if (!cancelled) setBankAccounts(list); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [companyId]);
  return { companyId, setCompanyId, bankAccounts };
};

export function PayingCompanyField({ land, value, onChange, ...props }) {
  return (
    <TextField
      fullWidth
      select
      label="Paid By Company"
      value={land.companies.length ? value : ''}
      onChange={(e) => onChange(e.target.value)}
      InputLabelProps={{ shrink: true }}
      helperText={value && land.companyId && value !== land.companyId
        ? `Paid on behalf of ${land.companyName}: both companies get a voucher.` : undefined}
      {...props}
    >
      {land.companies.map((c) => <MenuItem key={c._id} value={c._id}>{c.name}</MenuItem>)}
    </TextField>
  );
}

/** Which Taj Residencia land account the payment is booked to */
export function LandAccountField({ land, type, value, onChange, ...props }) {
  const fallback = land.defaults?.[type] || '';
  return (
    <TextField
      fullWidth
      select
      label="Land Account (Taj Residencia)"
      value={value || fallback}
      onChange={(e) => onChange(e.target.value)}
      InputLabelProps={{ shrink: true }}
      {...props}
    >
      {land.accounts.length === 0 && <MenuItem value="" disabled>No land accounts found</MenuItem>}
      {land.accounts.map((a) => (
        <MenuItem key={a._id} value={a._id}>{a.accountNumber} — {a.name}</MenuItem>
      ))}
    </TextField>
  );
}

/** What saving will do in Finance */
export function FinanceNote({ willSend, sx }) {
  return (
    <Alert severity={willSend ? 'info' : 'warning'} sx={sx}>
      {willSend
        ? 'A voucher will go to Sr Manager Accounts and then GM Finance. It posts to the ledger after both sign.'
        : 'No Pay From Account is chosen, so this payment is only recorded here and Finance gets no voucher.'}
    </Alert>
  );
}

/** Finance state of a row: waiting, posted or returned (latest payment of that row) */
export function FinanceChip({ payments = [], kind, rowId, sx }) {
  const payment = payments.find((p) => (p.rows || []).some((r) => r.kind === kind && String(r.rowId || '') === String(rowId || '')));
  if (!payment) return null;
  const vouchers = (payment.vouchers || []).join(', ');
  const view = {
    pending_authority: { label: `Waiting for ${payment.waitingFor || 'Finance'}`, color: 'warning', title: vouchers },
    fully_approved: { label: 'Posted in Finance', color: 'success', title: vouchers },
    rejected: { label: 'Returned by Finance', color: 'error', title: payment.rejectionObservation }
  }[payment.status];
  if (!view) return null;
  return (
    <Tooltip title={view.title || ''}>
      <Chip size="small" variant="outlined" label={view.label} color={view.color} sx={sx} />
    </Tooltip>
  );
}
