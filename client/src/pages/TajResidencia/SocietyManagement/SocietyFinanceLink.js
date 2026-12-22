import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Autocomplete, Box, Button, CircularProgress, Grid, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import api from '../../../services/api';
import { ReasonWindow } from './SocietyWorkParts';
import { WORK_URL, messageOf } from './societyWork';

const URL = `${WORK_URL}/finance`;
const PURPOSES = [
  ['advancesAccount', 'Advances from customers', 'Liability', 'All money received on plots'], ['refundsAccount', 'Refunds payable', 'Liability', 'Owed after a buyback or cancellation, until the cheque is paid'],
  ['premiumAccount', 'Buyback premium', 'Expense', 'Paid above what the customer had paid'], ['rebatesAccount', 'Rebates and commission', 'Expense', 'Credit notes and rebates given on an order'],
  ['feesAccount', 'Penalties and merger fees', 'Revenue', 'Kept from a cancellation or merger; buyback discount'],
  ['transferFeesAccount', 'Transfer and file opening fees', 'Revenue', 'Optional: without it they stay in advances'], ['surchargeAccount', 'Surcharge', 'Revenue', 'Optional: without it this stays in advances']
];
const digits = (v) => String(v || '').replace(/\D/g, '');

/** Which Finance accounts the society's money is booked to. Only the choice: the link itself is switched on on the server */
export default function SocietyFinanceLink({ onDone }) {
  const [data, setData] = useState(null);
  const [startDate, setStartDate] = useState('');
  const [chosen, setChosen] = useState({});
  const [banks, setBanks] = useState({});
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const d = (await api.get(`${URL}/setup`)).data.data;
      setData(d);
      setStartDate(d.setup?.startDate?.slice(0, 10) || '');
      setChosen(Object.fromEntries(PURPOSES.map(([k]) => [k, d.setup?.[k] || ''])));
      setBanks(Object.fromEntries((d.setup?.banks || []).map((b) => [b.bankId, b])));
    } catch (err) {
      setError(messageOf(err, 'Could not load the accounts'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const put = () => api.put(`${URL}/setup`, { startDate, ...chosen, banks: Object.entries(banks).map(([bankId, b]) => ({ ...b, bankId: Number(bankId) })) });
  const save = async () => {
    setSaving(true);
    setError('');
    try { await put(); onDone('Accounts saved'); await load(); } catch (err) { setError(messageOf(err, 'Could not save the accounts')); } finally { setSaving(false); }
  };
  const openMissing = async () => {
    await put(); // what is chosen on the screen is not lost
    const { opened } = (await api.post(`${URL}/accounts`)).data.data;
    setAsking(false);
    onDone(opened.length ? `Opened in Taj Residencia: ${opened.join(', ')}` : 'The accounts were there already and are chosen now');
    await load();
  };

  if (!data) return error ? <Alert severity="error">{error}</Alert> : <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  const { accounts } = data;
  const byId = new Map(accounts.map((a) => [a._id, a]));
  const companyName = new Map(data.companies.map((c) => [c._id, c.name]));
  const pick = (value, onChange, label, only, help) => (
    <Autocomplete size="small" sx={{ minWidth: { xs: 200, lg: 230 }, width: '100%' }} options={accounts.filter(only)} value={byId.get(value) || null} onChange={(_, a) => onChange(a?._id || '')}
      getOptionLabel={(a) => `${a.accountNumber} ${a.name}`} groupBy={(a) => companyName.get(a.companyId) || ''} isOptionEqualToValue={(a, b) => a._id === b._id}
      renderInput={(params) => <TextField {...params} label={label} helperText={help} />} />
  );
  const setBank = (id, key) => (v) => setBanks((b) => ({ ...b, [id]: { ...b[id], [key]: v } }));
  /** The Finance account whose name has the bank's account number */
  const matchOf = (b) => { const no = digits(b.accountNumber); return no.length >= 8 ? accounts.find((a) => a.type === 'Asset' && digits(a.name).length >= 6 && no.endsWith(digits(a.name).slice(-12))) : null; };
  const matches = data.banks.filter((b) => !banks[b.tajId]?.account).map((b) => [b, matchOf(b)]).filter(([, a]) => a);
  const fill = () => setBanks((now) => {
    const next = { ...now };
    matches.forEach(([b, a]) => {
      const other = a.companyId !== data.residencia;
      const named = (company, name) => accounts.find((x) => x.companyId === company && x.name === name)?._id || '';
      next[b.tajId] = { account: a._id, ...(other ? { theirAccount: named(a.companyId, companyName.get(data.residencia)), ourAccount: named(data.residencia, companyName.get(a.companyId)) } : {}) };
    });
    return next;
  });

  return (
    <Stack spacing={2}>
      {error ? <Alert severity="error">{error}</Alert> : null}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6} lg={4}><TextField fullWidth size="small" type="date" label="Start date" value={startDate} onChange={(e) => setStartDate(e.target.value)} InputLabelProps={{ shrink: true }} helperText="The day of the switch-over. Money credited before it was booked by hand; from this day on, no hand entries." /></Grid>
          {PURPOSES.map(([key, label, type, help]) => <Grid item xs={12} sm={6} lg={4} key={key}>{pick(chosen[key], (v) => setChosen((o) => ({ ...o, [key]: v })), label, (a) => a.companyId === data.residencia && a.type === type, help)}</Grid>)}
        </Grid>
        {PURPOSES.some(([k]) => !chosen[k]) ? <Button size="small" sx={{ mt: 2 }} onClick={() => setAsking(true)} disabled={saving}>Open the missing accounts</Button> : null}
      </Paper>
      {matches.length ? <Alert severity="info" action={<Button size="small" color="inherit" onClick={fill}>Fill in</Button>}>{matches.length} {matches.length === 1 ? 'bank has' : 'banks have'} a Finance account with the same account number.</Alert> : null}
      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead><TableRow>{['Bank', 'Finance account', "If another company's bank"].map((h) => <TableCell key={h} sx={{ fontWeight: 700 }}>{h}</TableCell>)}</TableRow></TableHead>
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
      <Box><Button variant="contained" onClick={save} disabled={saving} startIcon={saving ? <CircularProgress size={16} /> : null}>Save accounts</Button></Box>
      {asking ? (
        <ReasonWindow noReason title="Open the missing accounts?" button="Open accounts" onSave={openMissing} onClose={() => setAsking(false)}
          text={`These are added to the chart of accounts of Taj Residencia and chosen here: ${PURPOSES.filter(([k]) => !chosen[k]).map(([, l]) => l).join(', ')}.`} />
      ) : null}
    </Stack>
  );
}
