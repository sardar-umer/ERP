import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Box, Typography, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Button, Chip,
  CircularProgress, Alert, Stack, TextField, Dialog, DialogTitle, DialogContent, DialogActions,
  Accordion, AccordionSummary, AccordionDetails, Autocomplete, IconButton, Tooltip
} from '@mui/material';
import {
  ExpandMore as ExpandMoreIcon,
  NoteAdd as PrepareIcon,
  Refresh as RefreshIcon,
  Send as SubmitIcon,
  Draw as SignIcon,
  Undo as ReturnIcon,
  Print as PrintIcon,
  LockOpen as ReopenIcon,
  Close as CloseIcon,
  Lock as LockIcon,
  OpenInNew as OpenIcon
} from '@mui/icons-material';
import { useLocation } from 'react-router-dom';
import api from '../../services/api';
import { printTovusElement } from '../../utils/tovusPrintBrand';

const fmt = (n) => Number(Math.abs(n || 0)).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtSigned = (n) => (n === null || n === undefined ? '—' : `${Number(n) < 0 ? '-' : ''}${fmt(n)}`);
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const nameOf = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || '' : '');
const errMsg = (e, fallback) => e?.response?.data?.message || e?.message || fallback;
const baseUploadsUrl = (api.defaults.baseURL || '').replace(/\/api\/?$/, '');
const sigSrc = (path) => (!path ? '' : (/^https?:/i.test(path) ? path : `${baseUploadsUrl}${path.startsWith('/') ? '' : '/'}${path}`));

const STATUS = {
  draft: { label: 'Draft', color: 'default' },
  pending_authority: { label: 'Waiting for signatures', color: 'warning' },
  approved: { label: 'Signed & locked', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'default' }
};

const cellSx = { py: 0.5 };

/** The printable statement (snapshot figures, schedules and signatures). */
const StatementDocument = React.forwardRef(({ doc }, ref) => {
  const approvals = (doc.financeAuthorityApprovals || []).filter((a) => a.decision !== 'rejected');
  const approvalOf = (key) => approvals.find((a) => a.authorityKey === key);
  const reconciled = doc.difference !== null && Math.abs(doc.difference) < 0.01;
  const receipts = (doc.bookOnly || []).filter((t) => t.type === 'Dr');
  const payments = (doc.bookOnly || []).filter((t) => t.type === 'Cr');
  const bankIn = (doc.bankOnly || []).filter((l) => l.credit > 0);
  const bankOut = (doc.bankOnly || []).filter((l) => l.debit > 0);

  const row = (label, value, opts = {}) => (
    <TableRow>
      <TableCell sx={{ ...cellSx, pl: opts.indent ? 3 : 1, fontWeight: opts.bold ? 700 : 400 }}>{label}</TableCell>
      <TableCell align="right" sx={{ ...cellSx, fontWeight: opts.bold ? 700 : 400, color: opts.color }}>{value}</TableCell>
    </TableRow>
  );

  const schedule = (title, items, cols) => (items.length > 0 && (
    <Box sx={{ mt: 2, breakInside: 'avoid' }}>
      <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>{title} ({items.length})</Typography>
      <Table size="small" sx={{ '& td, & th': { py: 0.4, fontSize: 12 } }}>
        <TableHead>
          <TableRow sx={{ bgcolor: 'grey.100' }}>{cols.map((c) => <TableCell key={c.h} align={c.right ? 'right' : 'left'} sx={{ fontWeight: 700 }}>{c.h}</TableCell>)}</TableRow>
        </TableHead>
        <TableBody>
          {items.map((it, i) => (
            <TableRow key={i}>{cols.map((c) => <TableCell key={c.h} align={c.right ? 'right' : 'left'}>{c.v(it)}</TableCell>)}</TableRow>
          ))}
          <TableRow>
            <TableCell colSpan={cols.length - 1} sx={{ fontWeight: 700 }}>Total</TableCell>
            <TableCell align="right" sx={{ fontWeight: 700 }}>{fmt(items.reduce((s, it) => s + (cols[cols.length - 1].n(it) || 0), 0))}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </Box>
  ));

  const bookCols = [
    { h: 'Voucher', v: (t) => t.vrNo },
    { h: 'Date', v: (t) => fmtDate(t.date) },
    { h: 'Cheque / Ref', v: (t) => (t.reference && t.reference !== '—' ? t.reference : '') },
    { h: 'Narration', v: (t) => t.narration },
    { h: 'Amount', right: true, v: (t) => fmt(t.amount), n: (t) => t.amount }
  ];
  const bankCols = (side) => [
    { h: 'Bank date', v: (l) => fmtDate(l.date) },
    { h: 'Cheque / Ref', v: (l) => [l.chequeNo, l.reference].filter(Boolean).join(' · ') },
    { h: 'Description', v: (l) => l.description },
    { h: 'Amount', right: true, v: (l) => fmt(side === 'in' ? l.credit : l.debit), n: (l) => (side === 'in' ? l.credit : l.debit) }
  ];

  const signBox = (label, user, at, extra) => (
    <Box sx={{ flex: 1, textAlign: 'center', px: 1 }}>
      <Box sx={{ height: 52, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
        {user?.digitalSignature && at ? <img src={sigSrc(user.digitalSignature)} alt="" style={{ maxHeight: 50, maxWidth: 160 }} /> : null}
      </Box>
      <Box sx={{ borderTop: '1px solid #555', pt: 0.5 }}>
        <Typography variant="body2" fontWeight={700}>{label}</Typography>
        <Typography variant="caption" component="div">{nameOf(user) || '—'}</Typography>
        <Typography variant="caption" component="div" color="text.secondary">
          {at ? `${extra || 'Signed digitally'} ${fmtDateTime(at)}` : 'Not signed'}
        </Typography>
      </Box>
    </Box>
  );

  return (
    <Box ref={ref} sx={{ bgcolor: 'background.paper', p: 1 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" sx={{ mb: 1.5 }}>
        <Box>
          <Typography variant="h6" fontWeight={700}>Bank Reconciliation Statement</Typography>
          <Typography variant="body2">{doc.accountNumber} — {doc.accountName}</Typography>
          <Typography variant="body2">As of <b>{fmtDate(doc.asOfDate)}</b></Typography>
        </Box>
        <Box sx={{ textAlign: 'right' }}>
          <Typography variant="body2"><b>{doc.number}</b></Typography>
          <Typography variant="caption" component="div">Figures taken {fmtDateTime(doc.snapshotAt)}</Typography>
          <Chip size="small" sx={{ mt: 0.5 }} label={STATUS[doc.workflowStatus]?.label} color={STATUS[doc.workflowStatus]?.color} />
        </Box>
      </Stack>

      <Table size="small" sx={{ mb: 1, '& td': { fontSize: 13 } }}>
        <TableBody>
          {row('Balance as per books (bank ledger)', fmtSigned(doc.bookBalance), { bold: true })}
          {row(`Less: receipts in books not yet credited by the bank (${receipts.length})`, `(${fmt(doc.bookOnlyDr)})`, { indent: true })}
          {row(`Add: payments in books not yet presented — cheques issued (${payments.length})`, fmt(doc.bookOnlyCr), { indent: true })}
          {row(`Add: credits in the bank not yet in books (${bankIn.length})`, fmt(doc.bankOnlyIn), { indent: true })}
          {row(`Less: debits in the bank not yet in books (${bankOut.length})`, `(${fmt(doc.bankOnlyOut)})`, { indent: true })}
          {row('Balance as per bank (worked out)', fmtSigned(doc.expectedStatement), { bold: true })}
          {row(
            `Balance as per bank statement${doc.statementBalanceSource === 'import' ? ` (imported, ${fmtDate(doc.statementBalanceDate)})` : doc.statementBalanceSource === 'manual' ? ' (entered)' : ''}`,
            fmtSigned(doc.statementBalance), { bold: true }
          )}
          {row('Difference', doc.difference === null ? '—' : (reconciled ? 'Nil — reconciled' : fmtSigned(doc.difference)), {
            bold: true, color: doc.difference === null ? undefined : (reconciled ? 'success.main' : 'error.main')
          })}
        </TableBody>
      </Table>
      {!reconciled && doc.differenceExplanation && (
        <Alert severity="warning" sx={{ mb: 1 }}><b>Difference explained by preparer:</b> {doc.differenceExplanation}</Alert>
      )}
      {doc.notes && <Typography variant="body2" sx={{ mb: 1 }}><b>Notes:</b> {doc.notes}</Typography>}
      <Typography variant="caption" color="text.secondary" component="div">
        {doc.matchedCount || 0} bank statement row(s) matched to the ledger up to this date. Excluded bank rows: {(doc.excluded || []).length}.
      </Typography>

      {schedule('Receipts in books not yet credited by the bank', receipts, bookCols)}
      {schedule('Cheques issued / payments not yet presented', payments, bookCols)}
      {schedule('Credits in the bank not yet in books', bankIn, bankCols('in'))}
      {schedule('Debits in the bank not yet in books', bankOut, bankCols('out'))}
      {(doc.excluded || []).length > 0 && (
        <Box sx={{ mt: 2, breakInside: 'avoid' }}>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>Bank rows excluded (no ledger entry needed) ({doc.excluded.length})</Typography>
          <Table size="small" sx={{ '& td, & th': { py: 0.4, fontSize: 12 } }}>
            <TableHead><TableRow sx={{ bgcolor: 'grey.100' }}>
              <TableCell sx={{ fontWeight: 700 }}>Bank date</TableCell><TableCell sx={{ fontWeight: 700 }}>Description</TableCell>
              <TableCell sx={{ fontWeight: 700 }}>Reason</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>Out</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>In</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {doc.excluded.map((l, i) => (
                <TableRow key={i}>
                  <TableCell>{fmtDate(l.date)}</TableCell><TableCell>{l.description}</TableCell><TableCell>{l.reason}</TableCell>
                  <TableCell align="right">{l.debit ? fmt(l.debit) : ''}</TableCell><TableCell align="right">{l.credit ? fmt(l.credit) : ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}

      <Stack direction="row" spacing={2} sx={{ mt: 4, breakInside: 'avoid' }}>
        {signBox('Prepared by', doc.submittedBy, doc.submittedAt, 'Submitted')}
        {signBox('Sr Manager Accounts', approvalOf('accountsManagerUser')?.approver || doc.financeApprovalAuthorities?.accountsManagerUser, approvalOf('accountsManagerUser')?.approvedAt)}
        {signBox('GM Finance', approvalOf('financeControllerUser')?.approver || doc.financeApprovalAuthorities?.financeControllerUser, approvalOf('financeControllerUser')?.approvedAt)}
      </Stack>
    </Box>
  );
});

/**
 * Bank Reconciliation Statements (Phase 2): prepare a statement from the matching figures, get it signed by
 * Sr Manager Accounts and GM Finance, then it is locked and can be printed.
 */
export default function BankRecStatements({ accountId, accountLabel, asOfDate, generation }) {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState([]);
  const [lockedThrough, setLockedThrough] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState('');
  const [prepareDlg, setPrepareDlg] = useState({ open: false, statementBalance: '', notes: '' });
  const [doc, setDoc] = useState(null);
  const [docError, setDocError] = useState('');
  const [submitDlg, setSubmitDlg] = useState({ open: false, gm: null, explanation: '', statementBalance: '' });
  const [gmOptions, setGmOptions] = useState([]);
  const [returnDlg, setReturnDlg] = useState({ open: false, note: '' });
  const [reopenDlg, setReopenDlg] = useState({ open: false, reason: '' });
  const [comments, setComments] = useState('');
  const printRef = useRef(null);

  const loadList = useCallback(async () => {
    if (!accountId) return;
    setLoading(true);
    try {
      const res = await api.get('/finance/bank-reconciliations', { params: { accountId, _t: Date.now() } });
      setList(res.data?.data?.list || []);
      setLockedThrough(res.data?.data?.lockedThrough || null);
    } catch (e) {
      setError(errMsg(e, 'Could not load reconciliation statements'));
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => { if (open) loadList(); }, [open, generation, accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (accountId) loadList(); }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const openDoc = useCallback(async (id) => {
    setDocError('');
    try {
      const res = await api.get(`/finance/bank-reconciliations/${id}`);
      setDoc(res.data?.data || null);
    } catch (e) {
      setError(errMsg(e, 'Could not open the statement'));
    }
  }, []);

  // Opened from Finance → Approvals: /finance/bank-reconciliation?statement=<id>
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('statement');
    if (id) { setOpen(true); openDoc(id); }
  }, [location.search, openDoc]);

  const run = async (key, fn, { inDoc = false } = {}) => {
    setBusy(key);
    setError('');
    setDocError('');
    setSuccess('');
    try {
      await fn();
    } catch (e) {
      (inDoc ? setDocError : setError)(errMsg(e, 'Something went wrong'));
    } finally {
      setBusy('');
    }
  };

  const prepare = () => run('prepare', async () => {
    const res = await api.post('/finance/bank-reconciliations', {
      accountId,
      asOfDate,
      statementBalance: prepareDlg.statementBalance === '' ? undefined : Number(String(prepareDlg.statementBalance).replace(/,/g, '')),
      notes: prepareDlg.notes
    });
    setPrepareDlg({ open: false, statementBalance: '', notes: '' });
    setSuccess(res.data?.message);
    setDoc(res.data?.data || null);
    await loadList();
  });

  const refreshDoc = () => run('refresh', async () => {
    const res = await api.post(`/finance/bank-reconciliations/${doc._id}/refresh`, {});
    setDoc(res.data?.data || null);
    await loadList();
  }, { inDoc: true });

  const submit = () => run('submit', async () => {
    const res = await api.post(`/finance/bank-reconciliations/${doc._id}/submit`, {
      financeControllerUser: submitDlg.gm?._id,
      differenceExplanation: submitDlg.explanation,
      statementBalance: submitDlg.statementBalance === '' ? undefined : Number(String(submitDlg.statementBalance).replace(/,/g, ''))
    });
    setSubmitDlg({ open: false, gm: null, explanation: '', statementBalance: '' });
    setDoc(res.data?.data || null);
    setSuccess(res.data?.message);
    await loadList();
  }, { inDoc: true });

  const sign = () => run('sign', async () => {
    const res = await api.put(`/finance/bank-reconciliations/${doc._id}/finance-approve`, { comments });
    setComments('');
    setSuccess(res.data?.message);
    await openDoc(doc._id);
    await loadList();
  }, { inDoc: true });

  const giveBack = () => run('return', async () => {
    const res = await api.put(`/finance/bank-reconciliations/${doc._id}/finance-reject`, { comments: returnDlg.note });
    setReturnDlg({ open: false, note: '' });
    setSuccess(res.data?.message);
    await openDoc(doc._id);
    await loadList();
  }, { inDoc: true });

  const cancelDraft = () => run('cancel', async () => {
    if (!window.confirm(`Cancel draft ${doc.number}?`)) return;
    const res = await api.post(`/finance/bank-reconciliations/${doc._id}/cancel`);
    setSuccess(res.data?.message);
    setDoc(null);
    await loadList();
  }, { inDoc: true });

  const reopen = () => run('reopen', async () => {
    const res = await api.post(`/finance/bank-reconciliations/${doc._id}/reopen`, { reason: reopenDlg.reason });
    setReopenDlg({ open: false, reason: '' });
    setSuccess(res.data?.message);
    await openDoc(doc._id);
    await loadList();
  }, { inDoc: true });

  const print = () => printTovusElement(printRef.current, { title: 'Bank Reconciliation Statement', docRef: doc.number, fit: false });

  // GM Finance picker
  useEffect(() => {
    if (!submitDlg.open) return;
    api.get('/finance/finance-authority-candidates', { params: { limit: 150 } })
      .then((res) => setGmOptions(res.data?.data || res.data?.users || []))
      .catch(() => setGmOptions([]));
  }, [submitDlg.open]);

  const hasDifference = doc && doc.difference !== null && Math.abs(doc.difference) >= 0.01;

  return (
    <Accordion expanded={open} onChange={(_, v) => setOpen(v)} variant="outlined" sx={{ mb: 3, '&:before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap">
          <Typography fontWeight={700}>Reconciliation Statements</Typography>
          <Typography variant="body2" color="text.secondary">Prepare, sign (Sr Manager Accounts → GM Finance), lock and print</Typography>
          {lockedThrough && <Chip size="small" icon={<LockIcon />} color="success" variant="outlined" label={`Signed up to ${fmtDate(lockedThrough)}`} />}
          {list.some((x) => x.workflowStatus === 'pending_authority') && <Chip size="small" color="warning" label="Waiting for signatures" />}
        </Stack>
      </AccordionSummary>
      <AccordionDetails>
        {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}
        {success && <Alert severity="success" onClose={() => setSuccess('')} sx={{ mb: 2 }}>{success}</Alert>}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 2 }}>
          <Button variant="contained" startIcon={<PrepareIcon />} disabled={!accountId || !!busy}
            onClick={() => setPrepareDlg({ open: true, statementBalance: '', notes: '' })}>
            Prepare statement as of {fmtDate(asOfDate)}
          </Button>
          <Button variant="text" startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />} onClick={loadList} disabled={loading}>Refresh</Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
          Do the matching first (Bank Statement Matching above). The statement freezes the figures; once both signatures are done,
          clearing changes that would alter it are refused until a super admin reopens it.
        </Typography>

        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Statement</TableCell>
                <TableCell>As of</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Bank statement</TableCell>
                <TableCell align="right">Difference</TableCell>
                <TableCell>Signed by</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {list.length === 0 && (
                <TableRow><TableCell colSpan={7} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                  {accountLabel ? `No statements yet for ${accountLabel}.` : 'No statements yet.'}
                </TableCell></TableRow>
              )}
              {list.map((s) => (
                <TableRow key={s._id} hover sx={{ cursor: 'pointer' }} onClick={() => openDoc(s._id)}>
                  <TableCell><b>{s.number}</b></TableCell>
                  <TableCell>{fmtDate(s.asOfDate)}</TableCell>
                  <TableCell><Chip size="small" label={STATUS[s.workflowStatus]?.label} color={STATUS[s.workflowStatus]?.color} /></TableCell>
                  <TableCell align="right">{fmtSigned(s.statementBalance)}</TableCell>
                  <TableCell align="right" sx={{ color: s.difference === null ? undefined : (Math.abs(s.difference) < 0.01 ? 'success.main' : 'error.main') }}>
                    {s.difference === null ? '—' : (Math.abs(s.difference) < 0.01 ? 'Nil' : fmtSigned(s.difference))}
                  </TableCell>
                  <TableCell>{(s.financeAuthorityApprovals || []).filter((a) => a.decision !== 'rejected').map((a) => `${a.authorityLabel}: ${nameOf(a.approver)}`).join(' · ') || '—'}</TableCell>
                  <TableCell align="right"><IconButton size="small"><OpenIcon fontSize="small" /></IconButton></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </AccordionDetails>

      {/* Prepare dialog */}
      <Dialog open={prepareDlg.open} onClose={() => busy !== 'prepare' && setPrepareDlg({ open: false, statementBalance: '', notes: '' })} maxWidth="sm" fullWidth>
        <DialogTitle>Prepare reconciliation statement</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {accountLabel} as of <b>{fmtDate(asOfDate)}</b>. The figures are taken from the ledger and the bank statement matching now.
          </Typography>
          <TextField fullWidth size="small" label="Bank statement balance (optional)" sx={{ mb: 2 }}
            helperText="Leave empty to use the balance of the last imported bank statement row on or before this date. Fill it only if you did not import the statement."
            value={prepareDlg.statementBalance} onChange={(e) => setPrepareDlg((p) => ({ ...p, statementBalance: e.target.value }))} />
          <TextField fullWidth size="small" multiline minRows={2} label="Notes (optional)"
            value={prepareDlg.notes} onChange={(e) => setPrepareDlg((p) => ({ ...p, notes: e.target.value }))} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPrepareDlg({ open: false, statementBalance: '', notes: '' })} disabled={busy === 'prepare'}>Cancel</Button>
          <Button variant="contained" onClick={prepare} disabled={busy === 'prepare'}
            startIcon={busy === 'prepare' ? <CircularProgress size={16} color="inherit" /> : <PrepareIcon />}>Prepare draft</Button>
        </DialogActions>
      </Dialog>

      {/* Statement dialog */}
      <Dialog open={!!doc} onClose={() => !busy && setDoc(null)} maxWidth="lg" fullWidth>
        {doc && (
          <>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {doc.number}
              <Chip size="small" label={STATUS[doc.workflowStatus]?.label} color={STATUS[doc.workflowStatus]?.color} />
              {doc.workflowStatus === 'pending_authority' && doc.nextSigner && <Chip size="small" variant="outlined" label={`Next: ${doc.nextSigner}`} />}
              <Box sx={{ flex: 1 }} />
              <IconButton onClick={() => setDoc(null)} disabled={!!busy}><CloseIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers>
              {docError && <Alert severity="error" onClose={() => setDocError('')} sx={{ mb: 2 }}>{docError}</Alert>}
              {doc.workflowStatus === 'draft' && doc.returnNote && <Alert severity="warning" sx={{ mb: 2 }}>{doc.returnNote}</Alert>}
              <Paper variant="outlined" sx={{ p: 2 }}>
                <StatementDocument ref={printRef} doc={doc} />
              </Paper>
              {(doc.history || []).length > 0 && (
                <Box sx={{ mt: 2 }}>
                  <Typography variant="subtitle2" fontWeight={700}>History</Typography>
                  {doc.history.map((h, i) => (
                    <Typography key={i} variant="caption" component="div" color="text.secondary">
                      {fmtDateTime(h.at)} — {h.action} by {nameOf(h.by) || 'user'}{h.note ? `: ${h.note}` : ''}
                    </Typography>
                  ))}
                </Box>
              )}
              {doc.canSign && (
                <TextField fullWidth size="small" sx={{ mt: 2 }} label="Comments (optional)" value={comments} onChange={(e) => setComments(e.target.value)} />
              )}
            </DialogContent>
            <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
              {doc.workflowStatus === 'draft' && (
                <>
                  <Button color="error" onClick={cancelDraft} disabled={!!busy}>Cancel draft</Button>
                  <Button startIcon={busy === 'refresh' ? <CircularProgress size={16} /> : <RefreshIcon />} onClick={refreshDoc} disabled={!!busy}>Refresh figures</Button>
                  <Button variant="contained" startIcon={<SubmitIcon />} disabled={!!busy}
                    onClick={() => setSubmitDlg({ open: true, gm: null, explanation: '', statementBalance: '' })}>Submit for signatures</Button>
                </>
              )}
              {doc.workflowStatus === 'pending_authority' && (
                <>
                  <Button color="warning" startIcon={<ReturnIcon />} disabled={!!busy} onClick={() => setReturnDlg({ open: true, note: '' })}>Return</Button>
                  <Tooltip title={doc.canSign ? '' : `Waiting for ${doc.nextSigner || 'the signers'}`}>
                    <span>
                      <Button variant="contained" color="success" disabled={!doc.canSign || !!busy} onClick={sign}
                        startIcon={busy === 'sign' ? <CircularProgress size={16} color="inherit" /> : <SignIcon />}>
                        Sign as {doc.nextSigner}
                      </Button>
                    </span>
                  </Tooltip>
                </>
              )}
              {doc.canReopen && (
                <Button color="warning" startIcon={<ReopenIcon />} disabled={!!busy} onClick={() => setReopenDlg({ open: true, reason: '' })}>Reopen</Button>
              )}
              <Tooltip title={doc.canPrint ? '' : 'Printing opens once Sr Manager Accounts and GM Finance have signed'}>
                <span>
                  <Button variant="outlined" startIcon={<PrintIcon />} disabled={!doc.canPrint} onClick={print}>Print</Button>
                </span>
              </Tooltip>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* Submit dialog */}
      <Dialog open={submitDlg.open} onClose={() => busy !== 'submit' && setSubmitDlg({ open: false, gm: null, explanation: '', statementBalance: '' })} maxWidth="sm" fullWidth>
        <DialogTitle>Submit {doc?.number} for signatures</DialogTitle>
        <DialogContent>
          {docError && <Alert severity="error" sx={{ mb: 2 }}>{docError}</Alert>}
          <Typography variant="body2" sx={{ mb: 2 }}>
            The figures are taken again at submission. Sr Manager Accounts signs first, then GM Finance.
          </Typography>
          {doc?.statementBalance === null && (
            <TextField fullWidth size="small" label="Bank statement balance" sx={{ mb: 2 }} required
              helperText="No imported bank statement balance was found for this date"
              value={submitDlg.statementBalance} onChange={(e) => setSubmitDlg((p) => ({ ...p, statementBalance: e.target.value }))} />
          )}
          <Autocomplete
            options={gmOptions}
            value={submitDlg.gm}
            onChange={(_, v) => setSubmitDlg((p) => ({ ...p, gm: v }))}
            getOptionLabel={(u) => (u ? `${nameOf(u)}${u.position ? ` — ${u.position}` : ''}` : '')}
            isOptionEqualToValue={(a, b) => String(a._id) === String(b._id)}
            renderInput={(params) => <TextField {...params} size="small" label="GM Finance" required />}
            sx={{ mb: 2 }}
          />
          {hasDifference && (
            <TextField fullWidth multiline minRows={2} size="small" required
              label={`Explain the difference of ${fmtSigned(doc.difference)}`}
              helperText="Required when the statement does not reconcile. It is printed on the statement."
              value={submitDlg.explanation} onChange={(e) => setSubmitDlg((p) => ({ ...p, explanation: e.target.value }))} />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSubmitDlg({ open: false, gm: null, explanation: '', statementBalance: '' })} disabled={busy === 'submit'}>Cancel</Button>
          <Button variant="contained" onClick={submit} disabled={!submitDlg.gm || busy === 'submit'}
            startIcon={busy === 'submit' ? <CircularProgress size={16} color="inherit" /> : <SubmitIcon />}>Submit</Button>
        </DialogActions>
      </Dialog>

      {/* Return dialog */}
      <Dialog open={returnDlg.open} onClose={() => setReturnDlg({ open: false, note: '' })} maxWidth="xs" fullWidth>
        <DialogTitle>Return to preparer</DialogTitle>
        <DialogContent>
          <TextField autoFocus fullWidth multiline minRows={2} label="What needs correcting" value={returnDlg.note}
            onChange={(e) => setReturnDlg((p) => ({ ...p, note: e.target.value }))} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReturnDlg({ open: false, note: '' })}>Cancel</Button>
          <Button variant="contained" color="warning" disabled={returnDlg.note.trim().length < 3 || busy === 'return'} onClick={giveBack}>Return</Button>
        </DialogActions>
      </Dialog>

      {/* Reopen dialog */}
      <Dialog open={reopenDlg.open} onClose={() => setReopenDlg({ open: false, reason: '' })} maxWidth="xs" fullWidth>
        <DialogTitle>Reopen signed statement</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>The lock is lifted and the signatures are removed. It must be signed again. This is logged.</Alert>
          <TextField autoFocus fullWidth multiline minRows={2} label="Reason (at least 10 characters)" value={reopenDlg.reason}
            onChange={(e) => setReopenDlg((p) => ({ ...p, reason: e.target.value }))} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReopenDlg({ open: false, reason: '' })}>Cancel</Button>
          <Button variant="contained" color="warning" disabled={reopenDlg.reason.trim().length < 10 || busy === 'reopen'} onClick={reopen}>Reopen</Button>
        </DialogActions>
      </Dialog>
    </Accordion>
  );
}
