import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Typography, Paper, Tabs, Tab, Button, Chip, CircularProgress, Alert, Stack, TextField, Table, TableHead,
  TableBody, TableRow, TableCell, TableContainer, MenuItem, Dialog, DialogTitle, DialogContent, DialogActions,
  Autocomplete, Grid, Tooltip, IconButton, Link
} from '@mui/material';
import {
  Refresh as RefreshIcon, Add as AddIcon, UploadFile as UploadIcon, Block as CancelIcon
} from '@mui/icons-material';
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

const CHEQUE_STATUS = {
  in_approval: { label: 'In approval', color: 'default' },
  issued: { label: 'Outstanding', color: 'info' },
  stale: { label: 'Stale', color: 'error' },
  cleared: { label: 'Cleared', color: 'success' },
  reversed: { label: 'Reversed', color: 'default' },
  missing: { label: 'Missing', color: 'error' },
  duplicate: { label: 'Duplicate', color: 'error' },
  cancelled: { label: 'Cancelled', color: 'warning' },
  unused: { label: 'Unused', color: 'default' }
};
const StatusChip = ({ s }) => <Chip size="small" color={CHEQUE_STATUS[s]?.color || 'default'} label={CHEQUE_STATUS[s]?.label || s} variant={s === 'unused' ? 'outlined' : 'filled'} />;

const PDC_STATUS = {
  held: { received: 'In hand', issued: 'Not yet presented', color: 'info' },
  presented: { received: 'Deposited', issued: 'Presented', color: 'success' },
  bounced: { received: 'Bounced', issued: 'Bounced', color: 'error' },
  cancelled: { received: 'Cancelled', issued: 'Cancelled', color: 'default' }
};

const Stat = ({ label, value, sub, color }) => (
  <Paper variant="outlined" sx={{ p: 1.5, height: '100%' }}>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="h6" fontWeight={700} color={color}>{value}</Typography>
    {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
  </Paper>
);

/** Account search (any account of the company) */
function AccountPicker({ label, value, onChange, exclude }) {
  const [options, setOptions] = useState([]);
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const res = await api.get('/finance/accounts', { params: { search: search || undefined, limit: 40 } });
        const list = res.data?.data?.accounts || res.data?.accounts || [];
        setOptions(list.filter((a) => !exclude || String(a._id) !== String(exclude)));
      } catch (_) { setOptions([]); }
    }, 250);
    return () => clearTimeout(t);
  }, [search, exclude]);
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

/* ─── Issued cheques + cheque books ─────────────────────────────────────────── */
function IssuedCheques({ companyKey, tab, flash }) {
  const [accountId, setAccountId] = useState('');
  const [asOf, setAsOf] = useState(ymd());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('outstanding');
  const [bookDlg, setBookDlg] = useState(null);
  const [leafDlg, setLeafDlg] = useState(null);
  const [openBook, setOpenBook] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/cheques/register', { params: { accountId: accountId || undefined, asOf, _t: Date.now() } });
      setData(res.data?.data || null);
    } catch (e) {
      setData(null);
      setError(errMsg(e, 'Could not load the cheque register'));
    } finally {
      setLoading(false);
    }
  }, [accountId, asOf]);
  useEffect(() => { load(); }, [load, companyKey]);

  const accName = (id) => {
    const a = (data?.accounts || []).find((x) => String(x._id) === String(id));
    return a ? `${a.accountNumber} ${a.name}` : '';
  };

  const cheques = useMemo(() => {
    const list = data?.cheques || [];
    if (statusFilter === 'outstanding') return list.filter((c) => ['issued', 'stale'].includes(c.status));
    if (statusFilter === 'all') return list;
    return list.filter((c) => c.status === statusFilter);
  }, [data, statusFilter]);

  const saveBook = async () => {
    setBusy(true);
    try {
      const res = await api.post('/finance/cheques/books', bookDlg);
      flash(res.data?.message);
      setBookDlg(null);
      load();
    } catch (e) {
      setError(errMsg(e, 'Could not add the cheque book'));
    } finally {
      setBusy(false);
    }
  };

  const cancelLeaf = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/finance/cheques/books/${leafDlg.bookId}/cancel-leaf`, { no: leafDlg.no, reason: leafDlg.reason });
      flash(res.data?.message);
      setLeafDlg(null);
      load();
    } catch (e) {
      setError(errMsg(e, 'Could not cancel the leaf'));
    } finally {
      setBusy(false);
    }
  };

  const bookAction = async (book, action) => {
    setBusy(true);
    try {
      const res = action === 'delete'
        ? await api.delete(`/finance/cheques/books/${book._id}`)
        : await api.put(`/finance/cheques/books/${book._id}`, { status: book.status === 'active' ? 'closed' : 'active' });
      flash(res.data?.message);
      load();
    } catch (e) {
      setError(errMsg(e, 'Could not change the cheque book'));
    } finally {
      setBusy(false);
    }
  };

  const s = data?.summary;
  const shownBook = openBook ? (data?.books || []).find((b) => String(b._id) === String(openBook)) : null;

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <TextField select size="small" label="Bank account" value={accountId} onChange={(e) => setAccountId(e.target.value)} sx={{ minWidth: 280 }}>
          <MenuItem value="">All bank accounts</MenuItem>
          {(data?.accounts || []).map((a) => <MenuItem key={a._id} value={a._id}>{a.accountNumber} {a.name}</MenuItem>)}
        </TextField>
        <TextField type="date" size="small" label="As at" value={asOf} onChange={(e) => setAsOf(e.target.value)} InputLabelProps={{ shrink: true }} />
        <Box sx={{ flex: 1 }} />
        {tab === 'books' && <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => setBookDlg({ accountId: accountId || '', fromNo: '', toNo: '', receivedOn: ymd(), notes: '' })}>Add cheque book</Button>}
        <Button size="small" startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}

      {s && (
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid item xs={6} md={2.4}><Stat label="Outstanding (not cleared)" value={pk(s.outstanding.amount)} sub={`${s.outstanding.count} cheque(s)`} /></Grid>
          <Grid item xs={6} md={2.4}><Stat label={`Stale (over ${data.staleMonths} months)`} value={pk(s.stale.amount)} sub={`${s.stale.count} cheque(s)`} color={s.stale.count ? 'error.main' : undefined} /></Grid>
          <Grid item xs={6} md={2.4}><Stat label="Voucher in approval" value={pk(s.inApproval.amount)} sub={`${s.inApproval.count} cheque(s)`} /></Grid>
          <Grid item xs={6} md={2.4}><Stat label="Missing leaves" value={s.missingLeaves} sub="skipped numbers in cheque books" color={s.missingLeaves ? 'error.main' : undefined} /></Grid>
          <Grid item xs={12} md={2.4}><Stat label="Duplicate numbers" value={s.duplicates} sub="same cheque on two vouchers" color={s.duplicates ? 'error.main' : undefined} /></Grid>
        </Grid>
      )}

      {tab === 'issued' && data && (
        <>
          {data.duplicates.length > 0 && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {data.duplicates.map((d) => <div key={`${d[0].account}-${d[0].num}`}>Cheque {d[0].chequeNo} ({accName(d[0].account)}) is on {d.map((c) => c.entryNumber).join(' and ')}</div>)}
            </Alert>
          )}
          {data.outsideBooks.length > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {data.outsideBooks.length} cheque(s) on accounts with cheque books are not from any recorded book (e.g. {data.outsideBooks.slice(0, 3).map((c) => c.chequeNo).join(', ')}). Add the missing cheque book.
            </Alert>
          )}
          <Stack direction="row" spacing={1} sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
            {[['outstanding', 'Outstanding'], ['stale', 'Stale'], ['in_approval', 'In approval'], ['cleared', 'Cleared'], ['reversed', 'Reversed'], ['all', 'All']].map(([k, l]) => (
              <Chip key={k} label={`${l} (${k === 'outstanding' ? data.cheques.filter((c) => ['issued', 'stale'].includes(c.status)).length : k === 'all' ? data.cheques.length : data.cheques.filter((c) => c.status === k).length})`}
                color={statusFilter === k ? 'primary' : 'default'} onClick={() => setStatusFilter(k)} />
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
            Cheques come from the vouchers: a payment out of a bank account whose reference is a cheque number. They clear when the bank line is cleared in Bank Reconciliation.
          </Typography>
          <Paper variant="outlined">
            <TableContainer sx={{ maxHeight: 560 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>Cheque no.</TableCell><TableCell>Date</TableCell><TableCell>Bank account</TableCell><TableCell>Voucher</TableCell>
                    <TableCell>Payee / narration</TableCell><TableCell align="right">Amount</TableCell><TableCell>Status</TableCell><TableCell align="right">Age</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!cheques.length && <TableRow><TableCell colSpan={8}><Typography variant="body2" color="text.secondary">No cheques.</Typography></TableCell></TableRow>}
                  {cheques.slice(0, 500).map((c) => (
                    <TableRow key={c.key} hover>
                      <TableCell sx={{ fontWeight: 600 }}>{c.chequeNo}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{dShort(c.date)}</TableCell>
                      <TableCell>{accName(c.account)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{c.entryNumber}</TableCell>
                      <TableCell>{c.payee}</TableCell>
                      <TableCell align="right">{pk(c.amount)}</TableCell>
                      <TableCell><StatusChip s={c.status} />{c.clearedAt && <Typography variant="caption" color="text.secondary" component="div">{dShort(c.clearedAt)}</Typography>}</TableCell>
                      <TableCell align="right">{['issued', 'stale'].includes(c.status) ? `${c.ageDays} d` : ''}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
          {cheques.length > 500 && <Typography variant="caption" color="text.secondary">First 500 of {cheques.length} shown — pick a bank account or status to narrow.</Typography>}
        </>
      )}

      {tab === 'books' && data && (
        <>
          {!data.books.length && <Alert severity="info">No cheque books yet. Add each book with its first and last leaf number to track used, cancelled and missing leaves.</Alert>}
          {data.books.length > 0 && (
            <Paper variant="outlined" sx={{ mb: 2 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Bank account</TableCell><TableCell>Leaves</TableCell><TableCell align="right">Used</TableCell><TableCell align="right">Outstanding</TableCell>
                    <TableCell align="right">Cancelled</TableCell><TableCell align="right">Missing</TableCell><TableCell align="right">Unused</TableCell><TableCell>Next leaf</TableCell><TableCell>Status</TableCell><TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.books.map((b) => (
                    <TableRow key={b._id} hover selected={String(openBook) === String(b._id)} sx={{ cursor: 'pointer' }} onClick={() => setOpenBook(b._id)}>
                      <TableCell>{accName(b.account)}</TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{b.fromNo} – {b.toNo} <Typography variant="caption" color="text.secondary">({b.leafCount})</Typography></TableCell>
                      <TableCell align="right">{b.counts.used}</TableCell>
                      <TableCell align="right">{b.counts.outstanding}</TableCell>
                      <TableCell align="right">{b.counts.cancelled}</TableCell>
                      <TableCell align="right" sx={{ color: b.counts.missing ? 'error.main' : undefined, fontWeight: b.counts.missing ? 700 : 400 }}>{b.counts.missing}</TableCell>
                      <TableCell align="right">{b.counts.unused}</TableCell>
                      <TableCell>{b.nextLeaf || '—'}</TableCell>
                      <TableCell><Chip size="small" label={b.status} color={b.status === 'active' ? 'success' : 'default'} /></TableCell>
                      <TableCell align="right" onClick={(e) => e.stopPropagation()} sx={{ whiteSpace: 'nowrap' }}>
                        <Button size="small" disabled={busy} onClick={() => bookAction(b, 'toggle')}>{b.status === 'active' ? 'Close' : 'Reopen'}</Button>
                        {b.counts.used + b.counts.duplicate + b.counts.cancelled === 0 && <Button size="small" color="error" disabled={busy} onClick={() => bookAction(b, 'delete')}>Delete</Button>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Paper>
          )}
          {shownBook && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography fontWeight={700} sx={{ mb: 1 }}>Leaves {shownBook.fromNo} – {shownBook.toNo} · {accName(shownBook.account)}</Typography>
              <TableContainer sx={{ maxHeight: 480 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow><TableCell>Leaf</TableCell><TableCell>State</TableCell><TableCell>Voucher</TableCell><TableCell>Date</TableCell><TableCell>Payee / reason</TableCell><TableCell align="right">Amount</TableCell><TableCell /></TableRow>
                  </TableHead>
                  <TableBody>
                    {shownBook.leaves.map((l) => (
                      <TableRow key={l.no} sx={l.state === 'missing' || l.state === 'duplicate' ? { bgcolor: 'error.lighter' } : undefined}>
                        <TableCell sx={{ fontWeight: 600 }}>{l.no}</TableCell>
                        <TableCell><StatusChip s={l.state} /></TableCell>
                        <TableCell>{l.cheques.map((c) => c.entryNumber).join(', ')}</TableCell>
                        <TableCell>{l.cheques[0] ? dShort(l.cheques[0].date) : (l.cancelled ? dShort(l.cancelled.at) : '')}</TableCell>
                        <TableCell>{l.cheques[0]?.payee || l.cancelled?.reason || ''}</TableCell>
                        <TableCell align="right">{l.cheques.length ? pk(l.cheques.reduce((t, c) => t + c.amount, 0)) : ''}</TableCell>
                        <TableCell align="right">
                          {['unused', 'missing'].includes(l.state) && (
                            <Tooltip title="Record as cancelled / spoiled">
                              <IconButton size="small" onClick={() => setLeafDlg({ bookId: shownBook._id, no: l.no, reason: '' })}><CancelIcon fontSize="small" /></IconButton>
                            </Tooltip>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          )}
        </>
      )}

      <Dialog open={!!bookDlg} onClose={() => !busy && setBookDlg(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Add cheque book</DialogTitle>
        <DialogContent>
          {bookDlg && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField select size="small" label="Bank account" value={bookDlg.accountId} onChange={(e) => setBookDlg((p) => ({ ...p, accountId: e.target.value }))}>
                {(data?.accounts || []).map((a) => <MenuItem key={a._id} value={a._id}>{a.accountNumber} {a.name}</MenuItem>)}
              </TextField>
              <Stack direction="row" spacing={1}>
                <TextField size="small" label="First leaf no." value={bookDlg.fromNo} onChange={(e) => setBookDlg((p) => ({ ...p, fromNo: e.target.value.replace(/\D/g, '') }))} helperText="As printed, e.g. 00075101" />
                <TextField size="small" label="Last leaf no." value={bookDlg.toNo} onChange={(e) => setBookDlg((p) => ({ ...p, toNo: e.target.value.replace(/\D/g, '') }))} />
              </Stack>
              <TextField type="date" size="small" label="Received on" value={bookDlg.receivedOn} onChange={(e) => setBookDlg((p) => ({ ...p, receivedOn: e.target.value }))} InputLabelProps={{ shrink: true }} />
              <TextField size="small" label="Notes" value={bookDlg.notes} onChange={(e) => setBookDlg((p) => ({ ...p, notes: e.target.value }))} />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBookDlg(null)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={saveBook} disabled={busy || !bookDlg?.accountId || !bookDlg?.fromNo || !bookDlg?.toNo}>Add</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!leafDlg} onClose={() => !busy && setLeafDlg(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel leaf {leafDlg?.no}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>For a leaf spoiled, torn or written wrongly and never given out. A cheque already on a voucher is stopped by reversing its voucher instead.</Typography>
          <TextField fullWidth size="small" label="Reason" value={leafDlg?.reason || ''} onChange={(e) => setLeafDlg((p) => ({ ...p, reason: e.target.value }))} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLeafDlg(null)} disabled={busy}>Back</Button>
          <Button variant="contained" color="warning" onClick={cancelLeaf} disabled={busy || (leafDlg?.reason || '').trim().length < 5}>Record as cancelled</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/* ─── Post-dated cheques ───────────────────────────────────────────────────── */
const emptyPdc = (direction) => ({
  direction, partyName: '', partyType: direction === 'received' ? 'customer' : 'vendor', drawerBank: '', chequeNo: '',
  chequeDate: ymd(), amount: '', bankAccount: null, counterAccount: null, notes: ''
});

function PostDatedCheques({ companyKey, flash }) {
  const [direction, setDirection] = useState('received');
  const [status, setStatus] = useState('held');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null); // { _id?, ...fields }
  const [act, setAct] = useState(null); // { kind: present | bounce | cancel, pdc, date, reason, bankAccount, counterAccount }
  const [imp, setImp] = useState(null);
  const [banks, setBanks] = useState([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/cheques/pdc', { params: { direction, status: status || undefined, _t: Date.now() } });
      setData(res.data?.data || null);
    } catch (e) {
      setData(null);
      setError(errMsg(e, 'Could not load post-dated cheques'));
    } finally {
      setLoading(false);
    }
  }, [direction, status]);
  useEffect(() => { load(); }, [load, companyKey]);
  useEffect(() => {
    api.get('/finance/cheques/register', { params: { _t: Date.now() } })
      .then((r) => setBanks(r.data?.data?.accounts || [])).catch(() => setBanks([]));
  }, [companyKey]);

  const run = async (fn, okFallback) => {
    setBusy(true);
    setError('');
    try {
      const res = await fn();
      flash(res.data?.message || okFallback);
      load();
      return true;
    } catch (e) {
      setError(errMsg(e, 'Could not save'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const body = {
      direction: edit.direction, partyName: edit.partyName, partyType: edit.partyType, drawerBank: edit.drawerBank,
      chequeNo: edit.chequeNo, chequeDate: edit.chequeDate, amount: edit.amount, notes: edit.notes,
      bankAccountId: edit.bankAccount?._id || '', counterAccountId: edit.counterAccount?._id || ''
    };
    if (await run(() => (edit._id ? api.put(`/finance/cheques/pdc/${edit._id}`, body) : api.post('/finance/cheques/pdc', body)), 'Saved')) setEdit(null);
  };

  const doAction = async () => {
    const { kind, pdc } = act;
    const body = kind === 'present'
      ? { date: act.date, bankAccountId: act.bankAccount?._id, counterAccountId: act.counterAccount?._id }
      : { date: act.date, reason: act.reason };
    if (await run(() => api.post(`/finance/cheques/pdc/${pdc._id}/${kind}`, body))) setAct(null);
  };

  const doImport = async () => {
    const fd = new FormData();
    fd.append('file', imp.file);
    fd.append('direction', direction);
    if (imp.bankAccount?._id) fd.append('bankAccountId', imp.bankAccount._id);
    if (imp.counterAccount?._id) fd.append('counterAccountId', imp.counterAccount._id);
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/finance/cheques/pdc/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setImp((p) => ({ ...p, result: res.data }));
      flash(res.data?.message);
      load();
    } catch (e) {
      setImp((p) => ({ ...p, result: e?.response?.data || { message: errMsg(e, 'Import failed') } }));
    } finally {
      setBusy(false);
    }
  };

  const s = data?.summary;
  const today = ymd();
  const label = (p) => PDC_STATUS[p.status]?.[p.direction] || p.status;

  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} sx={{ mb: 2 }}>
        <TextField select size="small" label="Cheques" value={direction} onChange={(e) => setDirection(e.target.value)} sx={{ minWidth: 220 }}>
          <MenuItem value="received">Received (customers / parties)</MenuItem>
          <MenuItem value="issued">Issued (to vendors)</MenuItem>
        </TextField>
        <TextField select size="small" label="Status" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="held">{direction === 'received' ? 'In hand' : 'Not yet presented'}</MenuItem>
          <MenuItem value="presented">{direction === 'received' ? 'Deposited' : 'Presented'}</MenuItem>
          <MenuItem value="bounced">Bounced</MenuItem>
          <MenuItem value="cancelled">Cancelled</MenuItem>
          <MenuItem value="">All</MenuItem>
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Button size="small" startIcon={<UploadIcon />} onClick={() => setImp({ file: null, bankAccount: null, counterAccount: null, result: null })}>Import Excel</Button>
        <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={() => setEdit(emptyPdc(direction))}>Add cheque</Button>
        <Button size="small" startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
      </Stack>
      {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}

      {s && status === 'held' && (
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid item xs={6} md={3}><Stat label="Due now (date reached)" value={pk(s.due.amount)} sub={`${s.due.count} cheque(s) — ${direction === 'received' ? 'deposit them' : 'present them'}`} color={s.due.count ? 'warning.main' : undefined} /></Grid>
          <Grid item xs={6} md={3}><Stat label="Next 7 days" value={pk(s.next7.amount)} sub={`${s.next7.count} cheque(s)`} /></Grid>
          <Grid item xs={6} md={3}><Stat label="8 – 30 days" value={pk(s.next30.amount)} sub={`${s.next30.count} cheque(s)`} /></Grid>
          <Grid item xs={6} md={3}><Stat label="Later" value={pk(s.later.amount)} sub={`${s.later.count} cheque(s)`} /></Grid>
        </Grid>
      )}
      {s && status === 'held' && s.byMonth.length > 1 && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>Maturity by month</Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {s.byMonth.map((m) => <Chip key={m.month} variant="outlined" label={`${m.month}: ${pk(m[direction])} (${m.count})`} />)}
          </Stack>
        </Paper>
      )}

      <Paper variant="outlined">
        <TableContainer sx={{ maxHeight: 560 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>Cheque date</TableCell><TableCell>Party</TableCell><TableCell>Cheque no.</TableCell><TableCell>Drawer bank</TableCell>
                <TableCell align="right">Amount</TableCell><TableCell>Status</TableCell><TableCell>Voucher</TableCell><TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {!(data?.list || []).length && <TableRow><TableCell colSpan={8}><Typography variant="body2" color="text.secondary">No cheques.</Typography></TableCell></TableRow>}
              {(data?.list || []).map((p) => {
                const due = p.status === 'held' && ymd(p.chequeDate) <= today;
                return (
                  <TableRow key={p._id} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap', color: due ? 'warning.main' : undefined, fontWeight: due ? 700 : 400 }}>{dShort(p.chequeDate)}</TableCell>
                    <TableCell>{p.partyName}<Typography variant="caption" color="text.secondary" component="div">{p.notes}</Typography></TableCell>
                    <TableCell>{p.chequeNo}</TableCell>
                    <TableCell>{p.drawerBank}</TableCell>
                    <TableCell align="right">{pk(p.amount)}</TableCell>
                    <TableCell>
                      <Chip size="small" color={PDC_STATUS[p.status]?.color} label={label(p)} />
                      {p.bounceReason && <Typography variant="caption" color="error.main" component="div">{p.bounceReason}</Typography>}
                      {p.cancelReason && <Typography variant="caption" color="text.secondary" component="div">{p.cancelReason}</Typography>}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {p.voucher && <Link component={RouterLink} to={`/finance/journal-entries/${p.voucher._id}`} underline="hover">{p.voucher.entryNumber}</Link>}
                      {p.voucher && <Typography variant="caption" color="text.secondary"> {p.voucher.status}</Typography>}
                      {p.reversalVoucher && <Typography variant="caption" component="div">Reversal {p.reversalVoucher.entryNumber} ({p.reversalVoucher.status})</Typography>}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {p.status === 'held' && (
                        <>
                          <Button size="small" variant={due ? 'contained' : 'text'} disabled={!due || busy}
                            onClick={() => setAct({ kind: 'present', pdc: p, date: today, bankAccount: p.bankAccount, counterAccount: p.counterAccount })}>
                            {p.direction === 'received' ? 'Deposit' : 'Present'}
                          </Button>
                          <Button size="small" disabled={busy} onClick={() => setEdit({ ...p, chequeDate: ymd(p.chequeDate) })}>Edit</Button>
                          <Button size="small" color="inherit" disabled={busy} onClick={() => setAct({ kind: 'cancel', pdc: p, reason: '' })}>Cancel</Button>
                        </>
                      )}
                      {p.status === 'presented' && <Button size="small" color="error" disabled={busy} onClick={() => setAct({ kind: 'bounce', pdc: p, date: today, reason: '' })}>Bounced</Button>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      {/* Add / edit */}
      <Dialog open={!!edit} onClose={() => !busy && setEdit(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{edit?._id ? 'Edit cheque' : `Add post-dated cheque ${edit?.direction === 'received' ? 'received' : 'issued'}`}</DialogTitle>
        <DialogContent>
          {edit && (
            <Grid container spacing={2} sx={{ mt: 0 }}>
              <Grid item xs={12} sm={8}><TextField fullWidth size="small" label={edit.direction === 'received' ? 'Received from' : 'Issued to'} value={edit.partyName} onChange={(e) => setEdit((p) => ({ ...p, partyName: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={4}>
                <TextField select fullWidth size="small" label="Party type" value={edit.partyType} onChange={(e) => setEdit((p) => ({ ...p, partyType: e.target.value }))}>
                  {['customer', 'vendor', 'employee', 'other'].map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={6} sm={4}><TextField fullWidth size="small" label="Cheque no." value={edit.chequeNo} onChange={(e) => setEdit((p) => ({ ...p, chequeNo: e.target.value.replace(/\D/g, '') }))} /></Grid>
              <Grid item xs={6} sm={4}><TextField fullWidth type="date" size="small" label="Cheque date" value={edit.chequeDate} onChange={(e) => setEdit((p) => ({ ...p, chequeDate: e.target.value }))} InputLabelProps={{ shrink: true }} /></Grid>
              <Grid item xs={12} sm={4}><TextField fullWidth type="number" size="small" label="Amount" value={edit.amount} onChange={(e) => setEdit((p) => ({ ...p, amount: e.target.value }))} /></Grid>
              <Grid item xs={12}><TextField fullWidth size="small" label={edit.direction === 'received' ? 'Drawer bank (the party\'s bank)' : 'Bank'} value={edit.drawerBank} onChange={(e) => setEdit((p) => ({ ...p, drawerBank: e.target.value }))} /></Grid>
              <Grid item xs={12} sm={6}>
                <TextField select fullWidth size="small" label={edit.direction === 'received' ? 'Deposit into (optional now)' : 'Drawn on (optional now)'} value={edit.bankAccount?._id || ''}
                  onChange={(e) => setEdit((p) => ({ ...p, bankAccount: banks.find((b) => String(b._id) === e.target.value) || null }))}>
                  <MenuItem value="">—</MenuItem>
                  {banks.map((a) => <MenuItem key={a._id} value={a._id}>{a.accountNumber} {a.name}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={6}>
                <AccountPicker label={edit.direction === 'received' ? 'Account to credit (optional now)' : 'Account to debit (optional now)'} value={edit.counterAccount} onChange={(v) => setEdit((p) => ({ ...p, counterAccount: v }))} exclude={edit.bankAccount?._id} />
              </Grid>
              <Grid item xs={12}><TextField fullWidth size="small" label="Notes (plot, installment, invoice …)" value={edit.notes} onChange={(e) => setEdit((p) => ({ ...p, notes: e.target.value }))} /></Grid>
            </Grid>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEdit(null)} disabled={busy}>Back</Button>
          <Button variant="contained" onClick={save} disabled={busy || !edit?.partyName || !edit?.chequeNo || !edit?.amount}>Save</Button>
        </DialogActions>
      </Dialog>

      {/* Present / bounce / cancel */}
      <Dialog open={!!act} onClose={() => !busy && setAct(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {act?.kind === 'present' && (act.pdc.direction === 'received' ? 'Deposit cheque' : 'Present cheque')}
          {act?.kind === 'bounce' && 'Cheque bounced'}
          {act?.kind === 'cancel' && 'Cancel cheque'} {act?.pdc.chequeNo} — {act?.pdc.partyName}, {pk(act?.pdc.amount)}
        </DialogTitle>
        <DialogContent>
          {act?.kind === 'present' && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary">
                Makes a draft {act.pdc.direction === 'received' ? 'BRV (Dr bank, Cr the account below)' : 'BPV (Dr the account below, Cr bank)'} with the cheque number as reference. It goes through the normal approvals.
              </Typography>
              <TextField type="date" size="small" label="Date" value={act.date} onChange={(e) => setAct((p) => ({ ...p, date: e.target.value }))} InputLabelProps={{ shrink: true }}
                helperText={`Not before the cheque date (${dShort(act.pdc.chequeDate)})`} />
              <TextField select size="small" label={act.pdc.direction === 'received' ? 'Deposit into' : 'Drawn on'} value={act.bankAccount?._id || ''}
                onChange={(e) => setAct((p) => ({ ...p, bankAccount: banks.find((b) => String(b._id) === e.target.value) || null }))}>
                {banks.map((a) => <MenuItem key={a._id} value={a._id}>{a.accountNumber} {a.name}</MenuItem>)}
              </TextField>
              <AccountPicker label={act.pdc.direction === 'received' ? 'Account to credit' : 'Account to debit'} value={act.counterAccount} onChange={(v) => setAct((p) => ({ ...p, counterAccount: v }))} exclude={act.bankAccount?._id} />
            </Stack>
          )}
          {act?.kind === 'bounce' && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary">
                {act.pdc.voucher?.status === 'posted'
                  ? `${act.pdc.voucher.entryNumber} is posted, so a draft reversal JV is made for approval.`
                  : `Its draft ${act.pdc.voucher?.entryNumber || 'voucher'} is cancelled.`}
              </Typography>
              <TextField type="date" size="small" label="Returned by the bank on" value={act.date} onChange={(e) => setAct((p) => ({ ...p, date: e.target.value }))} InputLabelProps={{ shrink: true }} />
              <TextField size="small" label="Bank's reason (e.g. insufficient funds)" value={act.reason} onChange={(e) => setAct((p) => ({ ...p, reason: e.target.value }))} />
            </Stack>
          )}
          {act?.kind === 'cancel' && (
            <TextField fullWidth sx={{ mt: 1 }} size="small" label="Why (returned to the party, replaced by cheque …)" value={act.reason} onChange={(e) => setAct((p) => ({ ...p, reason: e.target.value }))} />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAct(null)} disabled={busy}>Back</Button>
          <Button variant="contained" color={act?.kind === 'present' ? 'primary' : act?.kind === 'bounce' ? 'error' : 'warning'} onClick={doAction}
            disabled={busy || (act?.kind === 'present' ? (!act.bankAccount || !act.counterAccount) : (act?.reason || '').trim().length < 5)}>
            {act?.kind === 'present' ? 'Make draft voucher' : act?.kind === 'bounce' ? 'Mark bounced' : 'Cancel cheque'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Import */}
      <Dialog open={!!imp} onClose={() => !busy && setImp(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Import post-dated cheques {direction === 'received' ? 'received' : 'issued'}</DialogTitle>
        <DialogContent>
          {imp && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2">
                Columns: Party, Party Type, Drawer Bank, Cheque No, Cheque Date, Amount, Notes. <Link href="/templates/Post_Dated_Cheques_Template.xlsx" download>Download the template</Link>
              </Typography>
              <Button variant="outlined" component="label" startIcon={<UploadIcon />}>
                {imp.file ? imp.file.name : 'Choose Excel file'}
                <input type="file" hidden accept=".xlsx,.xls,.csv" onChange={(e) => setImp((p) => ({ ...p, file: e.target.files?.[0] || null, result: null }))} />
              </Button>
              <TextField select size="small" label={`${direction === 'received' ? 'Deposit into' : 'Drawn on'} — for every row (optional)`} value={imp.bankAccount?._id || ''}
                onChange={(e) => setImp((p) => ({ ...p, bankAccount: banks.find((b) => String(b._id) === e.target.value) || null }))}>
                <MenuItem value="">—</MenuItem>
                {banks.map((a) => <MenuItem key={a._id} value={a._id}>{a.accountNumber} {a.name}</MenuItem>)}
              </TextField>
              <AccountPicker label={`${direction === 'received' ? 'Account to credit' : 'Account to debit'} — for every row (optional)`} value={imp.counterAccount} onChange={(v) => setImp((p) => ({ ...p, counterAccount: v }))} />
              {imp.result && (
                <Alert severity={imp.result.success ? 'success' : 'error'}>
                  {imp.result.message}
                  {(imp.result.data?.problems || []).slice(0, 20).map((pr) => <div key={pr.row}>Row {pr.row}: {pr.message}</div>)}
                </Alert>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImp(null)} disabled={busy}>Close</Button>
          <Button variant="contained" onClick={doImport} disabled={busy || !imp?.file}>{busy ? <CircularProgress size={18} /> : 'Import'}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default function ChequeRegister() {
  const [tab, setTab] = useState(0);
  const [message, setMessage] = useState('');
  const { selectedCompanyId } = useFinanceCompany();
  const isAll = !selectedCompanyId || selectedCompanyId === 'all';

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Typography variant="h5" fontWeight={700}>Cheque Register</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Cheques issued from the vouchers, cheque books and their leaves, and post-dated cheques received or issued.
      </Typography>
      {message && <Alert severity="success" onClose={() => setMessage('')} sx={{ mb: 2 }}>{message}</Alert>}
      {isAll ? (
        <Alert severity="info">Select one finance company to see its cheques.</Alert>
      ) : (
        <>
          <Paper sx={{ mb: 2 }}>
            <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable">
              <Tab label="Issued cheques" />
              <Tab label="Cheque books" />
              <Tab label="Post-dated cheques" />
            </Tabs>
          </Paper>
          {tab === 0 && <IssuedCheques companyKey={selectedCompanyId} tab="issued" flash={setMessage} />}
          {tab === 1 && <IssuedCheques companyKey={selectedCompanyId} tab="books" flash={setMessage} />}
          {tab === 2 && <PostDatedCheques companyKey={selectedCompanyId} flash={setMessage} />}
        </>
      )}
    </Box>
  );
}
