import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, Grid,
  InputLabel, MenuItem, Paper, Select, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import CostCenterPicker from '../CostCenter/CostCenterPicker';
import api from '../../services/api';
import {
  fetchFinanceAuthorityCandidates,
  userOptionLabel,
  userOptionSecondary
} from '../../services/financeApprovalAuthorityService';
import { fetchPayFromAccounts, formatPayFromAccountLabel } from '../../utils/payFromAccounts';

const SR_MANAGER_ACCOUNTS_NAME = 'Muhammad Iftikhar Rashid';
const fmt = (n) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`;
const today = () => new Date().toISOString().split('T')[0];
const sameId = (a, b) => String(a || '') === String(b || '');

/** The open (draft / pending) payment of a row that belongs to this batch */
const batchPaymentOf = (row, batchId) => (row.eobiPayments || [])
  .find((p) => batchId && sameId(p.batchId, batchId) && p.workflowStatus !== 'fully_approved') || null;

/**
 * Pay together: several companies' EOBI of one month paid by one company with one cheque.
 * The paying company gets one BPV / CPV (DR Payable to Related Parties → each company, or its own EOBI Payable;
 * CR Bank for the cheque total); every other company gets a JV (DR EOBI Payable, CR Payable to Related Parties).
 * One approval (Sr Manager Accounts → GM Finance) signs all of them; one challan / PSID marks them all paid.
 *
 * rows: the month × company rows in the batch. batchId: an existing batch (null for a new one).
 */
export default function EobiBatchDialog({ open, rows = [], batchId = null, financeCompanies = [], iAmSrManager = false, onClose, onDone }) {
  const [payingCompanyId, setPayingCompanyId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('check');
  const [paymentDate, setPaymentDate] = useState(today());
  const [bankAccountId, setBankAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [narration, setNarration] = useState('');
  const [costCenterIds, setCostCenterIds] = useState({}); // companyId → cost center id
  const [costCenterOptions, setCostCenterOptions] = useState({}); // companyId → options
  const [bankAccounts, setBankAccounts] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [gmFinance, setGmFinance] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const payments = useMemo(() => rows.map((r) => batchPaymentOf(r, batchId)).filter(Boolean), [rows, batchId]);
  const isPending = payments.some((p) => p.workflowStatus === 'pending_authority');
  const lead = payments[0] || null;
  const month = rows[0]?.month;
  const year = rows[0]?.year;

  // Load the batch's saved choices (or defaults for a new batch)
  useEffect(() => {
    if (!open) return;
    setError('');
    setGmFinance(null);
    const meta = lead?.paymentMeta || {};
    const payer = payments.find((p) => p.payingCompanyId)?.payingCompanyId
      || rows.find((r) => batchPaymentOf(r, batchId) && !batchPaymentOf(r, batchId).payingCompanyId)?.companyId
      || '';
    setPayingCompanyId(payer ? String(payer) : '');
    setPaymentMethod(meta.paymentMethod || 'check');
    setPaymentDate(meta.paymentDate ? new Date(meta.paymentDate).toISOString().split('T')[0] : today());
    setBankAccountId(meta.bankAccountId ? String(meta.bankAccountId) : '');
    const autoRef = meta.referenceIsAuto != null ? Boolean(meta.referenceIsAuto) : /^EOBI-/i.test(String(meta.reference || ''));
    setReference(lead && !autoRef ? (meta.reference || '') : '');
    setNarration(meta.narration || '');
    const ccs = {};
    rows.forEach((r) => {
      const p = batchPaymentOf(r, batchId);
      if (p?.costCenter) ccs[r.companyId] = String(p.costCenter);
    });
    setCostCenterIds(ccs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, batchId]);

  // Cost centers of every company in the batch, and GM Finance candidates
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    rows.forEach((r) => {
      api.get('/finance/cost-centers', { params: { companyId: r.companyId } })
        .then((res) => {
          if (!cancelled) setCostCenterOptions((m) => ({ ...m, [r.companyId]: (res.data?.data || []).filter((cc) => cc.isActive !== false) }));
        })
        .catch(() => {});
    });
    fetchFinanceAuthorityCandidates()
      .then((list) => {
        if (cancelled) return;
        setCandidates(list);
        const faisal = list.find((u) => {
          const n = `${u.firstName || ''} ${u.lastName || ''}`.toLowerCase();
          return n.includes('faisal') && n.includes('farooq');
        });
        if (faisal) setGmFinance((prev) => prev || faisal);
      })
      .catch(() => { if (!cancelled) setCandidates([]); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rows.map((r) => r.companyId).join(',')]);

  // Pay-from accounts belong to the paying company
  useEffect(() => {
    if (!open || !payingCompanyId) { setBankAccounts([]); return undefined; }
    let cancelled = false;
    fetchPayFromAccounts(api, { companyId: payingCompanyId })
      .then((list) => { if (!cancelled) setBankAccounts(list); })
      .catch(() => { if (!cancelled) setBankAccounts([]); });
    return () => { cancelled = true; };
  }, [open, payingCompanyId]);

  // What each company pays: owed now (+ what its draft already holds), or the pending payment's figures
  const members = rows.map((r) => {
    const p = batchPaymentOf(r, batchId);
    const pending = p?.workflowStatus === 'pending_authority';
    return {
      row: r,
      employeeCount: pending ? p.employeeCount : (r.owed?.employeeCount || 0) + (p?.employeeCount || 0),
      employeeShare: pending ? p.employeeShare : (r.owed?.employeeShare || 0) + (p?.employeeShare || 0),
      employerShare: pending ? p.employerShare : (r.owed?.employerShare || 0) + (p?.employerShare || 0),
      amount: pending ? p.amount : (r.owed?.total || 0) + (p?.amount || 0),
      isPayer: sameId(r.companyId, payingCompanyId)
    };
  });
  const total = members.reduce((t, m) => t + m.amount, 0);
  const payingName = financeCompanies.find((c) => sameId(c._id, payingCompanyId))?.name
    || payments.find((p) => p.payingCompanyName)?.payingCompanyName || 'Paying company';
  const series = paymentMethod === 'cash' ? 'CPV' : 'BPV';

  const body = () => ({
    batchId: batchId || undefined,
    payingCompanyId,
    paymentMethod,
    paymentDate,
    bankAccountId: bankAccountId || null,
    reference,
    narration,
    members: rows.map((r) => ({ companyId: r.companyId, costCenterId: costCenterIds[r.companyId] || null }))
  });

  const check = (forSubmit) => {
    if (!payingCompanyId) return 'Select the paying company';
    const missing = rows.filter((r) => !costCenterIds[r.companyId]).map((r) => r.companyName);
    if (missing.length) return `Select a cost center for ${missing.join(', ')}`;
    if (forSubmit && !gmFinance) return 'Select GM Finance';
    return '';
  };

  const run = async (forSubmit) => {
    const problem = check(forSubmit);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError('');
    try {
      const res = forSubmit
        ? await api.post(`/finance/eobi-payments/${month}/${year}/batch/submit`, { ...body(), financeControllerUser: gmFinance._id || gmFinance.id })
        : await api.post(`/finance/eobi-payments/${month}/${year}/batch/save-draft`, body());
      onDone?.(res.data?.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the EOBI batch');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!batchId || !window.confirm('Delete this draft batch? All its draft vouchers are cancelled; the EOBI of every company stays owed.')) return;
    setSaving(true);
    try {
      const res = await api.delete(`/finance/eobi-payments/batch/${batchId}`);
      onDone?.(res.data?.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not delete the batch');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle>
        EOBI {rows[0]?.periodLabel} — pay {rows.length} companies together with one cheque
      </DialogTitle>
      <DialogContent dividers>
        {isPending && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Waiting for {lead?.waitingOn || 'approval'}. One approval in Finance → Approvals signs every company of this batch; GM Finance's approval posts all the vouchers.
          </Alert>
        )}
        {lead?.rejectionObservation && !isPending && (
          <Alert severity="warning" sx={{ mb: 2 }}>Returned by GM Finance: {lead.rejectionObservation}</Alert>
        )}

        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={12} sm={6} md={4}>
            <FormControl fullWidth size="small" disabled={isPending}>
              <InputLabel>Paying company *</InputLabel>
              <Select
                value={payingCompanyId}
                label="Paying company *"
                onChange={(e) => { setPayingCompanyId(e.target.value); setBankAccountId(''); }}
              >
                {financeCompanies.map((c) => <MenuItem key={c._id} value={String(c._id)}>{c.name}</MenuItem>)}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6} md={4}>
            <FormControl fullWidth size="small" disabled={isPending}>
              <InputLabel>Pay From Account{payingCompanyId ? ` (${payingName})` : ''}</InputLabel>
              <Select
                value={bankAccountId}
                label={`Pay From Account${payingCompanyId ? ` (${payingName})` : ''}`}
                onChange={(e) => setBankAccountId(e.target.value)}
              >
                <MenuItem value="">— Auto (default bank) —</MenuItem>
                {bankAccounts.map((item) => {
                  const account = item?.account || item;
                  return <MenuItem key={account._id} value={account._id}>{formatPayFromAccountLabel(account, item?.depth || 0)}</MenuItem>;
                })}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={6} md={2}>
            <FormControl fullWidth size="small" disabled={isPending}>
              <InputLabel>Payment method</InputLabel>
              <Select value={paymentMethod} label="Payment method" onChange={(e) => setPaymentMethod(e.target.value)}>
                <MenuItem value="check">Cheque</MenuItem>
                <MenuItem value="bank_transfer">Bank transfer</MenuItem>
                <MenuItem value="cash">Cash</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={6} md={2}>
            <TextField
              fullWidth size="small" type="date" label="Payment date" InputLabelProps={{ shrink: true }}
              value={paymentDate} disabled={isPending} onChange={(e) => setPaymentDate(e.target.value)}
            />
          </Grid>
          <Grid item xs={12} sm={6} md={4}>
            <TextField
              fullWidth size="small" disabled={isPending}
              label={paymentMethod === 'check' ? 'Cheque no. — one for all (optional)' : 'Reference (optional)'}
              value={reference} onChange={(e) => setReference(e.target.value)}
              placeholder="Leave empty if the cheque is not written yet"
              helperText={paymentMethod === 'check' ? 'Can be added after approval with “Add cheque no.” (needed before Mark as paid)' : ''}
            />
          </Grid>
          <Grid item xs={12} sm={6} md={8}>
            <TextField
              fullWidth size="small" label="Narration" value={narration} disabled={isPending}
              onChange={(e) => setNarration(e.target.value)} inputProps={{ maxLength: 200 }}
            />
          </Grid>
        </Grid>

        <Typography variant="subtitle2" gutterBottom>Companies in this payment</Typography>
        <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Company</TableCell>
                <TableCell align="right">Employees</TableCell>
                <TableCell align="right">Employee share</TableCell>
                <TableCell align="right">Employer share</TableCell>
                <TableCell align="right">EOBI</TableCell>
                <TableCell sx={{ minWidth: 220 }}>Cost center *</TableCell>
                <TableCell>Its voucher</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.row.key}>
                  <TableCell>{m.row.companyName}</TableCell>
                  <TableCell align="right">{m.employeeCount}</TableCell>
                  <TableCell align="right">{fmt(m.employeeShare)}</TableCell>
                  <TableCell align="right">{fmt(m.employerShare)}</TableCell>
                  <TableCell align="right"><strong>{fmt(m.amount)}</strong></TableCell>
                  <TableCell>
                    <CostCenterPicker
                      label="Cost center"
                      options={costCenterOptions[m.row.companyId] || []}
                      value={costCenterIds[m.row.companyId] || ''}
                      required
                      disabled={isPending}
                      onChange={(id) => setCostCenterIds((c) => ({ ...c, [m.row.companyId]: id }))}
                    />
                  </TableCell>
                  <TableCell>
                    <Typography variant="caption">
                      {!payingCompanyId ? '—' : m.isPayer ? `On the ${series} itself` : `JV: due to ${payingName}`}
                    </Typography>
                  </TableCell>
                </TableRow>
              ))}
              <TableRow>
                <TableCell><strong>Cheque total</strong></TableCell>
                <TableCell align="right"><strong>{members.reduce((t, m) => t + m.employeeCount, 0)}</strong></TableCell>
                <TableCell align="right"><strong>{fmt(members.reduce((t, m) => t + m.employeeShare, 0))}</strong></TableCell>
                <TableCell align="right"><strong>{fmt(members.reduce((t, m) => t + m.employerShare, 0))}</strong></TableCell>
                <TableCell align="right"><strong>{fmt(total)}</strong></TableCell>
                <TableCell colSpan={2} />
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>

        {payingCompanyId && (
          <>
            <Typography variant="subtitle2" gutterBottom>{series} preview — {payingName} (one voucher for the cheque)</Typography>
            <TableContainer component={Paper} variant="outlined" sx={{ mb: 1 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Account</TableCell>
                    <TableCell align="right">Debit</TableCell>
                    <TableCell align="right">Credit</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {members.flatMap((m) => (m.isPayer ? [
                    <TableRow key={`${m.row.key}-e`}>
                      <TableCell>2211-01 EOBI Payable — Employee Contribution ({m.row.companyName})</TableCell>
                      <TableCell align="right">{fmt(m.employeeShare)}</TableCell>
                      <TableCell />
                    </TableRow>,
                    <TableRow key={`${m.row.key}-r`}>
                      <TableCell>2211-02 EOBI Payable — Employer Contribution ({m.row.companyName})</TableCell>
                      <TableCell align="right">{fmt(m.employerShare)}</TableCell>
                      <TableCell />
                    </TableRow>
                  ] : [
                    <TableRow key={m.row.key}>
                      <TableCell>Payable to Related Parties — due from {m.row.companyName}</TableCell>
                      <TableCell align="right">{fmt(m.amount)}</TableCell>
                      <TableCell />
                    </TableRow>
                  ]))}
                  <TableRow>
                    <TableCell>
                      {paymentMethod === 'cash' ? 'Cash' : 'Bank'} — pay from account of {payingName}
                      {reference ? ` (${paymentMethod === 'check' ? 'cheque' : 'ref'} ${reference})` : ''}
                    </TableCell>
                    <TableCell />
                    <TableCell align="right"><strong>{fmt(total)}</strong></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </TableContainer>
            <Alert severity="info" sx={{ mb: 2 }}>
              Every other company gets its own JV: DR EOBI Payable — Employee / Employer, CR Payable to Related Parties — due to {payingName}.
              Each pair of companies needs a Payable to Related Parties account for the other in Chart of Accounts.
              After GM Finance approves, one challan / PSID marks the whole batch paid.
            </Alert>
          </>
        )}

        {!isPending && (
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle2">Finance approval authorities (one approval for all {rows.length} companies)</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
              Sr Manager Accounts: <strong>{SR_MANAGER_ACCOUNTS_NAME}</strong> — {iAmSrManager
                ? 'your submission is your approval; it then goes to GM Finance.'
                : 'approves it first in Finance → Approvals, then it goes to GM Finance.'}
            </Typography>
            <Autocomplete
              options={candidates}
              value={gmFinance}
              onChange={(_, v) => setGmFinance(v)}
              getOptionLabel={userOptionLabel}
              isOptionEqualToValue={(a, b) => String(a?._id || a?.id) === String(b?._id || b?.id)}
              renderOption={(props, option) => (
                <li {...props} key={option._id || option.id}>
                  <Typography variant="body2">{userOptionLabel(option)}</Typography>
                  {userOptionSecondary(option) ? (
                    <Typography variant="caption" color="text.secondary" display="block">{userOptionSecondary(option)}</Typography>
                  ) : null}
                </li>
              )}
              renderInput={(params) => <TextField {...params} label="GM Finance *" size="small" />}
            />
          </Paper>
        )}
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        {batchId && !isPending && (
          <Button color="error" onClick={remove} disabled={saving} sx={{ mr: 'auto' }}>Delete batch</Button>
        )}
        <Button onClick={onClose} disabled={saving}>{isPending ? 'Close' : 'Cancel'}</Button>
        {!isPending && (
          <>
            <Button variant="outlined" onClick={() => run(false)} disabled={saving}>Save draft</Button>
            <Button variant="contained" onClick={() => run(true)} disabled={saving} startIcon={saving ? <CircularProgress size={16} /> : null}>
              {iAmSrManager ? 'Approve & submit to GM Finance' : 'Submit to Sr Manager Accounts'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
