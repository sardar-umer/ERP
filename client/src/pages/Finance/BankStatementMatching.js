import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Box, Typography, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Button, Chip,
  CircularProgress, Alert, Tooltip, Stack, Grid, TextField, Dialog, DialogTitle, DialogContent, DialogActions,
  IconButton, Checkbox, Tabs, Tab, Accordion, AccordionSummary, AccordionDetails, Autocomplete, MenuItem
} from '@mui/material';
import {
  ExpandMore as ExpandMoreIcon,
  CloudUpload as UploadIcon,
  AutoFixHigh as AutoIcon,
  Refresh as RefreshIcon,
  Link as MatchIcon,
  LinkOff as UnmatchIcon,
  Block as ExcludeIcon,
  Undo as UndoIcon,
  ReceiptLong as VoucherIcon,
  Delete as DeleteIcon,
  Check as AcceptIcon,
  Download as DownloadIcon
} from '@mui/icons-material';
import { Link as RouterLink } from 'react-router-dom';
import api from '../../services/api';

const fmt = (n) => Number(Math.abs(n || 0)).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtSigned = (n) => `${Number(n || 0) < 0 ? '-' : ''}${fmt(n)}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const lineAmt = (l) => (l.credit > 0 ? l.credit : l.debit);
const lineDir = (l) => (l.credit > 0 ? 'Dr' : 'Cr');
const errMsg = (e, fallback) => e?.response?.data?.message || e?.message || fallback;
const TEMPLATE_HREF = '/templates/Bank_Statement_Sample_Template.xlsx';

const SummaryItem = ({ label, value, hint, color, strong }) => (
  <Box sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1, height: '100%' }}>
    <Typography variant="caption" color="text.secondary" component="div">{label}</Typography>
    <Typography variant={strong ? 'h6' : 'subtitle1'} fontWeight={700} color={color || 'text.primary'}>{value}</Typography>
    {hint && <Typography variant="caption" color="text.secondary">{hint}</Typography>}
  </Box>
);

/**
 * Bank statement matching (Phase 1 of the Finance reconciliation move).
 * Import the bank's statement, auto-match it to uncleared ledger lines of the bank account, match the rest by hand,
 * make draft vouchers for bank-only rows, and see the reconciliation proof.
 */
export default function BankStatementMatching({ accountId, accountLabel, asOfDate, generation, onLedgerChanged }) {
  const [open, setOpen] = useState(false);
  const [ws, setWs] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [tab, setTab] = useState('unmatched');

  const [importDlg, setImportDlg] = useState({ open: false, file: null, result: null });
  const [matchDlg, setMatchDlg] = useState({ open: false, line: null, selected: new Set(), search: '' });
  const [excludeDlg, setExcludeDlg] = useState({ open: false, line: null, reason: '' });
  const [voucherDlg, setVoucherDlg] = useState({ open: false, line: null, account: null, costCenter: '', description: '' });
  const [accountOptions, setAccountOptions] = useState([]);
  const [accountSearch, setAccountSearch] = useState('');
  const [costCenters, setCostCenters] = useState([]);

  const load = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/bank-statements/workspace', { params: { accountId, asOfDate, _t: Date.now() } });
      setWs(res.data?.data || null);
    } catch (e) {
      setError(errMsg(e, 'Could not load the bank statement'));
    } finally {
      setLoading(false);
    }
  }, [accountId, asOfDate]);

  // Load when opened, and again whenever the user presses Generate Reconciliation
  useEffect(() => { if (open) load(); }, [open, generation, accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setWs(null); }, [accountId]);

  const afterChange = async (message) => {
    setSuccess(message || '');
    await load();
    if (onLedgerChanged) onLedgerChanged();
  };

  const run = async (key, fn) => {
    setBusy(key);
    setError('');
    setSuccess('');
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e, 'Something went wrong'));
    } finally {
      setBusy('');
    }
  };

  const lines = useMemo(() => ws?.lines || [], [ws]);
  const unmatched = useMemo(() => lines.filter((l) => l.status === 'unmatched'), [lines]);
  const matched = useMemo(() => lines.filter((l) => l.status === 'matched'), [lines]);
  const excluded = useMemo(() => lines.filter((l) => l.status === 'excluded'), [lines]);
  const suggestionByLine = useMemo(() => new Map((ws?.suggestions || []).map((s) => [s.lineId, s])), [ws]);
  const bookOnly = useMemo(() => ws?.bookOnly || [], [ws]);
  const s = ws?.summary;

  // ── actions ──
  const doImport = () => run('import', async () => {
    const fd = new FormData();
    fd.append('file', importDlg.file);
    fd.append('accountId', accountId);
    try {
      const res = await api.post('/finance/bank-statements/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setImportDlg((p) => ({ ...p, result: { ok: true, message: res.data?.message, ...res.data?.data } }));
      await afterChange(res.data?.message);
    } catch (e) {
      setImportDlg((p) => ({ ...p, result: { ok: false, message: errMsg(e, 'Import failed'), ...(e?.response?.data?.data || {}) } }));
    }
  });

  const doAutoMatch = () => run('auto', async () => {
    const res = await api.post('/finance/bank-statements/auto-match', { accountId, asOfDate });
    await afterChange(res.data?.message);
  });

  const acceptSuggestion = (sug) => run(`accept-${sug.lineId}`, async () => {
    await api.post(`/finance/bank-statements/lines/${sug.lineId}/match`, { txns: [sug.txn], matchType: sug.strength === 'strong' ? 'auto' : 'manual' });
    await afterChange('Matched — ledger line cleared with the bank date');
  });

  const acceptAllAmount = () => run('accept-all', async () => {
    const list = (ws?.suggestions || []).filter((x) => x.strength === 'amount');
    let ok = 0;
    const failed = [];
    for (const sug of list) {
      try {
        await api.post(`/finance/bank-statements/lines/${sug.lineId}/match`, { txns: [sug.txn] });
        ok += 1;
      } catch (e) {
        failed.push(errMsg(e, 'failed'));
      }
    }
    await afterChange(`${ok} suggestion(s) accepted${failed.length ? `, ${failed.length} failed: ${failed[0]}` : ''}`);
  });

  const doMatch = () => run('match', async () => {
    const txns = bookOnly.filter((t) => matchDlg.selected.has(String(t._id)));
    await api.post(`/finance/bank-statements/lines/${matchDlg.line._id}/match`, { txns });
    setMatchDlg({ open: false, line: null, selected: new Set(), search: '' });
    await afterChange('Matched — ledger line(s) cleared with the bank date');
  });

  const doUnmatch = (line) => run(`unmatch-${line._id}`, async () => {
    if (!window.confirm('Unmatch this bank row? Its ledger line(s) become uncleared again.')) return;
    const res = await api.post(`/finance/bank-statements/lines/${line._id}/unmatch`);
    await afterChange(res.data?.message);
  });

  const doExclude = () => run('exclude', async () => {
    const res = await api.post(`/finance/bank-statements/lines/${excludeDlg.line._id}/exclude`, { reason: excludeDlg.reason });
    setExcludeDlg({ open: false, line: null, reason: '' });
    await afterChange(res.data?.message);
  });

  const doInclude = (line) => run(`include-${line._id}`, async () => {
    const res = await api.post(`/finance/bank-statements/lines/${line._id}/include`);
    await afterChange(res.data?.message);
  });

  const doVoucher = () => run('voucher', async () => {
    const res = await api.post(`/finance/bank-statements/lines/${voucherDlg.line._id}/voucher`, {
      accountId: voucherDlg.account?._id,
      costCenter: voucherDlg.costCenter || undefined,
      description: voucherDlg.description
    });
    setVoucherDlg({ open: false, line: null, account: null, costCenter: '', description: '' });
    await afterChange(res.data?.message);
  });

  const doDeleteImport = (imp) => run(`del-${imp._id}`, async () => {
    if (!window.confirm(`Remove the import "${imp.fileName}" and its ${imp.rowsImported} row(s)?`)) return;
    const res = await api.delete(`/finance/bank-statements/imports/${imp._id}`);
    await afterChange(res.data?.message);
  });

  // ── voucher dialog lookups ──
  useEffect(() => {
    if (!voucherDlg.open) return undefined;
    const t = setTimeout(async () => {
      try {
        const res = await api.get('/finance/accounts', { params: { search: accountSearch || undefined, limit: 40 } });
        const list = res.data?.data?.accounts || res.data?.accounts || [];
        setAccountOptions(list.filter((a) => String(a._id) !== String(accountId)));
      } catch (_) { setAccountOptions([]); }
    }, 250);
    return () => clearTimeout(t);
  }, [voucherDlg.open, accountSearch, accountId]);

  useEffect(() => {
    if (!voucherDlg.open || costCenters.length) return;
    api.get('/finance/cost-centers').then((res) => setCostCenters(res.data?.data || [])).catch(() => setCostCenters([]));
  }, [voucherDlg.open, costCenters.length]);

  // ── match dialog list ──
  const matchList = useMemo(() => {
    if (!matchDlg.line) return [];
    const dir = lineDir(matchDlg.line);
    const q = matchDlg.search.trim().toLowerCase();
    const amt = lineAmt(matchDlg.line);
    return bookOnly
      .filter((t) => t.type === dir)
      .filter((t) => !q || `${t.vrNo} ${t.reference} ${t.narration} ${t.amount}`.toLowerCase().includes(q))
      .sort((a, b) => (Math.abs(a.amount - amt) - Math.abs(b.amount - amt))
        || (Math.abs(new Date(a.date) - new Date(matchDlg.line.date)) - Math.abs(new Date(b.date) - new Date(matchDlg.line.date))));
  }, [bookOnly, matchDlg.line, matchDlg.search]);
  const matchSelectedTotal = bookOnly
    .filter((t) => matchDlg.selected.has(String(t._id)))
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const matchBalanced = matchDlg.line && Math.abs(matchSelectedTotal - lineAmt(matchDlg.line)) < 0.01;

  const amountSuggestions = (ws?.suggestions || []).filter((x) => x.strength === 'amount').length;

  const ledgerCell = (t) => (
    <>
      <b>{t.vrNo}</b> · {fmtDate(t.date)}
      <Typography variant="caption" color="text.secondary" component="div" noWrap sx={{ maxWidth: 260 }}>
        {[t.reference && t.reference !== '—' ? t.reference : '', t.narration].filter(Boolean).join(' · ')}
      </Typography>
    </>
  );

  return (
    <Accordion expanded={open} onChange={(_, v) => setOpen(v)} variant="outlined" sx={{ mb: 3, '&:before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ width: '100%', pr: 1 }} flexWrap="wrap">
          <Typography fontWeight={700}>Bank Statement Matching</Typography>
          <Typography variant="body2" color="text.secondary">
            Import the bank's statement and match it with the ledger{accountLabel ? ` — ${accountLabel}` : ''}
          </Typography>
          {ws?.lockedThrough && (
            <Chip size="small" color="success" variant="outlined"
              label={`Signed up to ${fmtDate(ws.lockedThrough)} — rows on or before it are locked`} />
          )}
          {s && (
            <>
              <Chip size="small" label={`${s.bankOnlyCount} unmatched bank rows`} color={s.bankOnlyCount ? 'warning' : 'success'} variant="outlined" />
              {s.unexplained !== null && (
                <Chip size="small" label={Math.abs(s.unexplained) < 0.01 ? 'Reconciled' : `Unexplained ${fmtSigned(s.unexplained)}`}
                  color={Math.abs(s.unexplained) < 0.01 ? 'success' : 'error'} />
              )}
            </>
          )}
        </Stack>
      </AccordionSummary>
      <AccordionDetails>
        {!accountId && <Alert severity="info">Select a bank account first.</Alert>}
        {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}
        {success && <Alert severity="success" onClose={() => setSuccess('')} sx={{ mb: 2 }}>{success}</Alert>}

        {accountId && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
            <Button variant="contained" startIcon={<UploadIcon />} onClick={() => setImportDlg({ open: true, file: null, result: null })}>
              Import Statement
            </Button>
            <Tooltip title="Matches bank rows to ledger lines with the same amount AND the same cheque number, reference or voucher. Clears them with the bank date.">
              <span>
                <Button variant="contained" color="success" startIcon={busy === 'auto' ? <CircularProgress size={16} color="inherit" /> : <AutoIcon />}
                  disabled={!!busy || !s?.bankOnlyCount} onClick={doAutoMatch}>
                  Auto-match{s?.strongSuggestions ? ` (${s.strongSuggestions})` : ''}
                </Button>
              </span>
            </Tooltip>
            {amountSuggestions > 0 && (
              <Tooltip title="Same amount only (no cheque/reference to confirm). Check them in the list before accepting all.">
                <span>
                  <Button variant="outlined" color="success" startIcon={busy === 'accept-all' ? <CircularProgress size={16} /> : <AcceptIcon />}
                    disabled={!!busy} onClick={acceptAllAmount}>
                    Accept amount-only suggestions ({amountSuggestions})
                  </Button>
                </span>
              </Tooltip>
            )}
            <Button variant="text" startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />} disabled={loading} onClick={load}>Refresh</Button>
            <Box sx={{ flex: 1 }} />
            <Button variant="text" startIcon={<DownloadIcon />} href={TEMPLATE_HREF} download>Sample Excel</Button>
          </Stack>
        )}

        {loading && !ws && <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={28} /></Box>}

        {ws && s && (
          <>
            <Grid container spacing={1.5} sx={{ mb: 2 }}>
              <Grid item xs={12} sm={6} md={2}>
                <SummaryItem label="Book balance (ledger)" value={fmtSigned(s.bookBalance)} hint={`as of ${fmtDate(ws.asOfDate)}`} />
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <SummaryItem label="− Ledger receipts not in bank" value={fmt(s.bookOnlyDr)} hint={`${bookOnly.filter((t) => t.type === 'Dr').length} item(s)`} />
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <SummaryItem label="+ Ledger payments not in bank" value={fmt(s.bookOnlyCr)} hint={`${bookOnly.filter((t) => t.type === 'Cr').length} item(s)`} />
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <SummaryItem label="+ In bank, not in ledger (net)" value={fmtSigned(s.bankOnlyIn - s.bankOnlyOut)} hint={`in ${fmt(s.bankOnlyIn)} · out ${fmt(s.bankOnlyOut)}`} />
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <SummaryItem label="= Bank balance should be" value={fmtSigned(s.expectedStatement)} />
              </Grid>
              <Grid item xs={12} sm={6} md={2}>
                <SummaryItem
                  strong
                  label={s.statementBalance === null ? 'Bank statement balance' : `Bank statement balance (${fmtDate(s.statementBalanceDate)})`}
                  value={s.statementBalance === null ? 'No balance' : fmtSigned(s.statementBalance)}
                  hint={s.unexplained === null ? 'Import a statement with a Balance column' : (Math.abs(s.unexplained) < 0.01 ? 'Matches — reconciled' : `Unexplained difference ${fmtSigned(s.unexplained)}`)}
                  color={s.unexplained === null ? undefined : (Math.abs(s.unexplained) < 0.01 ? 'success.main' : 'error.main')}
                />
              </Grid>
            </Grid>
            {s.staleRematched > 0 && (
              <Alert severity="info" sx={{ mb: 2 }}>
                {s.staleRematched} matched row(s) went back to unmatched because their ledger line was un-cleared on the reconciliation screen.
              </Alert>
            )}

            <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: 1, borderColor: 'divider', mb: 1 }} variant="scrollable">
              <Tab value="unmatched" label={`In bank, not matched (${unmatched.length})`} />
              <Tab value="book" label={`In ledger, not in bank (${bookOnly.length})`} />
              <Tab value="matched" label={`Matched (${matched.length})`} />
              <Tab value="excluded" label={`Excluded (${excluded.length})`} />
              <Tab value="imports" label={`Imports (${ws.imports.length})`} />
            </Tabs>

            {tab === 'unmatched' && (
              <TableContainer sx={{ maxHeight: 520 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Bank date</TableCell>
                      <TableCell>Description</TableCell>
                      <TableCell>Cheque / Ref</TableCell>
                      <TableCell align="right">Out (Dr)</TableCell>
                      <TableCell align="right">In (Cr)</TableCell>
                      <TableCell>Suggested ledger line</TableCell>
                      <TableCell align="right">Actions</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {unmatched.length === 0 && (
                      <TableRow><TableCell colSpan={7} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                        {lines.length ? 'Every bank row up to the As of Date is matched or excluded.' : 'No statement imported for this account up to the As of Date.'}
                      </TableCell></TableRow>
                    )}
                    {unmatched.map((l) => {
                      const sug = suggestionByLine.get(String(l._id));
                      return (
                        <TableRow key={l._id} hover>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(l.date)}</TableCell>
                          <TableCell sx={{ maxWidth: 280 }}>
                            <Typography variant="body2" noWrap title={l.description}>{l.description || '—'}</Typography>
                            {l.voucher && (
                              <Chip size="small" sx={{ mt: 0.5 }} component={RouterLink} clickable to={`/finance/vouchers/${l.voucher._id}`}
                                label={`${l.voucher.entryNumber} · ${l.voucher.status}`} color={l.voucher.status === 'posted' ? 'success' : 'default'} />
                            )}
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{[l.chequeNo, l.reference].filter(Boolean).join(' · ') || '—'}</TableCell>
                          <TableCell align="right">{l.debit ? fmt(l.debit) : ''}</TableCell>
                          <TableCell align="right">{l.credit ? fmt(l.credit) : ''}</TableCell>
                          <TableCell>
                            {sug ? (
                              <Stack direction="row" spacing={1} alignItems="center">
                                <Box>{ledgerCell(sug.txn)}</Box>
                                <Chip size="small" label={sug.strength === 'strong' ? 'cheque/ref' : 'amount only'}
                                  color={sug.strength === 'strong' ? 'success' : 'warning'} variant="outlined" />
                                <Button size="small" variant="outlined" color="success" disabled={!!busy}
                                  onClick={() => acceptSuggestion({ ...sug, lineId: String(l._id) })}>
                                  {busy === `accept-${l._id}` ? <CircularProgress size={14} /> : 'Accept'}
                                </Button>
                              </Stack>
                            ) : <Typography variant="caption" color="text.secondary">—</Typography>}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            <Tooltip title="Match with ledger line(s)">
                              <IconButton size="small" color="primary" disabled={!!busy}
                                onClick={() => setMatchDlg({ open: true, line: l, selected: new Set(), search: '' })}><MatchIcon fontSize="small" /></IconButton>
                            </Tooltip>
                            <Tooltip title={l.credit > 0 ? 'Make a draft BRV (e.g. profit credited)' : 'Make a draft BPV (e.g. bank charges, tax)'}>
                              <IconButton size="small" disabled={!!busy}
                                onClick={() => setVoucherDlg({ open: true, line: l, account: null, costCenter: '', description: l.description || '' })}><VoucherIcon fontSize="small" /></IconButton>
                            </Tooltip>
                            <Tooltip title="Exclude (needs no ledger entry)">
                              <IconButton size="small" disabled={!!busy}
                                onClick={() => setExcludeDlg({ open: true, line: l, reason: '' })}><ExcludeIcon fontSize="small" /></IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {tab === 'book' && (
              <>
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
                  Uncleared ledger lines up to the As of Date (same as Unpresented below): cheques issued but not yet presented, deposits not yet credited.
                </Typography>
                <TableContainer sx={{ maxHeight: 520 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell>Voucher</TableCell>
                        <TableCell>Date</TableCell>
                        <TableCell>Reference</TableCell>
                        <TableCell>Narration</TableCell>
                        <TableCell align="right">Receipt (Dr)</TableCell>
                        <TableCell align="right">Payment (Cr)</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {bookOnly.length === 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 3, color: 'text.secondary' }}>No uncleared ledger lines.</TableCell></TableRow>}
                      {bookOnly.map((t) => (
                        <TableRow key={t._id} hover>
                          <TableCell>{t.vrNo}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(t.date)}</TableCell>
                          <TableCell>{t.reference}</TableCell>
                          <TableCell sx={{ maxWidth: 320 }}><Typography variant="body2" noWrap title={t.narration}>{t.narration}</Typography></TableCell>
                          <TableCell align="right">{t.type === 'Dr' ? fmt(t.amount) : ''}</TableCell>
                          <TableCell align="right">{t.type === 'Cr' ? fmt(t.amount) : ''}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </>
            )}

            {tab === 'matched' && (
              <TableContainer sx={{ maxHeight: 520 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Bank date</TableCell>
                      <TableCell>Description</TableCell>
                      <TableCell align="right">Out (Dr)</TableCell>
                      <TableCell align="right">In (Cr)</TableCell>
                      <TableCell>Matched ledger line(s)</TableCell>
                      <TableCell>How</TableCell>
                      <TableCell align="right" />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {matched.length === 0 && <TableRow><TableCell colSpan={7} align="center" sx={{ py: 3, color: 'text.secondary' }}>Nothing matched yet.</TableCell></TableRow>}
                    {matched.map((l) => (
                      <TableRow key={l._id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(l.date)}</TableCell>
                        <TableCell sx={{ maxWidth: 260 }}><Typography variant="body2" noWrap title={l.description}>{l.description}</Typography></TableCell>
                        <TableCell align="right">{l.debit ? fmt(l.debit) : ''}</TableCell>
                        <TableCell align="right">{l.credit ? fmt(l.credit) : ''}</TableCell>
                        <TableCell>{(l.matches || []).map((m) => <Box key={m.glId}>{ledgerCell(m)}</Box>)}</TableCell>
                        <TableCell><Chip size="small" label={l.matchType === 'auto' ? 'Auto' : 'Manual'} variant="outlined" /></TableCell>
                        <TableCell align="right">
                          <Tooltip title="Unmatch (un-clears the ledger line)">
                            <span>
                              <IconButton size="small" color="warning" disabled={!!busy} onClick={() => doUnmatch(l)}>
                                {busy === `unmatch-${l._id}` ? <CircularProgress size={16} /> : <UnmatchIcon fontSize="small" />}
                              </IconButton>
                            </span>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {tab === 'excluded' && (
              <TableContainer sx={{ maxHeight: 520 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Bank date</TableCell>
                      <TableCell>Description</TableCell>
                      <TableCell align="right">Out (Dr)</TableCell>
                      <TableCell align="right">In (Cr)</TableCell>
                      <TableCell>Reason</TableCell>
                      <TableCell align="right" />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {excluded.length === 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 3, color: 'text.secondary' }}>No excluded rows.</TableCell></TableRow>}
                    {excluded.map((l) => (
                      <TableRow key={l._id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(l.date)}</TableCell>
                        <TableCell>{l.description}</TableCell>
                        <TableCell align="right">{l.debit ? fmt(l.debit) : ''}</TableCell>
                        <TableCell align="right">{l.credit ? fmt(l.credit) : ''}</TableCell>
                        <TableCell>{l.excludedReason}</TableCell>
                        <TableCell align="right">
                          <Tooltip title="Put back to unmatched">
                            <IconButton size="small" disabled={!!busy} onClick={() => doInclude(l)}><UndoIcon fontSize="small" /></IconButton>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}

            {tab === 'imports' && (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>File</TableCell>
                      <TableCell>Period</TableCell>
                      <TableCell align="right">Rows</TableCell>
                      <TableCell align="right">Already imported</TableCell>
                      <TableCell align="right">Balance breaks</TableCell>
                      <TableCell align="right">Closing balance</TableCell>
                      <TableCell>Imported</TableCell>
                      <TableCell align="right" />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {ws.imports.length === 0 && <TableRow><TableCell colSpan={8} align="center" sx={{ py: 3, color: 'text.secondary' }}>No statements imported for this account.</TableCell></TableRow>}
                    {ws.imports.map((imp) => (
                      <TableRow key={imp._id} hover>
                        <TableCell>{imp.fileName}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(imp.fromDate)} – {fmtDate(imp.toDate)}</TableCell>
                        <TableCell align="right">{imp.rowsImported}</TableCell>
                        <TableCell align="right">{imp.duplicatesSkipped}</TableCell>
                        <TableCell align="right">{imp.balanceBreaks ? <Chip size="small" color="error" label={imp.balanceBreaks} /> : 0}</TableCell>
                        <TableCell align="right">{imp.closingBalance === null || imp.closingBalance === undefined ? '—' : fmtSigned(imp.closingBalance)}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {[imp.importedBy?.firstName, imp.importedBy?.lastName].filter(Boolean).join(' ')} · {new Date(imp.createdAt).toLocaleString('en-GB')}
                        </TableCell>
                        <TableCell align="right">
                          <Tooltip title="Remove this import (only if none of its rows is matched or has a voucher)">
                            <IconButton size="small" color="error" disabled={!!busy} onClick={() => doDeleteImport(imp)}><DeleteIcon fontSize="small" /></IconButton>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </>
        )}
      </AccordionDetails>

      {/* Import dialog */}
      <Dialog open={importDlg.open} onClose={() => busy !== 'import' && setImportDlg({ open: false, file: null, result: null })} maxWidth="sm" fullWidth>
        <DialogTitle>Import Bank Statement{accountLabel ? ` — ${accountLabel}` : ''}</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2 }}>
            Excel or CSV with a header row containing <b>Date</b>, <b>Debit</b> (money out), <b>Credit</b> (money in) and ideally
            <b> Balance</b>, <b>Cheque No</b> and <b>Reference</b>. Dates are read day first (05/12/2026 = 5 Dec).
            Rows already imported are skipped, so overlapping statements are safe. PKR only.
          </Alert>
          <Button variant="outlined" component="label" startIcon={<UploadIcon />}>
            {importDlg.file ? importDlg.file.name : 'Choose file'}
            <input hidden type="file" accept=".xlsx,.xls,.csv"
              onChange={(e) => setImportDlg((p) => ({ ...p, file: e.target.files?.[0] || null, result: null }))} />
          </Button>
          {importDlg.result && (
            <Alert severity={importDlg.result.ok ? ((importDlg.result.balanceBreaks || []).length ? 'warning' : 'success') : 'error'} sx={{ mt: 2 }}>
              <div>{importDlg.result.message}</div>
              {(importDlg.result.balanceBreaks || []).slice(0, 8).map((b) => (
                <div key={`b${b.rowNo}`}>Row {b.rowNo}: balance should be {fmtSigned(b.expected)}, file says {fmtSigned(b.balance)}</div>
              ))}
              {(importDlg.result.invalid || []).slice(0, 8).map((x) => <div key={`i${x.rowNo}`}>Row {x.rowNo}: {x.reason}</div>)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImportDlg({ open: false, file: null, result: null })} disabled={busy === 'import'}>Close</Button>
          <Button variant="contained" onClick={doImport} disabled={!importDlg.file || busy === 'import' || importDlg.result?.ok}
            startIcon={busy === 'import' ? <CircularProgress size={16} color="inherit" /> : <UploadIcon />}>Import</Button>
        </DialogActions>
      </Dialog>

      {/* Manual match dialog */}
      <Dialog open={matchDlg.open} onClose={() => busy !== 'match' && setMatchDlg({ open: false, line: null, selected: new Set(), search: '' })} maxWidth="md" fullWidth>
        <DialogTitle>Match bank row with ledger line(s)</DialogTitle>
        <DialogContent>
          {matchDlg.line && (
            <>
              <Paper variant="outlined" sx={{ p: 1.5, mb: 2, bgcolor: 'grey.50' }}>
                <Typography variant="body2">
                  <b>{fmtDate(matchDlg.line.date)}</b> · {matchDlg.line.description || '—'}
                  {matchDlg.line.chequeNo ? ` · Chq ${matchDlg.line.chequeNo}` : ''}
                </Typography>
                <Typography variant="body2" fontWeight={700}>
                  {matchDlg.line.credit > 0 ? 'Money in' : 'Money out'}: {fmt(lineAmt(matchDlg.line))} —
                  matches ledger {matchDlg.line.credit > 0 ? 'receipts (Dr)' : 'payments (Cr)'}
                </Typography>
              </Paper>
              <TextField size="small" fullWidth placeholder="Search voucher no, reference, narration or amount" sx={{ mb: 1 }}
                value={matchDlg.search} onChange={(e) => setMatchDlg((p) => ({ ...p, search: e.target.value }))} />
              <TableContainer sx={{ maxHeight: 380 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell padding="checkbox" />
                      <TableCell>Voucher</TableCell>
                      <TableCell>Date</TableCell>
                      <TableCell>Reference / Narration</TableCell>
                      <TableCell align="right">Amount</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {matchList.length === 0 && <TableRow><TableCell colSpan={5} align="center" sx={{ py: 3, color: 'text.secondary' }}>No uncleared ledger line on this side.</TableCell></TableRow>}
                    {matchList.slice(0, 300).map((t) => {
                      const id = String(t._id);
                      const checked = matchDlg.selected.has(id);
                      return (
                        <TableRow key={id} hover selected={checked} sx={{ cursor: 'pointer' }}
                          onClick={() => setMatchDlg((p) => {
                            const next = new Set(p.selected);
                            if (next.has(id)) next.delete(id); else next.add(id);
                            return { ...p, selected: next };
                          })}>
                          <TableCell padding="checkbox"><Checkbox size="small" checked={checked} /></TableCell>
                          <TableCell>{t.vrNo}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(t.date)}</TableCell>
                          <TableCell sx={{ maxWidth: 340 }}>
                            <Typography variant="body2" noWrap title={`${t.reference} ${t.narration}`}>{[t.reference !== '—' ? t.reference : '', t.narration].filter(Boolean).join(' · ')}</Typography>
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: Math.abs(t.amount - lineAmt(matchDlg.line)) < 0.01 ? 700 : 400 }}>{fmt(t.amount)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
              <Typography variant="body2" sx={{ mt: 1 }} color={matchBalanced ? 'success.main' : 'text.secondary'} fontWeight={600}>
                Selected {matchDlg.selected.size} · total {fmt(matchSelectedTotal)} of {fmt(lineAmt(matchDlg.line))}
                {matchDlg.selected.size > 0 && !matchBalanced ? ` — difference ${fmt(lineAmt(matchDlg.line) - matchSelectedTotal)}` : ''}
              </Typography>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMatchDlg({ open: false, line: null, selected: new Set(), search: '' })} disabled={busy === 'match'}>Cancel</Button>
          <Button variant="contained" color="success" disabled={!matchBalanced || busy === 'match'} onClick={doMatch}
            startIcon={busy === 'match' ? <CircularProgress size={16} color="inherit" /> : <MatchIcon />}>Match &amp; clear</Button>
        </DialogActions>
      </Dialog>

      {/* Exclude dialog */}
      <Dialog open={excludeDlg.open} onClose={() => setExcludeDlg({ open: false, line: null, reason: '' })} maxWidth="xs" fullWidth>
        <DialogTitle>Exclude bank row</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            Use only for a bank row that needs no ledger entry, e.g. a wrong debit and its reversal by the bank. It stays on the record with your reason.
          </Typography>
          <TextField autoFocus fullWidth multiline minRows={2} label="Reason" value={excludeDlg.reason}
            onChange={(e) => setExcludeDlg((p) => ({ ...p, reason: e.target.value }))} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setExcludeDlg({ open: false, line: null, reason: '' })}>Cancel</Button>
          <Button variant="contained" color="warning" disabled={excludeDlg.reason.trim().length < 3 || busy === 'exclude'} onClick={doExclude}>Exclude</Button>
        </DialogActions>
      </Dialog>

      {/* Voucher dialog */}
      <Dialog open={voucherDlg.open} onClose={() => busy !== 'voucher' && setVoucherDlg({ open: false, line: null, account: null, costCenter: '', description: '' })} maxWidth="sm" fullWidth>
        <DialogTitle>{voucherDlg.line?.credit > 0 ? 'Draft BRV for this bank receipt' : 'Draft BPV for this bank debit'}</DialogTitle>
        <DialogContent>
          {voucherDlg.line && (
            <>
              <Alert severity="info" sx={{ mb: 2 }}>
                {fmtDate(voucherDlg.line.date)} · {voucherDlg.line.credit > 0 ? 'Money in' : 'Money out'} {fmt(lineAmt(voucherDlg.line))}.
                {' '}{voucherDlg.line.credit > 0 ? 'Dr bank, Cr the account below.' : 'Dr the account below, Cr bank.'}
                {' '}The voucher is saved as <b>draft</b> and goes through the usual approvals in Vouchers; once posted, Auto-match matches it to this row.
              </Alert>
              <Autocomplete
                options={accountOptions}
                value={voucherDlg.account}
                onChange={(_, v) => setVoucherDlg((p) => ({ ...p, account: v }))}
                onInputChange={(_, v, reason) => { if (reason === 'input') setAccountSearch(v); }}
                getOptionLabel={(a) => (a ? `${a.accountNumber || ''} — ${a.name}` : '')}
                isOptionEqualToValue={(a, b) => String(a._id) === String(b._id)}
                filterOptions={(x) => x}
                renderInput={(params) => (
                  <TextField {...params} label={voucherDlg.line.credit > 0 ? 'Income account (e.g. Profit on bank deposit)' : 'Expense account (e.g. Bank charges)'} size="small" />
                )}
                sx={{ mb: 2 }}
              />
              <TextField select fullWidth size="small" label="Cost center" value={voucherDlg.costCenter} sx={{ mb: 2 }}
                onChange={(e) => setVoucherDlg((p) => ({ ...p, costCenter: e.target.value }))}>
                <MenuItem value=""><em>None</em></MenuItem>
                {costCenters.map((c) => <MenuItem key={c._id} value={c._id}>{c.code ? `${c.code} — ` : ''}{c.name}</MenuItem>)}
              </TextField>
              <TextField fullWidth size="small" label="Narration" value={voucherDlg.description}
                onChange={(e) => setVoucherDlg((p) => ({ ...p, description: e.target.value }))} />
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setVoucherDlg({ open: false, line: null, account: null, costCenter: '', description: '' })} disabled={busy === 'voucher'}>Cancel</Button>
          <Button variant="contained" disabled={!voucherDlg.account || busy === 'voucher'} onClick={doVoucher}
            startIcon={busy === 'voucher' ? <CircularProgress size={16} color="inherit" /> : <VoucherIcon />}>Create draft voucher</Button>
        </DialogActions>
      </Dialog>
    </Accordion>
  );
}
