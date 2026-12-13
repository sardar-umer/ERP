import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Typography, Paper, Button, Chip, CircularProgress, Alert, Stack, TextField, Table, TableHead, TableBody, TableRow,
  TableCell, TableContainer, MenuItem, Dialog, DialogTitle, DialogContent, DialogActions, Grid, Autocomplete, Tabs, Tab, Checkbox
} from '@mui/material';
import { Refresh as RefreshIcon, Add as AddIcon } from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import api from '../../services/api';
import { useFinanceCompany } from '../../context/FinanceCompanyContext';

const pk = (n) => Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const errMsg = (e, fallback) => e?.response?.data?.message || e?.message || fallback;
const ymd = (d) => {
  const x = d ? new Date(d) : new Date();
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const dShort = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const nameOf = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');

function AccountPicker({ label, value, onChange, url = '/finance/accounts' }) {
  const [options, setOptions] = useState([]);
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const res = await api.get(url, { params: { search: search || undefined, limit: 40 } });
        setOptions(res.data?.data?.accounts || res.data?.accounts || []);
      } catch (_) { setOptions([]); }
    }, 250);
    return () => clearTimeout(t);
  }, [search, url]);
  return (
    <Autocomplete
      options={value && !options.some((o) => String(o._id) === String(value._id)) ? [value, ...options] : options}
      value={value || null}
      onChange={(_, v) => onChange(v)}
      onInputChange={(_, v, reason) => { if (reason === 'input') setSearch(v); }}
      getOptionLabel={(a) => (a ? `${a.accountNumber || ''} — ${a.name}` : '')}
      isOptionEqualToValue={(a, b) => String(a._id) === String(b._id)}
      filterOptions={(x) => x}
      renderInput={(params) => <TextField {...params} label={label} size="small" />}
    />
  );
}

const Stat = ({ label, value, sub, color }) => (
  <Paper variant="outlined" sx={{ p: 1.5, height: '100%' }}>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="h6" fontWeight={700} color={color}>{value}</Typography>
    {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
  </Paper>
);

const SLIP_COLOR = { open: 'info', claimed: 'success', cancelled: 'default' };

export default function PettyCash() {
  const { selectedCompanyId } = useFinanceCompany();
  const [funds, setFunds] = useState([]);
  const [isFinance, setIsFinance] = useState(false);
  const [fundId, setFundId] = useState('');
  const [detail, setDetail] = useState(null);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [fundDlg, setFundDlg] = useState(null);
  const [slipDlg, setSlipDlg] = useState(null);
  const [countDlg, setCountDlg] = useState(null);
  const [cancelDlg, setCancelDlg] = useState(null);
  const [repDlg, setRepDlg] = useState(null);
  const [users, setUsers] = useState([]);
  const [costCenters, setCostCenters] = useState([]);

  const loadFunds = useCallback(async () => {
    try {
      const res = await api.get('/finance/petty-cash/funds', { params: { _t: Date.now() } });
      const list = res.data?.data?.funds || [];
      setFunds(list);
      setIsFinance(!!res.data?.data?.isFinance);
      setFundId((cur) => (cur && list.some((f) => String(f._id) === String(cur)) ? cur : (list[0]?._id || '')));
    } catch (e) {
      setError(errMsg(e, 'Could not load petty cash funds'));
    }
  }, []);
  useEffect(() => { loadFunds(); }, [loadFunds, selectedCompanyId]);

  const loadDetail = useCallback(async () => {
    if (!fundId) { setDetail(null); return; }
    setLoading(true);
    try {
      const res = await api.get(`/finance/petty-cash/funds/${fundId}`, { params: { _t: Date.now() } });
      setDetail(res.data?.data || null);
    } catch (e) {
      setError(errMsg(e, 'Could not load the fund'));
    } finally {
      setLoading(false);
    }
  }, [fundId]);
  useEffect(() => { loadDetail(); }, [loadDetail]);

  // Cost centers of the selected fund's company (custodians have no access to Finance's own list)
  useEffect(() => {
    if (!fundId) { setCostCenters([]); return; }
    api.get(`/finance/petty-cash/funds/${fundId}/cost-centers`).then((r) => setCostCenters(r.data?.data || [])).catch(() => setCostCenters([]));
  }, [fundId]);

  const openFundDlg = (fund = null) => {
    if (!users.length) {
      api.get('/auth/users', { params: { limit: 1000, active: true, dropdown: true } })
        .then((r) => setUsers(r.data?.data?.users || (Array.isArray(r.data?.data) ? r.data.data : []))).catch(() => setUsers([]));
    }
    setFundDlg(fund ? {
      _id: fund._id, name: fund.name, code: fund.code, cashAccount: fund.cashAccount, bankAccount: fund.bankAccount,
      custodian: fund.custodian, floatAmount: fund.floatAmount, slipLimit: fund.slipLimit || '', status: fund.status
    } : { name: '', code: '', cashAccount: null, bankAccount: null, custodian: null, floatAmount: '', slipLimit: '' });
  };

  const act = async (fn, after) => {
    setBusy(true);
    setError('');
    try {
      const res = await fn();
      setMessage(res.data?.message || 'Done');
      if (after) after();
      await loadFunds();
      await loadDetail();
      return true;
    } catch (e) {
      setError(errMsg(e, 'Could not save'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveFund = () => {
    const d = fundDlg;
    const body = {
      name: d.name, code: d.code, cashAccountId: d.cashAccount?._id, bankAccountId: d.bankAccount?._id,
      custodian: d.custodian?._id || d.custodian?.id, floatAmount: d.floatAmount, slipLimit: d.slipLimit || 0, status: d.status
    };
    return act(() => (d._id ? api.put(`/finance/petty-cash/funds/${d._id}`, body) : api.post('/finance/petty-cash/funds', body)), () => setFundDlg(null));
  };

  const saveSlip = () => {
    const d = slipDlg;
    const body = { date: d.date, payee: d.payee, description: d.description, expenseAccountId: d.expenseAccount?._id, costCenter: d.costCenter || '', amount: d.amount, receiptRef: d.receiptRef };
    return act(() => (d._id ? api.put(`/finance/petty-cash/slips/${d._id}`, body) : api.post(`/finance/petty-cash/funds/${fundId}/slips`, body)), () => setSlipDlg(null));
  };

  const countedTotal = useMemo(() => (countDlg
    ? countDlg.rows.reduce((t, r) => t + r.value * (Number(r.count) || 0), 0) + (Number(countDlg.loose) || 0) : 0), [countDlg]);

  const fund = detail?.fund;
  const st = detail?.state;
  const openSlips = (detail?.slips || []).filter((s) => s.status === 'open');
  const canFinance = detail?.isFinance;

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Typography variant="h5" fontWeight={700}>Petty Cash</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Imprest funds: the custodian records each payment as a slip; Finance replenishes the spent amount with one voucher that books the expenses; cash is counted every month.
      </Typography>
      {message && <Alert severity="success" onClose={() => setMessage('')} sx={{ mb: 2 }}>{message}</Alert>}
      {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <TextField select size="small" label="Fund" value={fundId} onChange={(e) => setFundId(e.target.value)} sx={{ minWidth: 320 }}>
          {funds.map((f) => <MenuItem key={f._id} value={f._id}>{f.name} ({f.code}){f.status === 'closed' ? ' — closed' : ''}</MenuItem>)}
        </TextField>
        <Box sx={{ flex: 1 }} />
        {isFinance && <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => openFundDlg()}>New fund</Button>}
        {isFinance && fund && <Button size="small" onClick={() => openFundDlg(fund)}>Fund settings</Button>}
        <Button size="small" startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />} onClick={() => { loadFunds(); loadDetail(); }}>Refresh</Button>
      </Stack>
      {!funds.length && <Alert severity="info">{isFinance ? 'No petty cash funds yet. Create one with its cash account, float and custodian.' : 'You are not the custodian of any petty cash fund.'}</Alert>}

      {fund && st && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid item xs={6} md={2.4}><Stat label="Float" value={pk(fund.floatAmount)} sub={`Custodian: ${nameOf(fund.custodian)}`} /></Grid>
            <Grid item xs={6} md={2.4}><Stat label="Cash account (ledger)" value={pk(st.bookBalance)} sub={Math.abs(st.floatDifference) >= 1 ? `${st.floatDifference > 0 ? 'above' : 'below'} float by ${pk(Math.abs(st.floatDifference))}` : `${fund.cashAccount?.accountNumber} ${fund.cashAccount?.name}`} color={Math.abs(st.floatDifference) >= 1 ? 'warning.main' : undefined} /></Grid>
            <Grid item xs={6} md={2.4}><Stat label="Open slips" value={pk(st.openSlips.amount)} sub={`${st.openSlips.count} slip(s) to replenish`} /></Grid>
            <Grid item xs={6} md={2.4}><Stat label="In replenishment" value={pk(st.inReplenishment)} sub="voucher not yet posted" /></Grid>
            <Grid item xs={12} md={2.4}><Stat label="Cash that should be in hand" value={pk(st.expectedCash)} color="primary.main" /></Grid>
          </Grid>
          <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            {fund.status === 'active' && <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => setSlipDlg({ date: ymd(), payee: '', description: '', expenseAccount: null, costCenter: fund.costCenter || '', amount: '', receiptRef: '' })}>New slip</Button>}
            {canFinance && openSlips.length > 0 && <Button variant="contained" color="secondary" size="small" onClick={() => setRepDlg({ date: ymd(), selected: openSlips.map((s) => s._id) })}>Replenish ({pk(st.openSlips.amount)})</Button>}
            <Button variant="outlined" size="small" onClick={() => setCountDlg({ date: ymd(), rows: detail.denominations.map((v) => ({ value: v, count: '' })), loose: '', explanation: '', witnessName: '' })}>Cash count</Button>
          </Stack>

          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)}>
              <Tab label={`Slips (${detail.slips.length})`} />
              <Tab label={`Replenishments (${detail.replenishments.length})`} />
              <Tab label={`Cash counts (${(fund.counts || []).length})`} />
            </Tabs>
          </Paper>

          {tab === 0 && (
            <Paper variant="outlined">
              <TableContainer sx={{ maxHeight: 520 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow><TableCell>Slip</TableCell><TableCell>Date</TableCell><TableCell>Paid to</TableCell><TableCell>For</TableCell><TableCell>Expense account</TableCell><TableCell>Receipt</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell><TableCell /></TableRow>
                  </TableHead>
                  <TableBody>
                    {!detail.slips.length && <TableRow><TableCell colSpan={9}><Typography variant="body2" color="text.secondary">No slips.</Typography></TableCell></TableRow>}
                    {detail.slips.map((s) => (
                      <TableRow key={s._id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{s.number}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{dShort(s.date)}</TableCell>
                        <TableCell>{s.payee}</TableCell>
                        <TableCell>{s.description}{s.cancelReason && <Typography variant="caption" color="text.secondary" component="div">Cancelled: {s.cancelReason}</Typography>}</TableCell>
                        <TableCell>{s.expenseAccount?.accountNumber} {s.expenseAccount?.name}</TableCell>
                        <TableCell>{s.receiptRef}</TableCell>
                        <TableCell align="right">{pk(s.amount)}</TableCell>
                        <TableCell><Chip size="small" color={SLIP_COLOR[s.status]} label={s.status === 'claimed' ? 'In replenishment' : s.status} /></TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {s.status === 'open' && (
                            <>
                              <Button size="small" onClick={() => setSlipDlg({ ...s, date: ymd(s.date), costCenter: s.costCenter || '' })}>Edit</Button>
                              <Button size="small" color="inherit" onClick={() => setCancelDlg({ kind: 'slip', id: s._id, label: s.number, reason: '' })}>Cancel</Button>
                            </>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          )}

          {tab === 1 && (
            <Paper variant="outlined">
              <Table size="small">
                <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Date</TableCell><TableCell align="right">Slips</TableCell><TableCell align="right">Total</TableCell><TableCell>Voucher</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {!detail.replenishments.length && <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary">None yet.</Typography></TableCell></TableRow>}
                  {detail.replenishments.map((r) => (
                    <TableRow key={r._id} hover>
                      <TableCell sx={{ fontWeight: 600 }}>{r.number}</TableCell>
                      <TableCell>{dShort(r.date)}</TableCell>
                      <TableCell align="right">{r.slips.length}</TableCell>
                      <TableCell align="right">{pk(r.total)}</TableCell>
                      <TableCell>{r.voucher ? <RouterLink to={`/finance/journal-entries/${r.voucher._id}`}>{r.voucher.entryNumber}</RouterLink> : '—'} {r.voucher?.status && <Typography variant="caption" color="text.secondary">({r.voucher.status})</Typography>}</TableCell>
                      <TableCell>
                        <Chip size="small" color={r.status === 'cancelled' ? 'default' : r.voucher?.status === 'posted' ? 'success' : 'warning'}
                          label={r.status === 'cancelled' ? 'Cancelled' : r.voucher?.status === 'posted' ? 'Replenished' : 'Voucher in approval'} />
                      </TableCell>
                      <TableCell align="right">
                        {canFinance && r.status === 'active' && r.voucher?.status === 'draft' && <Button size="small" color="inherit" onClick={() => setCancelDlg({ kind: 'rep', id: r._id, label: r.number, reason: '' })}>Cancel</Button>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}

          {tab === 2 && (
            <Paper variant="outlined">
              <Table size="small">
                <TableHead><TableRow><TableCell>Date</TableCell><TableCell align="right">Counted</TableCell><TableCell align="right">Should be</TableCell><TableCell align="right">Difference</TableCell><TableCell>Explanation</TableCell><TableCell>Counted by</TableCell><TableCell>Witness</TableCell></TableRow></TableHead>
                <TableBody>
                  {!(fund.counts || []).length && <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary">No counts yet.</Typography></TableCell></TableRow>}
                  {(fund.counts || []).map((c) => (
                    <TableRow key={c._id} hover>
                      <TableCell>{dShort(c.date)}</TableCell>
                      <TableCell align="right">{pk(c.counted)}</TableCell>
                      <TableCell align="right">{pk(c.expected)}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700, color: Math.abs(c.variance) >= 1 ? 'error.main' : 'success.main' }}>{pk(c.variance)}</TableCell>
                      <TableCell>{c.explanation}</TableCell>
                      <TableCell>{nameOf(c.countedBy)}</TableCell>
                      <TableCell>{c.witnessName}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}
        </>
      )}

      {/* Fund */}
      <Dialog open={!!fundDlg} onClose={() => !busy && setFundDlg(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{fundDlg?._id ? 'Fund settings' : 'New petty cash fund'}</DialogTitle>
        <DialogContent>
          {fundDlg && (
            <Grid container spacing={2} sx={{ mt: 0 }}>
              <Grid item xs={12} sm={8}><TextField fullWidth size="small" label="Name (e.g. Petty Cash — Head Office)" value={fundDlg.name} onChange={(e) => setFundDlg((p) => ({ ...p, name: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Code (slip numbers)" value={fundDlg.code} disabled={!!fundDlg._id} onChange={(e) => setFundDlg((p) => ({ ...p, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))} /></Grid>
              {!fundDlg._id && <Grid item xs={12}><AccountPicker label="Cash account of the fund (e.g. Petty Cash — Head Office)" value={fundDlg.cashAccount} onChange={(v) => setFundDlg((p) => ({ ...p, cashAccount: v }))} /></Grid>}
              <Grid item xs={12}><AccountPicker label="Bank account replenishments are paid from" value={fundDlg.bankAccount} onChange={(v) => setFundDlg((p) => ({ ...p, bankAccount: v }))} /></Grid>
              <Grid item xs={12}>
                <Autocomplete
                  options={users}
                  value={fundDlg.custodian || null}
                  onChange={(_, v) => setFundDlg((p) => ({ ...p, custodian: v }))}
                  getOptionLabel={(u) => (u ? `${nameOf(u) || u.email || ''}${u.department ? ` — ${u.department}` : ''}` : '')}
                  isOptionEqualToValue={(a, b) => String(a._id || a.id) === String(b._id || b.id)}
                  renderInput={(params) => <TextField {...params} label="Custodian" size="small" />}
                />
              </Grid>
              <Grid item xs={6}><TextField fullWidth type="number" size="small" label="Float amount" value={fundDlg.floatAmount} onChange={(e) => setFundDlg((p) => ({ ...p, floatAmount: e.target.value }))} /></Grid>
              <Grid item xs={6}><TextField fullWidth type="number" size="small" label="Largest single slip (0 = no limit)" value={fundDlg.slipLimit} onChange={(e) => setFundDlg((p) => ({ ...p, slipLimit: e.target.value }))} /></Grid>
              {fundDlg._id && (
                <Grid item xs={12}>
                  <TextField select size="small" label="Status" value={fundDlg.status} onChange={(e) => setFundDlg((p) => ({ ...p, status: e.target.value }))}>
                    <MenuItem value="active">Active</MenuItem><MenuItem value="closed">Closed</MenuItem>
                  </TextField>
                </Grid>
              )}
            </Grid>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFundDlg(null)} disabled={busy}>Back</Button>
          <Button variant="contained" onClick={saveFund} disabled={busy || !fundDlg?.name || !fundDlg?.floatAmount || !fundDlg?.custodian || !fundDlg?.bankAccount || (!fundDlg?._id && (!fundDlg?.cashAccount || !fundDlg?.code))}>Save</Button>
        </DialogActions>
      </Dialog>

      {/* Slip */}
      <Dialog open={!!slipDlg} onClose={() => !busy && setSlipDlg(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{slipDlg?._id ? `Edit ${slipDlg.number}` : 'New petty cash slip'}</DialogTitle>
        <DialogContent>
          {slipDlg && (
            <Grid container spacing={2} sx={{ mt: 0 }}>
              <Grid item xs={6} sm={4}><TextField fullWidth type="date" size="small" label="Date" value={slipDlg.date} onChange={(e) => setSlipDlg((p) => ({ ...p, date: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
              <Grid item xs={6} sm={4}><TextField fullWidth type="number" size="small" label="Amount" value={slipDlg.amount} onChange={(e) => setSlipDlg((p) => ({ ...p, amount: e.target.value }))} helperText={st ? `Available ${pk(st.expectedCash + (slipDlg._id ? Number(slipDlg.amount) || 0 : 0))}` : ''} /></Grid>
              <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Receipt / bill no." value={slipDlg.receiptRef} onChange={(e) => setSlipDlg((p) => ({ ...p, receiptRef: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="Paid to" value={slipDlg.payee} onChange={(e) => setSlipDlg((p) => ({ ...p, payee: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}><TextField fullWidth size="small" label="For (e.g. tea for meeting, courier)" value={slipDlg.description} onChange={(e) => setSlipDlg((p) => ({ ...p, description: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={7}><AccountPicker label="Expense account" url={`/finance/petty-cash/funds/${fundId}/accounts`} value={slipDlg.expenseAccount} onChange={(v) => setSlipDlg((p) => ({ ...p, expenseAccount: v }))} /></Grid>
              <Grid item xs={12} sm={5}>
                <TextField select fullWidth size="small" label="Cost center" value={slipDlg.costCenter || ''} onChange={(e) => setSlipDlg((p) => ({ ...p, costCenter: e.target.value }))}>
                  <MenuItem value="">—</MenuItem>
                  {costCenters.map((c) => <MenuItem key={c._id} value={c._id}>{c.code ? `${c.code} — ` : ''}{c.name}</MenuItem>)}
                </TextField>
              </Grid>
            </Grid>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSlipDlg(null)} disabled={busy}>Back</Button>
          <Button variant="contained" onClick={saveSlip} disabled={busy || !slipDlg?.payee || !slipDlg?.description || !slipDlg?.amount || !slipDlg?.expenseAccount}>Save</Button>
        </DialogActions>
      </Dialog>

      {/* Replenish */}
      <Dialog open={!!repDlg} onClose={() => !busy && setRepDlg(null)} maxWidth="md" fullWidth>
        <DialogTitle>Replenish {fund?.name}</DialogTitle>
        <DialogContent>
          {repDlg && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Makes one draft BPV: Dr each slip's expense account, Cr {fund?.bankAccount?.accountNumber} {fund?.bankAccount?.name}. When it is signed and posted, the expenses are booked and the custodian gets the cash back.
              </Typography>
              <TextField type="date" size="small" label="Voucher date" value={repDlg.date} onChange={(e) => setRepDlg((p) => ({ ...p, date: e.target.value }))} InputLabelProps={{ shrink: true }} sx={{ mb: 2 }} />
              <Table size="small">
                <TableBody>
                  {openSlips.map((s) => (
                    <TableRow key={s._id}>
                      <TableCell padding="checkbox"><Checkbox size="small" checked={repDlg.selected.includes(s._id)} onChange={(e) => setRepDlg((p) => ({ ...p, selected: e.target.checked ? [...p.selected, s._id] : p.selected.filter((x) => x !== s._id) }))} /></TableCell>
                      <TableCell>{s.number}</TableCell><TableCell>{dShort(s.date)}</TableCell><TableCell>{s.payee} — {s.description}</TableCell>
                      <TableCell>{s.expenseAccount?.accountNumber}</TableCell><TableCell align="right">{pk(s.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <Typography fontWeight={700} sx={{ mt: 1, textAlign: 'right' }}>
                Total {pk(openSlips.filter((s) => repDlg.selected.includes(s._id)).reduce((t, s) => t + s.amount, 0))}
              </Typography>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRepDlg(null)} disabled={busy}>Back</Button>
          <Button variant="contained" disabled={busy || !repDlg?.selected.length}
            onClick={() => act(() => api.post(`/finance/petty-cash/funds/${fundId}/replenish`, { date: repDlg.date, slipIds: repDlg.selected }), () => setRepDlg(null))}>
            Make draft voucher
          </Button>
        </DialogActions>
      </Dialog>

      {/* Cash count */}
      <Dialog open={!!countDlg} onClose={() => !busy && setCountDlg(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Cash count — {fund?.name}</DialogTitle>
        <DialogContent>
          {countDlg && (
            <>
              <TextField type="date" size="small" label="Count date" value={countDlg.date} onChange={(e) => setCountDlg((p) => ({ ...p, date: e.target.value }))} InputLabelProps={{ shrink: true }} sx={{ mt: 1, mb: 2 }} />
              <Grid container spacing={1}>
                {countDlg.rows.map((r, i) => (
                  <Grid item xs={6} sm={4} key={r.value}>
                    <TextField fullWidth type="number" size="small" label={`Rs ${r.value} ×`} value={r.count}
                      onChange={(e) => setCountDlg((p) => ({ ...p, rows: p.rows.map((x, j) => (j === i ? { ...x, count: e.target.value } : x)) }))} />
                  </Grid>
                ))}
                <Grid item xs={6} sm={4}><TextField fullWidth type="number" size="small" label="Loose / other" value={countDlg.loose} onChange={(e) => setCountDlg((p) => ({ ...p, loose: e.target.value }))} /></Grid>
              </Grid>
              <Stack direction="row" spacing={3} sx={{ my: 2 }}>
                <Typography>Counted <b>{pk(countedTotal)}</b></Typography>
                <Typography>Should be <b>{pk(st?.expectedCash)}</b></Typography>
                <Typography color={Math.abs(countedTotal - (st?.expectedCash || 0)) >= 1 ? 'error.main' : 'success.main'}>Difference <b>{pk(countedTotal - (st?.expectedCash || 0))}</b></Typography>
              </Stack>
              <TextField fullWidth size="small" label="Witness" value={countDlg.witnessName} onChange={(e) => setCountDlg((p) => ({ ...p, witnessName: e.target.value }))} sx={{ mb: 2 }} />
              <TextField fullWidth multiline minRows={2} size="small" label="Explanation of any difference (at least 10 characters)" value={countDlg.explanation} onChange={(e) => setCountDlg((p) => ({ ...p, explanation: e.target.value }))} />
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCountDlg(null)} disabled={busy}>Back</Button>
          <Button variant="contained" disabled={busy}
            onClick={() => act(() => api.post(`/finance/petty-cash/funds/${fundId}/counts`, { date: countDlg.date, denominations: countDlg.rows.filter((r) => Number(r.count) > 0).map((r) => ({ value: r.value, count: Number(r.count) })), loose: Number(countDlg.loose) || 0, explanation: countDlg.explanation, witnessName: countDlg.witnessName }), () => setCountDlg(null))}>
            Record count
          </Button>
        </DialogActions>
      </Dialog>

      {/* Cancel slip / replenishment */}
      <Dialog open={!!cancelDlg} onClose={() => !busy && setCancelDlg(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel {cancelDlg?.label}</DialogTitle>
        <DialogContent>
          <TextField fullWidth sx={{ mt: 1 }} size="small" label="Why" value={cancelDlg?.reason || ''} onChange={(e) => setCancelDlg((p) => ({ ...p, reason: e.target.value }))}
            helperText={cancelDlg?.kind === 'rep' ? 'Its draft voucher is cancelled and its slips become open again' : ''} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelDlg(null)} disabled={busy}>Back</Button>
          <Button variant="contained" color="warning" disabled={busy || (cancelDlg?.reason || '').trim().length < 5}
            onClick={() => act(() => api.post(cancelDlg.kind === 'rep' ? `/finance/petty-cash/replenishments/${cancelDlg.id}/cancel` : `/finance/petty-cash/slips/${cancelDlg.id}/cancel`, { reason: cancelDlg.reason }), () => setCancelDlg(null))}>
            Cancel it
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
