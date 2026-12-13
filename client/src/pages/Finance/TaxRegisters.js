import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Paper, Tabs, Tab, Button, Chip, CircularProgress, Alert, Stack, TextField, Table, TableHead,
  TableBody, TableRow, TableCell, TableContainer, MenuItem, Dialog, DialogTitle, DialogContent, DialogActions, Grid,
  Accordion, AccordionSummary, AccordionDetails, ToggleButtonGroup, ToggleButton
} from '@mui/material';
import { Refresh as RefreshIcon, Add as AddIcon, ExpandMore as ExpandMoreIcon } from '@mui/icons-material';
import api from '../../services/api';
import { useFinanceCompany } from '../../context/FinanceCompanyContext';
import { currentFyStartYmd } from '../../utils/fiscalYear';

const pk = (n) => Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const errMsg = (e, fallback) => e?.response?.data?.message || e?.message || fallback;
const ymd = (d) => {
  const x = d ? new Date(d) : new Date();
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const dShort = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const monthName = (ym) => {
  const [y, m] = String(ym).split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
};
const prevMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return ymd(d).slice(0, 7); };

/* ─── Withholding tax ───────────────────────────────────────────────────────── */
function Wht({ companyKey, onDeposit, reloadKey }) {
  const [from, setFrom] = useState(currentFyStartYmd());
  const [to, setTo] = useState(ymd());
  const [view, setView] = useState('months');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/tax-registers/wht', { params: { from, to, _t: Date.now() } });
      setData(res.data?.data || null);
    } catch (e) {
      setData(null);
      setError(errMsg(e, 'Could not load the withholding tax register'));
    } finally {
      setLoading(false);
    }
  }, [from, to]);
  useEffect(() => { load(); }, [load, companyKey, reloadKey]);

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <TextField type="date" size="small" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField type="date" size="small" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
        <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
          <ToggleButton value="months">By month</ToggleButton>
          <ToggleButton value="rows">Entries</ToggleButton>
          <ToggleButton value="parties">By party</ToggleButton>
        </ToggleButtonGroup>
        <Box sx={{ flex: 1 }} />
        <Button size="small" startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {data && !data.accounts.length && <Alert severity="info">No withholding tax accounts (named WHT / withholding) on this company.</Alert>}

      {view === 'months' && (data?.accounts || []).map((a) => (
        <Accordion key={a._id} defaultExpanded disableGutters sx={{ mb: 1 }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Stack direction="row" spacing={2} alignItems="center" sx={{ width: '100%', pr: 1 }} flexWrap="wrap" useFlexGap>
              <Typography fontWeight={700} sx={{ flex: 1 }}>{a.accountNumber} {a.name}</Typography>
              <Typography variant="body2">Opening {pk(a.opening)}</Typography>
              <Typography variant="body2">Deducted {pk(a.credits)}</Typography>
              <Typography variant="body2">Paid {pk(a.debits)}</Typography>
              <Typography variant="body2" fontWeight={700} color={a.closing > 1 ? 'warning.main' : undefined}>Payable {pk(a.closing)}</Typography>
            </Stack>
          </AccordionSummary>
          <AccordionDetails>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Month</TableCell><TableCell align="right">Deducted</TableCell><TableCell align="right">Paid in ledger</TableCell>
                  <TableCell align="right">Deposits recorded (posted)</TableCell><TableCell align="right">Not yet deposited</TableCell><TableCell>CPR</TableCell><TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {!a.months.length && <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary">No entries in these dates.</Typography></TableCell></TableRow>}
                {a.months.map((m) => (
                  <TableRow key={m.period} hover>
                    <TableCell>{monthName(m.period)}</TableCell>
                    <TableCell align="right">{pk(m.credits)}</TableCell>
                    <TableCell align="right">{pk(m.debits)}</TableCell>
                    <TableCell align="right">{pk(m.deposited)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, color: m.outstanding > 1 ? 'error.main' : 'success.main' }}>{pk(m.outstanding)}</TableCell>
                    <TableCell>
                      {m.deposits.map((d) => (
                        <Chip key={d._id} size="small" sx={{ mr: 0.5, mb: 0.5 }} color={d.cprNo ? 'success' : 'warning'}
                          label={`${d.cprNo ? `CPR ${d.cprNo}` : 'CPR missing'} · ${pk(d.amount)}${d.voucher ? ` · ${d.voucher.entryNumber} ${d.voucher.status}` : ''}`} />
                      ))}
                    </TableCell>
                    <TableCell align="right">
                      {m.outstanding > 1 && <Button size="small" onClick={() => onDeposit({ taxAccountId: a._id, period: m.period, amount: m.outstanding })}>Record deposit</Button>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </AccordionDetails>
        </Accordion>
      ))}

      {view === 'rows' && data && (
        <Paper variant="outlined">
          <TableContainer sx={{ maxHeight: 600 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell>Date</TableCell><TableCell>Voucher</TableCell><TableCell>Account</TableCell><TableCell>Party</TableCell>
                  <TableCell>Narration</TableCell><TableCell align="right">Gross paid</TableCell><TableCell align="right">Deducted</TableCell><TableCell align="right">Paid</TableCell><TableCell>CPR</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.rows.map((r) => {
                  const acc = data.accounts.find((a) => String(a._id) === String(r.account));
                  return (
                    <TableRow key={r._id} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{dShort(r.date)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.entryNumber}</TableCell>
                      <TableCell>{acc ? acc.accountNumber : ''}</TableCell>
                      <TableCell>{r.party}</TableCell>
                      <TableCell>{r.description}</TableCell>
                      <TableCell align="right">{r.grossPaid ? pk(r.grossPaid) : ''}</TableCell>
                      <TableCell align="right">{r.credit ? pk(r.credit) : ''}</TableCell>
                      <TableCell align="right">{r.debit ? pk(r.debit) : ''}</TableCell>
                      <TableCell>{r.deposit ? (r.deposit.cprNo || 'missing') : ''}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}

      {view === 'parties' && data && (
        <Paper variant="outlined">
          <Typography variant="caption" color="text.secondary" component="div" sx={{ p: 1.5 }}>
            Tax deducted per vendor, for withholding certificates. Deductions not made through bill payments (e.g. salaries or manual vouchers) are grouped together.
          </Typography>
          <Table size="small">
            <TableHead><TableRow><TableCell>Party</TableCell><TableCell align="right">Entries</TableCell><TableCell align="right">Gross paid</TableCell><TableCell align="right">Tax deducted</TableCell></TableRow></TableHead>
            <TableBody>
              {data.parties.map((p) => (
                <TableRow key={p.party} hover>
                  <TableCell>{p.party}</TableCell><TableCell align="right">{p.count}</TableCell>
                  <TableCell align="right">{p.grossPaid ? pk(p.grossPaid) : ''}</TableCell><TableCell align="right" sx={{ fontWeight: 600 }}>{pk(p.deducted)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}
    </Box>
  );
}

/* ─── Sales tax ─────────────────────────────────────────────────────────────── */
function SalesTax({ companyKey }) {
  const [from, setFrom] = useState(currentFyStartYmd());
  const [to, setTo] = useState(ymd());
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      const res = await api.get('/finance/tax-registers/sales-tax', { params: { from, to, _t: Date.now() } });
      setData(res.data?.data || null);
    } catch (e) {
      setData(null);
      setError(errMsg(e, 'Could not load sales tax'));
    }
  }, [from, to]);
  useEffect(() => { load(); }, [load, companyKey]);
  const tot = (k) => (data?.months || []).reduce((t, m) => t + m[k], 0);
  return (
    <Box>
      <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
        <TextField type="date" size="small" label="From" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
        <TextField type="date" size="small" label="To" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
      </Stack>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {data && !data.accounts.length && <Alert severity="info">No sales tax accounts (named sales tax / GST / SRB / PRA / input tax) on this company.</Alert>}
      {data?.accounts.length > 0 && (
        <>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
            Accounts: {data.accounts.map((a) => `${a.accountNumber} ${a.name} (${a.kind === 'sales_tax_input' ? 'input' : 'output'})`).join(' · ')}
          </Typography>
          <Paper variant="outlined">
            <Table size="small">
              <TableHead><TableRow><TableCell>Month</TableCell><TableCell align="right">Output tax</TableCell><TableCell align="right">Input tax</TableCell><TableCell align="right">Net payable (refundable)</TableCell></TableRow></TableHead>
              <TableBody>
                {data.months.map((m) => (
                  <TableRow key={m.period} hover>
                    <TableCell>{monthName(m.period)}</TableCell><TableCell align="right">{pk(m.output)}</TableCell><TableCell align="right">{pk(m.input)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, color: m.net < 0 ? 'success.main' : undefined }}>{m.net < 0 ? `(${pk(-m.net)})` : pk(m.net)}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>Total</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>{pk(tot('output'))}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{pk(tot('input'))}</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>{pk(tot('net'))}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Paper>
        </>
      )}
    </Box>
  );
}

/* ─── Deposits (PSID / CPR) ─────────────────────────────────────────────────── */
function Deposits({ companyKey, reloadKey, onDeposit, flash }) {
  const [list, setList] = useState([]);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await api.get('/finance/tax-registers/deposits', { params: { _t: Date.now() } });
      setList(res.data?.data || []);
    } catch (e) {
      setError(errMsg(e, 'Could not load deposits'));
    }
  }, []);
  useEffect(() => { load(); }, [load, companyKey, reloadKey]);

  const save = async () => {
    setBusy(true);
    try {
      const res = edit.cancel
        ? await api.post(`/finance/tax-registers/deposits/${edit._id}/cancel`, { reason: edit.reason })
        : await api.put(`/finance/tax-registers/deposits/${edit._id}`, { cprNo: edit.cprNo, psid: edit.psid, notes: edit.notes });
      flash(res.data?.message);
      setEdit(null);
      load();
    } catch (e) {
      setError(errMsg(e, 'Could not save'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box>
      <Stack direction="row" sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          Each deposit of tax into the treasury, with its PSID and CPR. Tovus can make the draft payment voucher, or link one already made.
        </Typography>
        <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => onDeposit({ period: prevMonth() })}>Record deposit</Button>
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}
      <Paper variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Month</TableCell><TableCell>Tax account</TableCell><TableCell>Deposited on</TableCell><TableCell align="right">Amount</TableCell>
              <TableCell>PSID</TableCell><TableCell>CPR</TableCell><TableCell>Voucher</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {!list.length && <TableRow><TableCell colSpan={8}><Typography variant="body2" color="text.secondary">No deposits recorded.</Typography></TableCell></TableRow>}
            {list.map((d) => (
              <TableRow key={d._id} hover>
                <TableCell>{monthName(d.period)}</TableCell>
                <TableCell>{d.taxAccount?.accountNumber} {d.taxAccount?.name}</TableCell>
                <TableCell>{dShort(d.depositDate)}</TableCell>
                <TableCell align="right">{pk(d.amount)}</TableCell>
                <TableCell>{d.psid || '—'}</TableCell>
                <TableCell>{d.cprNo || <Chip size="small" color="warning" label="Missing" />}</TableCell>
                <TableCell>{d.voucher ? `${d.voucher.entryNumber} (${d.voucher.status})` : '—'}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  <Button size="small" onClick={() => setEdit({ ...d })}>{d.cprNo ? 'Edit' : 'Add CPR'}</Button>
                  <Button size="small" color="inherit" onClick={() => setEdit({ ...d, cancel: true, reason: '' })}>Cancel</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
      <Dialog open={!!edit} onClose={() => !busy && setEdit(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{edit?.cancel ? 'Cancel deposit record' : 'Deposit — PSID / CPR'}</DialogTitle>
        <DialogContent>
          {edit && (edit.cancel ? (
            <TextField fullWidth sx={{ mt: 1 }} size="small" label="Why" value={edit.reason} onChange={(e) => setEdit((p) => ({ ...p, reason: e.target.value }))}
              helperText={edit.source === 'made' ? 'Its draft voucher is cancelled too (a posted one must be reversed first)' : ''} />
          ) : (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField size="small" label="PSID" value={edit.psid || ''} onChange={(e) => setEdit((p) => ({ ...p, psid: e.target.value }))} />
              <TextField size="small" label="CPR number" value={edit.cprNo || ''} onChange={(e) => setEdit((p) => ({ ...p, cprNo: e.target.value }))} />
              <TextField size="small" label="Notes" value={edit.notes || ''} onChange={(e) => setEdit((p) => ({ ...p, notes: e.target.value }))} />
            </Stack>
          ))}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEdit(null)} disabled={busy}>Back</Button>
          <Button variant="contained" color={edit?.cancel ? 'warning' : 'primary'} onClick={save} disabled={busy || (edit?.cancel && (edit.reason || '').trim().length < 5)}>
            {edit?.cancel ? 'Cancel record' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default function TaxRegisters() {
  const [tab, setTab] = useState(0);
  const [message, setMessage] = useState('');
  const [depDlg, setDepDlg] = useState(null);
  const [taxAccounts, setTaxAccounts] = useState([]);
  const [banks, setBanks] = useState([]);
  const [busy, setBusy] = useState(false);
  const [dlgError, setDlgError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const { selectedCompanyId } = useFinanceCompany();
  const isAll = !selectedCompanyId || selectedCompanyId === 'all';

  useEffect(() => {
    if (isAll) return;
    api.get('/finance/tax-registers/accounts').then((r) => setTaxAccounts(r.data?.data || [])).catch(() => setTaxAccounts([]));
    api.get('/finance/cheques/register').then((r) => setBanks(r.data?.data?.accounts || [])).catch(() => setBanks([]));
  }, [selectedCompanyId, isAll]);

  const openDeposit = (preset) => {
    setDlgError('');
    setDepDlg({ mode: 'make', taxAccountId: '', period: prevMonth(), amount: '', depositDate: ymd(), psid: '', cprNo: '', bankAccountId: '', voucherNumber: '', notes: '', ...preset });
  };

  const saveDeposit = async () => {
    setBusy(true);
    setDlgError('');
    try {
      const body = { ...depDlg };
      if (body.mode === 'make') delete body.voucherNumber; else delete body.bankAccountId;
      const res = await api.post('/finance/tax-registers/deposits', body);
      setMessage(res.data?.message);
      setDepDlg(null);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setDlgError(errMsg(e, 'Could not record the deposit'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Typography variant="h5" fontWeight={700}>Tax Registers</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Withholding tax deducted and deposited, sales tax by month, and treasury deposits with PSID / CPR — from the ledger.
      </Typography>
      {message && <Alert severity="success" onClose={() => setMessage('')} sx={{ mb: 2 }}>{message}</Alert>}
      {isAll ? <Alert severity="info">Select one finance company.</Alert> : (
        <>
          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)}>
              <Tab label="Withholding tax" />
              <Tab label="Sales tax" />
              <Tab label="Deposits (CPR)" />
            </Tabs>
          </Paper>
          {tab === 0 && <Wht companyKey={selectedCompanyId} onDeposit={openDeposit} reloadKey={reloadKey} />}
          {tab === 1 && <SalesTax companyKey={selectedCompanyId} />}
          {tab === 2 && <Deposits companyKey={selectedCompanyId} onDeposit={openDeposit} reloadKey={reloadKey} flash={setMessage} />}
        </>
      )}

      <Dialog open={!!depDlg} onClose={() => !busy && setDepDlg(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Record tax deposit</DialogTitle>
        <DialogContent>
          {dlgError && <Alert severity="error" sx={{ mb: 2 }}>{dlgError}</Alert>}
          {depDlg && (
            <Grid container spacing={2} sx={{ mt: 0 }}>
              <Grid item xs={12}>
                <ToggleButtonGroup size="small" exclusive value={depDlg.mode} onChange={(_, v) => v && setDepDlg((p) => ({ ...p, mode: v }))}>
                  <ToggleButton value="make">Make the payment voucher</ToggleButton>
                  <ToggleButton value="link">Link a voucher already made</ToggleButton>
                </ToggleButtonGroup>
              </Grid>
              <Grid item xs={12} sm={8}>
                <TextField select fullWidth size="small" label="Tax account" value={depDlg.taxAccountId} onChange={(e) => setDepDlg((p) => ({ ...p, taxAccountId: e.target.value }))}>
                  {taxAccounts.map((a) => <MenuItem key={a._id} value={a._id}>{a.accountNumber} {a.name}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField fullWidth type="month" size="small" label="For the month" value={depDlg.period} onChange={(e) => setDepDlg((p) => ({ ...p, period: e.target.value }))} InputLabelProps={{ shrink: true }} />
              </Grid>
              {depDlg.mode === 'make' ? (
                <Grid item xs={12} sm={6}>
                  <TextField select fullWidth size="small" label="Paid from bank" value={depDlg.bankAccountId} onChange={(e) => setDepDlg((p) => ({ ...p, bankAccountId: e.target.value }))}>
                    {banks.map((a) => <MenuItem key={a._id} value={a._id}>{a.accountNumber} {a.name}</MenuItem>)}
                  </TextField>
                </Grid>
              ) : (
                <Grid item xs={12} sm={6}>
                  <TextField fullWidth size="small" label="Voucher number (e.g. BPV-000123)" value={depDlg.voucherNumber} onChange={(e) => setDepDlg((p) => ({ ...p, voucherNumber: e.target.value }))} />
                </Grid>
              )}
              <Grid item xs={6} sm={3}>
                <TextField fullWidth type="number" size="small" label={depDlg.mode === 'link' ? 'Amount (optional)' : 'Amount'} value={depDlg.amount} onChange={(e) => setDepDlg((p) => ({ ...p, amount: e.target.value }))} />
              </Grid>
              <Grid item xs={6} sm={3}>
                <TextField fullWidth type="date" size="small" label="Deposit date" value={depDlg.depositDate} onChange={(e) => setDepDlg((p) => ({ ...p, depositDate: e.target.value }))} InputLabelProps={{ shrink: true }} />
              </Grid>
              <Grid item xs={6}><TextField fullWidth size="small" label="PSID" value={depDlg.psid} onChange={(e) => setDepDlg((p) => ({ ...p, psid: e.target.value }))} /></Grid>
              <Grid item xs={6}><TextField fullWidth size="small" label="CPR number (can be added later)" value={depDlg.cprNo} onChange={(e) => setDepDlg((p) => ({ ...p, cprNo: e.target.value }))} /></Grid>
              <Grid item xs={12}><TextField fullWidth size="small" label="Notes" value={depDlg.notes} onChange={(e) => setDepDlg((p) => ({ ...p, notes: e.target.value }))} /></Grid>
            </Grid>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDepDlg(null)} disabled={busy}>Back</Button>
          <Button variant="contained" onClick={saveDeposit}
            disabled={busy || !depDlg?.taxAccountId || (depDlg?.mode === 'make' ? (!depDlg?.bankAccountId || !depDlg?.amount) : !depDlg?.voucherNumber)}>
            {depDlg?.mode === 'make' ? 'Make draft voucher' : 'Link voucher'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
