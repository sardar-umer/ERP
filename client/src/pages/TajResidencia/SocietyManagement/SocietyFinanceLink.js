import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Typography
} from '@mui/material';
import api from '../../../services/api';

const URL = '/taj-residencia/society-management/receipts/finance';
const messageOf = (err, fallback) => err.response?.data?.message || fallback;

/** Which Finance accounts verified deposits are booked to. Only the choice: the link itself is switched on on the server */
export default function SocietyFinanceLink({ onSaved, onClose }) {
  const [data, setData] = useState(null);
  const [startDate, setStartDate] = useState('');
  const [advances, setAdvances] = useState('');
  const [others, setOthers] = useState({});
  const [banks, setBanks] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const d = (await api.get(URL)).data.data;
      setData(d);
      setStartDate(d.setup?.startDate?.slice(0, 10) || '');
      setAdvances(d.setup?.advancesAccount || '');
      setOthers({ refundsAccount: d.setup?.refundsAccount || '', premiumAccount: d.setup?.premiumAccount || '', feesAccount: d.setup?.feesAccount || '' });
      setBanks(Object.fromEntries((d.setup?.banks || []).map((b) => [b.bankId, b])));
    } catch (err) {
      setError(messageOf(err, 'Could not load the accounts'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const send = async (work) => {
    setSaving(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(messageOf(err, 'Could not save this'));
    } finally {
      setSaving(false);
    }
  };
  const save = () => send(async () => {
    await api.put(URL, { startDate, advancesAccount: advances, ...others, banks: Object.entries(banks).map(([bankId, b]) => ({ ...b, bankId: Number(bankId) })) });
    onSaved();
  });
  const bookNow = () => send(async () => {
    const { tried, booked } = (await api.post(`${URL}/book`)).data.data;
    setMessage(`${booked} of ${tried} booked.`);
    await load();
  });

  const accounts = data?.accounts || [];
  const byId = new Map(accounts.map((a) => [a._id, a]));
  const companyName = new Map((data?.companies || []).map((c) => [c._id, c.name]));
  const pick = (value, onChange, label, only) => (
    <Autocomplete size="small" sx={{ minWidth: 250 }} options={accounts.filter(only)} value={byId.get(value) || null} onChange={(_, a) => onChange(a?._id || '')}
      getOptionLabel={(a) => `${a.accountNumber} ${a.name}`} groupBy={(a) => companyName.get(a.companyId) || ''} isOptionEqualToValue={(a, b) => a._id === b._id}
      renderInput={(params) => <TextField {...params} label={label} />} />
  );
  const setBank = (id, key) => (v) => setBanks((b) => ({ ...b, [id]: { ...b[id], [key]: v } }));

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Link with main Finance</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {message ? <Alert severity="success" sx={{ mb: 2 }}>{message}</Alert> : null}
        {!data && !error ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : null}
        {data ? (
          <>
            <Alert severity={data.isOn ? 'success' : 'info'} sx={{ mb: 2 }}>
              {data.isOn ? 'The link is on: a verified deposit makes its voucher at once.'
                : 'The link is switched off: no vouchers are made. Finance can choose the accounts now; each deposit then shows the voucher it would get.'}
            </Alert>
            <Stack direction="row" flexWrap="wrap" useFlexGap spacing={2} sx={{ mb: 2, pt: 0.5 }}>
              <TextField size="small" type="date" label="Start date" value={startDate} onChange={(e) => setStartDate(e.target.value)} InputLabelProps={{ shrink: true }} helperText="Money credited before it was booked by hand" />
              {pick(advances, setAdvances, 'Advances from customers', (a) => a.companyId === data.residencia && a.type === 'Liability')}
              {[['refundsAccount', 'Refunds payable (buyback, cancellation)', 'Liability'], ['premiumAccount', 'Buyback premium', 'Expense'], ['feesAccount', 'Penalties and merger fees', 'Revenue']].map(([key, label, type]) => (
                <React.Fragment key={key}>{pick(others[key], (v) => setOthers((o) => ({ ...o, [key]: v })), label, (a) => a.companyId === data.residencia && a.type === type)}</React.Fragment>
              ))}
            </Stack>
            <TableContainer>
              <Table size="small">
                <TableHead><TableRow><TableCell>Bank</TableCell><TableCell>Finance account</TableCell><TableCell>If another company&apos;s bank</TableCell></TableRow></TableHead>
                <TableBody>
                  {data.banks.map((b) => {
                    const row = banks[b.tajId] || {};
                    const theirs = byId.get(row.account)?.companyId;
                    return (
                      <TableRow key={b.tajId}>
                        <TableCell><Typography variant="body2" fontWeight={600}>{b.name}</Typography><Typography variant="caption" color="text.secondary">{b.accountNumber}</Typography></TableCell>
                        <TableCell>{pick(row.account, setBank(b.tajId, 'account'), 'Bank account', (a) => a.type === 'Asset')}</TableCell>
                        <TableCell>
                          {theirs && theirs !== data.residencia ? (
                            <Stack spacing={1}>
                              {pick(row.theirAccount, setBank(b.tajId, 'theirAccount'), `Taj Residencia, in ${companyName.get(theirs)}`, (a) => a.companyId === theirs)}
                              {pick(row.ourAccount, setBank(b.tajId, 'ourAccount'), `${companyName.get(theirs)}, in Taj Residencia`, (a) => a.companyId === data.residencia)}
                            </Stack>
                          ) : '—'}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </>
        ) : null}
      </DialogContent>
      <DialogActions>
        {data?.isOn && data.waiting ? <Button onClick={bookNow} disabled={saving} sx={{ mr: 'auto' }}>Book the {data.waiting} waiting now</Button> : null}
        <Button onClick={onClose} disabled={saving}>Close</Button>
        <Button variant="contained" onClick={save} disabled={saving || !data}>{saving ? <CircularProgress size={20} /> : 'Save accounts'}</Button>
      </DialogActions>
    </Dialog>
  );
}
