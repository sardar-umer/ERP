import React, { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Paper, Tabs, Tab, Button, Chip, CircularProgress, Alert, Stack, TextField, Table, TableHead,
  TableBody, TableRow, TableCell, TableContainer, Accordion, AccordionSummary, AccordionDetails, Grid, Link
} from '@mui/material';
import {
  Refresh as RefreshIcon, ExpandMore as ExpandMoreIcon, CheckCircle as PassIcon, Cancel as FailIcon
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
const drCr = (n) => (Math.abs(n) < 0.01 ? '0' : `${pk(Math.abs(n))} ${n > 0 ? 'Dr' : 'Cr'}`);

const Status = ({ status }) => (status === 'pass'
  ? <Chip size="small" color="success" icon={<PassIcon />} label="Agrees" />
  : <Chip size="small" color="error" icon={<FailIcon />} label="Difference" />);

const Figure = ({ label, value, color }) => (
  <Box>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="h6" fontWeight={700} color={color}>{value}</Typography>
  </Box>
);

/* ─── Control accounts ─────────────────────────────────────────────────────── */
function ControlAccounts({ companyKey }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/ledger-reconciliations/control-accounts', { params: { _t: Date.now() } });
      setData(res.data?.data || null);
    } catch (e) {
      setData(null);
      setError(errMsg(e, 'Could not load the control accounts'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, companyKey]);

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          Each control account's ledger balance against the open documents behind it, as at today
          {data?.company?.name ? ` — ${data.company.name}` : ''}.
        </Typography>
        <Button size="small" startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />} onClick={load} disabled={loading}>Check again</Button>
      </Stack>
      {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}
      {data && !data.checks.length && <Alert severity="info">No payables, supplier advances or receivables on this company.</Alert>}
      {(data?.checks || []).map((c) => (
        <Accordion key={c.key} defaultExpanded={c.status === 'fail'} disableGutters sx={{ mb: 1 }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ width: '100%', pr: 1 }}>
              <Status status={c.status} />
              <Box sx={{ flex: 1 }}>
                <Typography fontWeight={700}>{c.label}</Typography>
                <Typography variant="caption" color="text.secondary">{c.accountNumber ? `${c.accountNumber} ${c.accountName}` : ''}</Typography>
              </Box>
              {c.status === 'fail' && <Typography fontWeight={700} color="error.main">{pk(c.difference)}</Typography>}
            </Stack>
          </AccordionSummary>
          <AccordionDetails>
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid item xs={6} md={3}><Figure label="Ledger balance" value={pk(c.glBalance)} /></Grid>
              <Grid item xs={6} md={3}><Figure label="Subledger total" value={pk(c.subledgerTotal)} /></Grid>
              <Grid item xs={6} md={3}><Figure label="Difference" value={pk(c.difference)} color={c.status === 'fail' ? 'error.main' : 'success.main'} /></Grid>
              <Grid item xs={6} md={3}>
                {c.accountId && <Link component={RouterLink} to={`/finance/general-ledger?accountId=${c.accountId}`} variant="body2">Open the account ledger</Link>}
              </Grid>
            </Grid>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 2 }}>{c.note}</Typography>

            <Grid container spacing={2}>
              <Grid item xs={12} md={5}>
                <Typography variant="subtitle2" fontWeight={700}>Ledger movement by voucher type</Typography>
                <Table size="small">
                  <TableBody>
                    {(c.ledgerByType || []).map((t) => (
                      <TableRow key={t.type}>
                        <TableCell>{t.type}</TableCell>
                        <TableCell align="right">{t.lines} line(s)</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 600 }}>{pk(t.amount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

                {c.directJournals?.count > 0 && (
                  <Box sx={{ mt: 2 }}>
                    <Typography variant="subtitle2" fontWeight={700}>
                      Posted straight to the account ({c.directJournals.count}, net {pk(c.directJournals.net)})
                    </Typography>
                    <Typography variant="caption" color="text.secondary" component="div">
                      Manual journals and ledger rows with no voucher are not in any subledger — the usual cause of a difference.
                    </Typography>
                    <Table size="small">
                      <TableBody>
                        {c.directJournals.items.map((j, i) => (
                          <TableRow key={`${j.journalEntryId || 'x'}-${i}`}>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{j.entryNumber || '—'}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{dShort(j.date)}</TableCell>
                            <TableCell>{j.description}</TableCell>
                            <TableCell align="right">{pk(j.amount)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </Box>
                )}
              </Grid>
              <Grid item xs={12} md={7}>
                <Typography variant="subtitle2" fontWeight={700}>
                  Subledger by party ({c.partyCount}{c.partyCount > (c.parties || []).length ? `, largest ${c.parties.length} shown` : ''})
                </Typography>
                <TableContainer sx={{ maxHeight: 360 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow><TableCell>Party</TableCell><TableCell align="right">Documents</TableCell><TableCell align="right">Open amount</TableCell></TableRow>
                    </TableHead>
                    <TableBody>
                      {(c.parties || []).map((p) => (
                        <TableRow key={p.name}>
                          <TableCell>{p.name}</TableCell>
                          <TableCell align="right">{p.count}</TableCell>
                          <TableCell align="right">{pk(p.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Grid>
            </Grid>
          </AccordionDetails>
        </Accordion>
      ))}
    </Box>
  );
}

/* ─── Inter-company ────────────────────────────────────────────────────────── */
function Intercompany({ companyKey }) {
  const [asOf, setAsOf] = useState(ymd());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/ledger-reconciliations/intercompany', { params: { asOf, _t: Date.now() } });
      setData(res.data?.data || null);
    } catch (e) {
      setData(null);
      setError(errMsg(e, 'Could not load inter-company balances'));
    } finally {
      setLoading(false);
    }
  }, [asOf]);

  useEffect(() => { load(); }, [load, companyKey]);

  const fails = (data?.pairs || []).filter((p) => p.status === 'fail').length;

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          Each company's "Payable to Related Parties" account for another company must cancel out against that company's
          account for it (a debit on one side, the same credit on the other).
          {data?.company ? ` Showing pairs that involve ${data.company.name}.` : ' Showing all companies.'}
        </Typography>
        <TextField type="date" size="small" label="As at" value={asOf} onChange={(e) => setAsOf(e.target.value)} InputLabelProps={{ shrink: true }} />
        <Button size="small" startIcon={loading ? <CircularProgress size={16} /> : <RefreshIcon />} onClick={load} disabled={loading}>Check</Button>
      </Stack>
      {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}

      {data && (
        <>
          <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            <Chip label={`${data.pairs.length} company pair(s)`} />
            <Chip color={fails ? 'error' : 'success'} label={fails ? `${fails} differ` : 'All agree'} />
            {data.unallocated.length > 0 && <Chip color="warning" label={`${data.unallocated.length} unallocated head balance(s)`} />}
            {data.inTransit.length > 0 && <Chip color="warning" label={`${data.inTransit.length} pair(s) in transit`} />}
          </Stack>

          <Paper variant="outlined" sx={{ mb: 3 }}>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Company A</TableCell>
                    <TableCell align="right">A's account for B</TableCell>
                    <TableCell>Company B</TableCell>
                    <TableCell align="right">B's account for A</TableCell>
                    <TableCell align="right">Difference</TableCell>
                    <TableCell>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {!data.pairs.length && <TableRow><TableCell colSpan={6}><Typography variant="body2" color="text.secondary">No inter-company balances.</Typography></TableCell></TableRow>}
                  {data.pairs.map((p) => (
                    <TableRow key={`${p.companyA._id}-${p.companyB._id}`} hover>
                      <TableCell>{p.companyA.name}</TableCell>
                      <TableCell align="right">
                        {p.aAccount ? drCr(p.aBalance) : <Typography variant="caption" color="error.main">No account</Typography>}
                        {p.aAccount && <Typography variant="caption" color="text.secondary" component="div">{p.aAccount.accountNumber} {p.aAccount.name}{p.aAccount.count > 1 ? ` + ${p.aAccount.count - 1} more` : ''}</Typography>}
                      </TableCell>
                      <TableCell>{p.companyB.name}</TableCell>
                      <TableCell align="right">
                        {p.bAccount ? drCr(p.bBalance) : <Typography variant="caption" color="error.main">No account</Typography>}
                        {p.bAccount && <Typography variant="caption" color="text.secondary" component="div">{p.bAccount.accountNumber} {p.bAccount.name}{p.bAccount.count > 1 ? ` + ${p.bAccount.count - 1} more` : ''}</Typography>}
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700, color: p.status === 'fail' ? 'error.main' : 'success.main' }}>{pk(p.difference)}</TableCell>
                      <TableCell>
                        <Status status={p.status} />
                        {p.missingAccount && <Typography variant="caption" color="text.secondary" component="div">{p.missingAccount} has no account for the other company</Typography>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>

          {data.unallocated.length > 0 && (
            <Box sx={{ mb: 3 }}>
              <Typography variant="subtitle2" fontWeight={700}>Related-party balances not tied to a company</Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
                Posted on the "Payable to Related Parties" head itself, or on a sub-account whose name does not match any company,
                so they cannot be matched. Move them to the right company's sub-account with a journal (or rename the sub-account).
              </Typography>
              <Table size="small">
                <TableBody>
                  {data.unallocated.map((u) => (
                    <TableRow key={`${u.company}-${u.accountNumber}`}>
                      <TableCell>{u.company}</TableCell>
                      <TableCell>{u.accountNumber} {u.name}</TableCell>
                      <TableCell><Typography variant="caption" color="text.secondary">{u.reason}</Typography></TableCell>
                      <TableCell align="right">{drCr(u.balance)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}

          {data.inTransit.length > 0 && (
            <Box>
              <Typography variant="subtitle2" fontWeight={700}>In transit — only one company's voucher is posted</Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
                The pair stays out of balance until the other voucher is signed and posted (or both are cancelled).
              </Typography>
              <Table size="small">
                <TableHead>
                  <TableRow><TableCell>Type</TableCell><TableCell>Company paid for</TableCell><TableCell>Paying company</TableCell><TableCell align="right">Amount</TableCell></TableRow>
                </TableHead>
                <TableBody>
                  {data.inTransit.map((t, i) => (
                    <TableRow key={i}>
                      <TableCell>{t.kind}</TableCell>
                      <TableCell>{t.own.entryNumber || '—'} {t.own.company || ''} <Chip size="small" label={t.own.status} /></TableCell>
                      <TableCell>{t.paying.entryNumber || '—'} {t.paying.company || ''} <Chip size="small" label={t.paying.status} /></TableCell>
                      <TableCell align="right">{pk(t.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          )}
        </>
      )}
    </Box>
  );
}

export default function LedgerReconciliations() {
  const [tab, setTab] = useState(0);
  const { selectedCompanyId } = useFinanceCompany();

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Typography variant="h5" fontWeight={700}>Ledger Reconciliations</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Control accounts against their subledgers, and inter-company balances between the group companies.
        Both also feed the month-end checklist (Finance → Fiscal Periods).
      </Typography>
      <Paper sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)}>
          <Tab label="Control accounts" />
          <Tab label="Inter-company" />
        </Tabs>
      </Paper>
      {tab === 0 && <ControlAccounts companyKey={selectedCompanyId} />}
      {tab === 1 && <Intercompany companyKey={selectedCompanyId} />}
    </Box>
  );
}
