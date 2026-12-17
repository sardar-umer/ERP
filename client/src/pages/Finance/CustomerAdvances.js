import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography
} from '@mui/material';
import {
  Savings as AdvanceIcon,
  Refresh as RefreshIcon,
  Add as AddIcon,
  Block as CancelIcon,
  ReceiptLong as ApplyIcon,
  Undo as UndoIcon
} from '@mui/icons-material';
import { toast } from 'react-hot-toast';
import api from '../../services/api';
import CostCenterPicker from '../../components/CostCenter/CostCenterPicker';
import CostCenterFormDialog from '../../components/CostCenter/CostCenterFormDialog';
import ApplyCustomerAdvanceDialog from '../../components/Finance/ApplyCustomerAdvanceDialog';
import FinanceCompanyPageHeader from '../../components/Finance/FinanceCompanyPageHeader';
import { useFinanceCompany } from '../../context/FinanceCompanyContext';
import { useFinanceCompanyReload } from '../../hooks/useFinanceCompanyReload';
import { fetchPayFromAccounts, formatPayFromAccountLabel } from '../../utils/payFromAccounts';

const formatPKR = (amount) => {
  const n = Number(amount) || 0;
  return `PKR ${n.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const formatDate = (date) => {
  if (!date) return '—';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const todayInput = () => new Date().toISOString().slice(0, 10);

const STATUS_CHIP = {
  open: { label: 'Unused', color: 'success' },
  partially_applied: { label: 'Partly used', color: 'warning' },
  applied: { label: 'Fully used', color: 'default' },
  cancelled: { label: 'Cancelled', color: 'error' }
};

const METHODS = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'cash', label: 'Cash' },
  { value: 'online', label: 'Online' },
  { value: 'other', label: 'Other' }
];

const emptyForm = () => ({
  customer: null,
  amount: '',
  receivedDate: todayInput(),
  paymentMethod: 'bank_transfer',
  bankAccountId: '',
  chequeNumber: '',
  reference: '',
  narration: '',
  costCenter: ''
});

export default function CustomerAdvances() {
  const { selectedCompanyId, selectedCompany } = useFinanceCompany();
  const isAllCompanies = String(selectedCompanyId) === 'all' || selectedCompany?.isAll;

  const [tab, setTab] = useState('unused');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [customers, setCustomers] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [costCenters, setCostCenters] = useState([]);

  const [cancelRow, setCancelRow] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // "+ Add new cost center": opens Procurement's cost center form with this company ticked.
  // Store makes this company's Finance copy (same code), which is what the advance voucher uses.
  const [addingCostCenter, setAddingCostCenter] = useState(false);
  const handleCostCenterCreated = async (created) => {
    setAddingCostCenter(false);
    try {
      const res = await api.get('/finance/cost-centers', { params: { companyId: selectedCompanyId, ownOnly: true } });
      const list = res.data?.data || [];
      setCostCenters(list);
      const code = String(created?.code || '').toUpperCase();
      const match = list.find((cc) => code && String(cc.code || '').toUpperCase() === code)
        || list.find((cc) => String(cc.name || '').trim().toLowerCase() === String(created?.name || '').trim().toLowerCase());
      if (match) setForm((f) => ({ ...f, costCenter: match._id }));
      toast.success(`Cost center "${created?.name || ''}"${code ? ` (${code})` : ''} created${match ? ' and selected' : ''}`);
    } catch (err) {
      toast.error('Cost center created, but the list could not be refreshed — reopen the form');
    }
  };

  const [applyRow, setApplyRow] = useState(null);
  const [undo, setUndo] = useState(null); // { advance, allocation }
  const [undoReason, setUndoReason] = useState('');
  const [undoing, setUndoing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/finance/customer-advances', { params: { status: tab } });
      setRows(res.data?.data || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load customer advances');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => { if (selectedCompanyId) load(); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useFinanceCompanyReload(load, { skipInitial: true });

  const openReceive = async () => {
    setForm(emptyForm());
    setFormError('');
    setOpen(true);
    const companyId = selectedCompanyId;
    const [cust, banks, ccs] = await Promise.allSettled([
      api.get('/finance/customers', { params: { limit: 500, status: 'active' } }),
      fetchPayFromAccounts(api, { companyId }),
      api.get('/finance/cost-centers', { params: { companyId, ownOnly: true } })
    ]);
    setCustomers(cust.status === 'fulfilled' ? (cust.value.data?.data?.customers || []) : []);
    setBankAccounts(banks.status === 'fulfilled' ? (banks.value || []) : []);
    setCostCenters(ccs.status === 'fulfilled' ? (ccs.value.data?.data || []) : []);
  };

  const setField = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async () => {
    setFormError('');
    if (!form.customer?._id) return setFormError('Select the customer');
    if (!(Number(form.amount) > 0)) return setFormError('Enter the amount received');
    if (!form.bankAccountId) return setFormError('Select the bank or cash account the money went into');
    if (form.paymentMethod === 'cheque' && !form.chequeNumber.trim()) return setFormError('Enter the cheque number');
    setSaving(true);
    try {
      const res = await api.post('/finance/customer-advances', {
        customerId: form.customer._id,
        amount: Number(form.amount),
        receivedDate: form.receivedDate,
        paymentMethod: form.paymentMethod,
        bankAccountId: form.bankAccountId,
        chequeNumber: form.chequeNumber,
        reference: form.reference,
        narration: form.narration,
        costCenter: form.costCenter || null
      });
      toast.success(res.data?.message || 'Advance received');
      setOpen(false);
      load();
    } catch (err) {
      setFormError(err.response?.data?.message || 'Failed to save the advance');
    } finally {
      setSaving(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelReason.trim()) return;
    setCancelling(true);
    try {
      const res = await api.post(`/finance/customer-advances/${cancelRow._id}/cancel`, { reason: cancelReason });
      toast.success(res.data?.message || 'Advance cancelled');
      setCancelRow(null);
      setCancelReason('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel');
    } finally {
      setCancelling(false);
    }
  };

  const confirmUndo = async () => {
    if (!undoReason.trim()) return;
    setUndoing(true);
    try {
      const res = await api.post(
        `/finance/customer-advances/${undo.advance._id}/unapply/${undo.allocation._id}`,
        { reason: undoReason }
      );
      toast.success(res.data?.message || 'Advance taken back');
      setUndo(null);
      setUndoReason('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to undo');
    } finally {
      setUndoing(false);
    }
  };

  const totals = useMemo(() => rows.reduce((t, r) => {
    if (r.status === 'cancelled') return t;
    t.received += Number(r.amount) || 0;
    t.used += Number(r.appliedAmount) || 0;
    t.left += Number(r.remainingAmount) || 0;
    return t;
  }, { received: 0, used: 0, left: 0 }), [rows]);

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <FinanceCompanyPageHeader title="Customer Advances" icon={AdvanceIcon}>
        <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>
          Refresh
        </Button>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openReceive} disabled={isAllCompanies}>
          Receive Advance
        </Button>
      </FinanceCompanyPageHeader>

      <Alert severity="info" sx={{ mb: 2 }}>
        Money a customer pays before a sales invoice exists. Saving posts a receipt voucher:
        Bank / Cash debit, <b>Advance from Customers</b> credit (a liability), tagged to the customer
        so it shows on the customer statement.
        {isAllCompanies ? ' Select one company to receive an advance.' : ''}
      </Alert>

      <Grid container spacing={2} sx={{ mb: 2 }}>
        {[
          ['Received', totals.received],
          ['Used on invoices', totals.used],
          ['Still unused', totals.left]
        ].map(([label, value]) => (
          <Grid item xs={12} sm={4} key={label}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="body2" color="text.secondary">{label}</Typography>
              <Typography variant="h6" fontWeight={700}>{formatPKR(value)}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Paper variant="outlined">
        <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="scrollable" sx={{ borderBottom: 1, borderColor: 'divider' }}>
          <Tab value="unused" label="Unused" />
          <Tab value="applied" label="Fully used" />
          <Tab value="cancelled" label="Cancelled" />
          <Tab value="all" label="All" />
        </Tabs>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Advance #</TableCell>
                <TableCell>Date</TableCell>
                <TableCell>Customer</TableCell>
                <TableCell>Received in</TableCell>
                <TableCell>Ref / Cheque</TableCell>
                <TableCell>Voucher</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell align="right">Used</TableCell>
                <TableCell align="right">Unused</TableCell>
                <TableCell>Used on</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right" />
              </TableRow>
            </TableHead>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={12} align="center"><CircularProgress size={24} /></TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={12} align="center" sx={{ py: 4, color: 'text.secondary' }}>No customer advances here</TableCell></TableRow>
              ) : rows.map((r) => {
                const chip = STATUS_CHIP[r.status] || { label: r.status, color: 'default' };
                return (
                  <TableRow key={r._id} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{r.advanceNumber}</TableCell>
                    <TableCell>{formatDate(r.receivedDate)}</TableCell>
                    <TableCell>{r.customer?.name}</TableCell>
                    <TableCell>{r.bankAccountId ? `${r.bankAccountId.accountNumber} – ${r.bankAccountId.name}` : '—'}</TableCell>
                    <TableCell>{[r.chequeNumber && `Chq ${r.chequeNumber}`, r.reference].filter(Boolean).join(' · ') || '—'}</TableCell>
                    <TableCell>{r.voucherNumber || '—'}</TableCell>
                    <TableCell align="right">{formatPKR(r.amount)}</TableCell>
                    <TableCell align="right">{formatPKR(r.appliedAmount)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600 }}>{formatPKR(r.remainingAmount)}</TableCell>
                    <TableCell>
                      {(r.allocations || []).length === 0 ? '—' : (r.allocations || []).map((a) => (
                        <Stack key={a._id} direction="row" alignItems="center" spacing={0.5}>
                          <Typography variant="caption">{a.invoiceNumber}: {formatPKR(a.amount)}</Typography>
                          <Button
                            size="small"
                            sx={{ minWidth: 0, px: 0.5 }}
                            title="Take this amount back off the invoice"
                            onClick={() => { setUndo({ advance: r, allocation: a }); setUndoReason(''); }}
                          >
                            <UndoIcon fontSize="inherit" />
                          </Button>
                        </Stack>
                      ))}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" label={chip.label} color={chip.color} variant={r.status === 'open' ? 'filled' : 'outlined'} />
                      {r.status === 'cancelled' && r.cancelReason ? (
                        <Typography variant="caption" display="block" color="text.secondary">{r.cancelReason}</Typography>
                      ) : null}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {['open', 'partially_applied'].includes(r.status) && r.remainingAmount > 0 ? (
                        <Button size="small" startIcon={<ApplyIcon />} onClick={() => setApplyRow(r)}>
                          Apply to invoice
                        </Button>
                      ) : null}
                      {r.status === 'open' && !(r.appliedAmount > 0) ? (
                        <Button size="small" color="error" startIcon={<CancelIcon />} onClick={() => { setCancelRow(r); setCancelReason(''); }}>
                          Cancel
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      {/* Receive advance */}
      <Dialog open={open} onClose={() => !saving && setOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Receive Customer Advance{selectedCompany?.name ? ` — ${selectedCompany.name}` : ''}</DialogTitle>
        <DialogContent dividers>
          {formError ? <Alert severity="error" sx={{ mb: 2 }}>{formError}</Alert> : null}
          <Grid container spacing={2}>
            <Grid item xs={12}>
              <Autocomplete
                options={customers}
                value={form.customer}
                onChange={(_e, v) => setForm((f) => ({ ...f, customer: v }))}
                getOptionLabel={(c) => c?.name || ''}
                isOptionEqualToValue={(a, b) => String(a._id) === String(b._id)}
                renderInput={(params) => <TextField {...params} label="Customer" required />}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Amount (PKR)"
                type="number"
                fullWidth
                required
                value={form.amount}
                onChange={setField('amount')}
                inputProps={{ min: 0, step: '0.01' }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Received on"
                type="date"
                fullWidth
                value={form.receivedDate}
                onChange={setField('receivedDate')}
                InputLabelProps={{ shrink: true }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth>
                <InputLabel>Payment method</InputLabel>
                <Select value={form.paymentMethod} label="Payment method" onChange={setField('paymentMethod')}>
                  {METHODS.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                label="Cheque number"
                fullWidth
                value={form.chequeNumber}
                onChange={setField('chequeNumber')}
                required={form.paymentMethod === 'cheque'}
                disabled={form.paymentMethod === 'cash'}
              />
            </Grid>
            <Grid item xs={12}>
              <FormControl fullWidth required>
                <InputLabel>Received into (bank / cash)</InputLabel>
                <Select value={form.bankAccountId} label="Received into (bank / cash)" onChange={setField('bankAccountId')}>
                  {bankAccounts.map((item) => {
                    const acc = item?.account || item;
                    return (
                      <MenuItem key={acc._id} value={acc._id}>
                        {formatPayFromAccountLabel(acc, item?.depth || 0)}
                      </MenuItem>
                    );
                  })}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField label="Reference" fullWidth value={form.reference} onChange={setField('reference')} />
            </Grid>
            <Grid item xs={12} sm={6}>
              <CostCenterPicker
                options={costCenters.filter((cc) => cc.isActive)}
                value={form.costCenter}
                emptyLabel="-- None --"
                onChange={(id) => setForm((f) => ({ ...f, costCenter: id }))}
                onCreateNew={() => setAddingCostCenter(true)}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                label="Narration (optional)"
                fullWidth
                multiline
                minRows={2}
                value={form.narration}
                onChange={setField('narration')}
                placeholder="Left empty: Advance received from <customer> (CA-…)"
              />
            </Grid>
          </Grid>
          {Number(form.amount) > 0 ? (
            <Stack sx={{ mt: 2, p: 1.5, bgcolor: 'action.hover', borderRadius: 1 }} spacing={0.5}>
              <Typography variant="body2" fontWeight={600}>Voucher that will be posted</Typography>
              <Typography variant="body2">Debit &nbsp;Bank / Cash — {formatPKR(form.amount)}</Typography>
              <Typography variant="body2">Credit Advance from Customers ({form.customer?.name || 'customer'}) — {formatPKR(form.amount)}</Typography>
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={saving}>Close</Button>
          <Button variant="contained" onClick={submit} disabled={saving}>
            {saving ? 'Saving…' : 'Save & Post Voucher'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Add cost center — Procurement's form, this company pre-ticked */}
      <CostCenterFormDialog
        open={addingCostCenter}
        mode="create"
        prefill={selectedCompanyId && !isAllCompanies ? { companies: [String(selectedCompanyId)] } : null}
        onClose={() => setAddingCostCenter(false)}
        onSaved={handleCostCenterCreated}
      />

      <ApplyCustomerAdvanceDialog
        open={Boolean(applyRow)}
        advance={applyRow}
        onClose={() => setApplyRow(null)}
        onApplied={load}
      />

      {/* Undo one use of an advance */}
      <Dialog open={Boolean(undo)} onClose={() => !undoing && setUndo(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Take {undo?.advance?.advanceNumber} back off {undo?.allocation?.invoiceNumber}?</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {formatPKR(undo?.allocation?.amount)} goes back onto the advance, the invoice shows it as unpaid again,
            and the voucher that applied it is reversed.
          </Typography>
          <TextField
            label="Reason"
            fullWidth
            required
            autoFocus
            value={undoReason}
            onChange={(e) => setUndoReason(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUndo(null)} disabled={undoing}>Keep</Button>
          <Button color="warning" variant="contained" onClick={confirmUndo} disabled={undoing || !undoReason.trim()}>
            {undoing ? 'Undoing…' : 'Take it back'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Cancel advance */}
      <Dialog open={Boolean(cancelRow)} onClose={() => !cancelling && setCancelRow(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel {cancelRow?.advanceNumber}?</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" sx={{ mb: 2 }}>
            Its receipt voucher ({cancelRow?.voucherNumber}) is reversed. Use this only for an advance entered by mistake.
          </Typography>
          <TextField
            label="Reason"
            fullWidth
            required
            autoFocus
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelRow(null)} disabled={cancelling}>Keep</Button>
          <Button color="error" variant="contained" onClick={confirmCancel} disabled={cancelling || !cancelReason.trim()}>
            {cancelling ? 'Cancelling…' : 'Cancel advance'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
