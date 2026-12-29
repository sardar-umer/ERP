import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  Grid, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import api from '../../services/api';

/**
 * School Receivables Phase 3: shows what would be booked, what is held back and why, then posts it.
 * Posting runs on the server in the background; this dialog asks for its progress.
 */

const BASE = '/finance/school-receivables/posting';
const pkr = (n) => `PKR ${(Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;
const num = (n) => (Number(n) || 0).toLocaleString('en-PK');
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');
const KIND = { opening: 'Opening balances', voucher: 'Fee vouchers', payment: 'Payments', reversal: 'Reversals', refund: 'Refunds' };
const NOTE = {
  oldFeeMonth: 'voucher(s) for months up to the cut-off date but issued later: counted in the opening balances (change it in Mapping)',
  paymentNoVoucher: 'payment(s) whose voucher is not in the school data: booked to the student, whose balance may look too low',
  paymentOtherStudent: "payment(s) that show another student's voucher: booked to the student on the payment",
  openingPaymentNoVoucher: 'old payment(s) whose voucher is not in the school data: counted in the opening balances'
};

const Block = ({ title, hint, children }) => (
  <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
    <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
    {hint && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{hint}</Typography>}
    {children}
  </Paper>
);

const SchoolPostingDialog = ({ open, onClose, onPosted, onOpenMapping }) => {
  const [data, setData] = useState(null);
  const [upTo, setUpTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [run, setRun] = useState(null); // { running, progress, last }
  const [result, setResult] = useState(null);
  const [manualChecked, setManualChecked] = useState(false);
  const [linking, setLinking] = useState(null);
  const [showHeld, setShowHeld] = useState(null);
  const requestNo = useRef(0);

  const load = useCallback(async (date) => {
    requestNo.current += 1;
    const mine = requestNo.current;
    setLoading(true);
    setError('');
    try {
      const res = await api.get(`${BASE}/preview`, { params: date ? { upTo: date } : {} });
      if (mine !== requestNo.current) return; // an older date's answer
      setData(res.data.data);
      setRun(res.data.data.run);
    } catch (err) {
      if (mine === requestNo.current) setError(err.response?.data?.message || 'Could not prepare the preview');
    } finally {
      if (mine === requestNo.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setManualChecked(false);
    setShowHeld(null);
    setUpTo('');
    load('');
  }, [open, load]);

  const running = Boolean(run?.running);
  useEffect(() => {
    if (!open || !running) return undefined;
    const t = setInterval(async () => {
      try {
        const res = await api.get(`${BASE}/status`);
        setRun(res.data.data);
        if (!res.data.data.running) {
          setResult(res.data.data.last);
          load(upTo);
          onPosted?.();
        }
      } catch (_) { /* keep asking */ }
    }, 2000);
    return () => clearInterval(t);
  }, [open, running, upTo, load, onPosted]);

  const post = async () => {
    setError('');
    setResult(null);
    try {
      await api.post(`${BASE}/run`, { upTo: upTo || undefined, manualEntriesChecked: manualChecked });
      setRun({ running: true, progress: null });
    } catch (err) {
      setError(err.response?.data?.message || 'Could not start posting');
    }
  };

  const setLink = async (entry, link) => {
    setError('');
    setLinking(entry._id);
    try {
      await (link ? api.post(`${BASE}/hand-booked/${entry._id}`) : api.delete(`${BASE}/hand-booked/${entry._id}`));
      await load(upTo);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not change the link');
    } finally {
      setLinking(null);
    }
  };

  const manual = (data?.manualEntries || []).filter((m) => !m.linked);
  const linked = (data?.manualEntries || []).filter((m) => m.linked);
  const total = (data?.toPost || []).reduce((s, r) => s + r.count, 0) + (data?.correctionCount || 0);
  const progress = run?.progress;
  const heldRows = showHeld ? (data?.heldRows || []).filter((h) => h.kind === showHeld.kind && h.reason === showHeld.reason) : [];

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>
        Post to the books · TIGES
        <Typography variant="body2" color="text.secondary">
          A preview: nothing is booked until you press Post. A record is never booked twice.
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {result && (
          <Alert severity={result.errors?.length ? 'warning' : 'success'} sx={{ mb: 2 }}>
            {num(result.records)} record(s) booked in {num(result.entries)} entries.
            {result.errors?.length > 0 && <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{result.errors.map((e) => <li key={e}>{e}</li>)}</Box>}
          </Alert>
        )}
        {running && (
          <Box mb={2}>
            <Typography variant="body2" gutterBottom>
              Posting{progress?.total ? `: ${num(progress.done)} of ${num(progress.total)} entries` : '…'} You can close this window, it continues.
            </Typography>
            <LinearProgress variant={progress?.total ? 'determinate' : 'indeterminate'} value={progress?.total ? (progress.done / progress.total) * 100 : 0} />
          </Box>
        )}
        {!data && loading && <Box textAlign="center" py={4}><CircularProgress /></Box>}

        {data && (
          <Box sx={{ opacity: loading || running ? 0.5 : 1 }}>
            {data.blockers.length > 0 && (
              <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={onOpenMapping}>Open mapping</Button>}>
                <Typography variant="subtitle2">Needed before posting</Typography>
                <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{data.blockers.map((b) => <li key={b}>{b}</li>)}</Box>
              </Alert>
            )}
            {manual.length > 0 && (
              <Alert severity="error" sx={{ mb: 2 }}>
                <Typography variant="subtitle2">
                  Student fees already booked by hand: {pkr(manual.reduce((s, m) => s + m.amount, 0))}
                </Typography>
                <Typography variant="body2">If the school data holds the same fees, posting counts them twice. Link each entry to its school receipts, or reverse it.</Typography>
                <Box component="ul" sx={{ my: 0.5, pl: 2.5 }}>
                  {manual.map((m) => (
                    <li key={m._id}>
                      <RouterLink to={`/finance/vouchers/${m._id}`}>{m.entryNumber}</RouterLink> · {day(m.date)} · {pkr(m.amount)} · {m.description}
                      {(m.match?.lines || []).map((l, i) => (
                        <Typography key={`${l.amount}-${l.reference}-${i}`} variant="body2" color="text.secondary">
                          {pkr(l.amount)}: {l.by
                            ? `${num(l.paymentIds.length)} school receipt(s) of ${day(l.day)}, same total${l.by === 'reference' ? ' and bank reference' : ' (bank reference is different, please check)'}`
                            : 'no school receipts with this total'}
                          {l.schoolBank && <Box component="span" color="warning.main"> · Voucher says {l.bookedIn}, the school says {l.schoolBank}</Box>}
                        </Typography>
                      ))}
                      {m.match?.ok
                        ? <Button size="small" variant="outlined" sx={{ my: 0.5 }} disabled={Boolean(linking) || loading || running} onClick={() => setLink(m, true)}>Link these receipts</Button>
                        : <Typography variant="body2">Cannot be linked: {m.match?.reason}</Typography>}
                    </li>
                  ))}
                </Box>
                <FormControlLabel
                  control={<Checkbox size="small" checked={manualChecked} onChange={(e) => setManualChecked(e.target.checked)} />}
                  label="I checked: these fees are not in the school data"
                />
              </Alert>
            )}

            {linked.length > 0 && (
              <Alert severity="success" sx={{ mb: 2 }}>
                <Typography variant="subtitle2">Booked by hand and linked: these receipts are not counted again</Typography>
                <Box component="ul" sx={{ my: 0.5, pl: 2.5 }}>
                  {linked.map((m) => (
                    <li key={m._id}>
                      <RouterLink to={`/finance/vouchers/${m._id}`}>{m.entryNumber}</RouterLink> · {pkr(m.amount)} · {num(m.receipts)} receipt(s)
                      <Button size="small" sx={{ ml: 1 }} disabled={Boolean(linking) || loading || running} onClick={() => setLink(m, false)}>Unlink</Button>
                    </li>
                  ))}
                </Box>
              </Alert>
            )}

            <Stack direction="row" spacing={2} alignItems="center" mb={2}>
              <TextField
                type="date" size="small" label="Post records up to" value={upTo} InputLabelProps={{ shrink: true }} disabled={running}
                onChange={(e) => { setUpTo(e.target.value); load(e.target.value); }}
              />
              <Typography variant="body2" color="text.secondary">
                {upTo ? `${num(data.later)} later record(s) wait for the next time.` : 'Empty: everything up to today. Choose a date to post month by month.'}
              </Typography>
              {loading && <CircularProgress size={18} />}
            </Stack>

            <Grid container spacing={2}>
              <Grid item xs={12} md={6}>
                <Block title="To be booked" hint={total ? `${num(data.entries)} entries: one per campus, day and bank.` : 'Nothing new to book.'}>
                  <Table size="small">
                    <TableHead><TableRow><TableCell /><TableCell align="right">New</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Already in the books</TableCell></TableRow></TableHead>
                    <TableBody>
                      {data.toPost.map((r) => (
                        <TableRow key={r.kind}>
                          <TableCell>{KIND[r.kind]}</TableCell>
                          <TableCell align="right">{num(r.count)}</TableCell>
                          <TableCell align="right">{pkr(r.amount)}</TableCell>
                          <TableCell align="right">{num(data.booked.byKind.find((b) => b.kind === r.kind)?.count)}</TableCell>
                        </TableRow>
                      ))}
                      <TableRow><TableCell>Corrections</TableCell><TableCell align="right">{num(data.correctionCount)}</TableCell><TableCell /><TableCell /></TableRow>
                    </TableBody>
                  </Table>
                  {data.movedToToday > 0 && <Typography variant="caption" color="warning.main">{num(data.movedToToday)} record(s) belong to a closed month and will be dated today.</Typography>}
                </Block>
              </Grid>
              <Grid item xs={12} md={6}>
                <Block title="Effect on accounts">
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Account</TableCell><TableCell align="right">Debit</TableCell><TableCell align="right">Credit</TableCell></TableRow></TableHead>
                    <TableBody>
                      {data.accounts.length === 0 && <TableRow><TableCell colSpan={3}>—</TableCell></TableRow>}
                      {data.accounts.map((a) => (
                        <TableRow key={a.account}>
                          <TableCell>{a.account}</TableCell>
                          <TableCell align="right">{a.debit ? num(a.debit) : ''}</TableCell>
                          <TableCell align="right">{a.credit ? num(a.credit) : ''}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Block>
              </Grid>
            </Grid>

            <Block title={`Opening balances at ${day(data.cutOff)}`} hint="Tovus works them out: vouchers less payments up to that date.">
              <Stack direction="row" spacing={4}>
                <Typography variant="body2">Tovus: <b>{pkr(data.opening.tovus)}</b> ({num(data.opening.students)} students)</Typography>
                <Typography variant="body2" color="text.secondary">School&apos;s own figure: {pkr(data.opening.school)} ({num(data.opening.schoolStudents)} students)</Typography>
              </Stack>
            </Block>

            {data.held.length > 0 && (
              <Block title="Held back" hint="Not booked until the school corrects them. They are tried again every time you post.">
                <Table size="small">
                  <TableBody>
                    {data.held.map((h) => {
                      const selected = showHeld?.kind === h.kind && showHeld?.reason === h.reason;
                      return (
                        <TableRow key={`${h.kind}${h.reason}`}>
                          <TableCell width={130}><Chip size="small" label={KIND[h.kind]} /></TableCell>
                          <TableCell>{h.reason}</TableCell>
                          <TableCell align="right">{num(h.count)}</TableCell>
                          <TableCell align="right">{pkr(h.amount)}</TableCell>
                          <TableCell align="right" width={80}><Button size="small" onClick={() => setShowHeld(selected ? null : h)}>{selected ? 'Hide' : 'Show'}</Button></TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                {showHeld && (
                  <TableContainer sx={{ maxHeight: 300, mt: 1 }}>
                    <Table size="small" stickyHeader>
                      <TableHead><TableRow><TableCell>Number</TableCell><TableCell>Student</TableCell><TableCell>Date in the school system</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                      <TableBody>
                        {heldRows.map((r) => (
                          <TableRow key={r.key}><TableCell>{r.label}</TableCell><TableCell>{r.studentName || '—'}</TableCell><TableCell>{day(r.day)}</TableCell><TableCell align="right">{pkr(r.amount)}</TableCell></TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Block>
            )}

            {data.notes.length > 0 && (
              <Alert severity="info" sx={{ mb: 2 }}>
                <Typography variant="subtitle2">Good to know</Typography>
                <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                  {data.notes.map((n) => <li key={n.key}>{num(n.count)} {NOTE[n.key] || n.key} ({pkr(n.amount)}).</li>)}
                </Box>
              </Alert>
            )}

            {data.corrections.length > 0 && (
              <Block title="Corrections" hint="The school changed these after they were booked. The old booking is taken out and the new one put in.">
                <TableContainer sx={{ maxHeight: 260 }}>
                  <Table size="small" stickyHeader>
                    <TableHead><TableRow><TableCell>Record</TableCell><TableCell>Student</TableCell><TableCell>Why</TableCell><TableCell align="right">Balance effect before</TableCell><TableCell align="right">After</TableCell></TableRow></TableHead>
                    <TableBody>
                      {data.corrections.map((c) => (
                        <TableRow key={`${c.kind}${c.label}`}><TableCell>{c.label}</TableCell><TableCell>{c.studentName}</TableCell><TableCell>{c.reason}</TableCell><TableCell align="right">{num(c.before)}</TableCell><TableCell align="right">{num(c.after)}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Block>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button
          variant="contained" onClick={post}
          disabled={!data?.ready || loading || running || total === 0 || (manual.length > 0 && !manualChecked)}
        >
          Post {total ? `${num(total)} record(s)` : ''}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default SchoolPostingDialog;
