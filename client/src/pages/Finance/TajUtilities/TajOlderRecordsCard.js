import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, LinearProgress, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import { Search as PreviewIcon, PlaylistAddCheck as PostIcon } from '@mui/icons-material';
import { fetchTajOlderRecords, startTajOlderRecords } from '../../../services/tajResidentsService';

const money = (v) => `PKR ${Math.round(Number(v) || 0).toLocaleString('en-PK')}`;
const when = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const STEP_LABEL = {
  bills: 'Bills',
  'receivables of deleted bills': 'Receivables of deleted bills',
  deposits: 'Deposits',
  payments: 'Bill payments',
  transfers: 'Transfers between residents',
  receipts: 'Receipts'
};
const MONEY_STEPS = ['deposits', 'payments', 'transfers', 'receipts'];

const CountAmount = ({ value, color }) => (value?.count
  ? <Typography variant="body2" color={color}>{value.count.toLocaleString()} · {money(value.amount)}</Typography>
  : <Typography variant="body2" color="text.disabled">—</Typography>);

const Result = ({ data, posted }) => {
  if (data.error) return <Alert severity="error" sx={{ mt: 1.5 }}>{data.error}</Alert>;
  const b = data.bills;
  const reasons = MONEY_STEPS.flatMap((s) => Object.entries(data[s]?.reasons || {}).map(([why, n]) => ({ step: s, why, ...n })))
    .sort((x, y) => y.amount - x.amount);
  return (
    <Box sx={{ mt: 1.5 }}>
      <Typography variant="subtitle2">{posted ? `Posted ${when(data.finishedAt)}` : `Preview of ${when(data.finishedAt)} — nothing is booked yet`}</Typography>
      {b && (
        <Box sx={{ my: 1 }}>
          <Typography variant="body2">
            Bills on the receivable: <b>{money(b.receivableNow)}</b> {posted ? 'became' : 'will become'} <b>{money(b.receivableAfter)}</b>
            {' '}(each bill at its own charges, with {money(b.broughtForward)} of balances from before the system)
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
            <Chip size="small" variant="outlined" label={`${b.bills.toLocaleString()} bills`} />
            <Chip size="small" variant="outlined" color="success" label={`Already right: ${b.right.toLocaleString()}`} />
            <Chip size="small" variant="outlined" color="warning" label={`${posted ? 'Corrected' : 'To correct'}: ${b.corrected.toLocaleString()}`} />
            <Chip size="small" variant="outlined" color="info" label={`Never booked: ${b.neverBooked.toLocaleString()}`} />
            {b.gone > 0 && <Chip size="small" variant="outlined" label={`Bill deleted in Taj: ${b.gone.toLocaleString()}`} />}
            {b.duplicates > 0 && <Chip size="small" variant="outlined" label={`Booked twice: ${b.duplicates.toLocaleString()}`} />}
          </Stack>
        </Box>
      )}
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Older records</TableCell>
              <TableCell align="right">{posted ? 'Booked' : 'Will be booked'}</TableCell>
              <TableCell align="right">Waiting</TableCell>
              <TableCell align="right">Not booked</TableCell>
              <TableCell align="right">Failed</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {MONEY_STEPS.filter((s) => data[s]).map((s) => (
              <TableRow key={s}>
                <TableCell>{STEP_LABEL[s]}</TableCell>
                <TableCell align="right"><CountAmount value={data[s].posted} /></TableCell>
                <TableCell align="right"><CountAmount value={data[s].waiting} color="warning.main" /></TableCell>
                <TableCell align="right"><CountAmount value={data[s].skipped} /></TableCell>
                <TableCell align="right"><CountAmount value={data[s].failed} color="error" /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {reasons.length > 0 && (
        <Box sx={{ mt: 1 }}>
          {reasons.slice(0, 10).map((r) => (
            <Typography key={`${r.step}${r.why}`} variant="caption" color="text.secondary" display="block">
              • {STEP_LABEL[r.step]}: {r.count.toLocaleString()} ({money(r.amount)}) — {r.why}
            </Typography>
          ))}
        </Box>
      )}
      {data.errorCount > 0 && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {data.errorCount} bill(s) could not be booked: {data.errors.slice(0, 5).join(' | ')}
        </Alert>
      )}
    </Box>
  );
};

/** Preview, then post, everything saved in Taj before live posting started. Runs on the server; safe to run again. */
const TajOlderRecordsCard = ({ canEdit, onPosted }) => {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const wasPosting = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchTajOlderRecords();
      setState(res.data.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the older records status');
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  const running = Boolean(state?.running);
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [running, load]);
  useEffect(() => {
    if (running) wasPosting.current = state.mode === 'post';
    else if (wasPosting.current) { wasPosting.current = false; onPosted?.(); }
  }, [running, state, onPosted]);

  const start = async (mode) => {
    if (mode === 'post' && !window.confirm('Post all older Taj records to Taj Residencia\'s books, as shown in the preview?\n\nAnything waiting for a bank mapping is left out and can be posted later.')) return;
    try {
      setStarting(true);
      setError('');
      await startTajOlderRecords(mode);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not start');
    } finally {
      setStarting(false);
    }
  };

  const preview = state?.preview;
  const p = state?.progress;
  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
          <Box>
            <Typography variant="subtitle1" fontWeight={600}>Older records</Typography>
            <Typography variant="caption" color="text.secondary">
              Bills, deposits and payments saved before live posting started. Map the banks below, preview, then post. Running it again never books anything twice.
            </Typography>
          </Box>
          {canEdit && (
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <Button variant="outlined" startIcon={<PreviewIcon />} disabled={running || starting} onClick={() => start('preview')}>Preview</Button>
              <Button variant="contained" startIcon={<PostIcon />} disabled={running || starting || !preview || Boolean(preview.error)} onClick={() => start('post')}>Post</Button>
            </Stack>
          )}
        </Stack>
        {error && <Alert severity="error" sx={{ mt: 1.5 }} onClose={() => setError('')}>{error}</Alert>}
        {running && (
          <Box sx={{ mt: 1.5 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
              <CircularProgress size={14} />
              <Typography variant="body2">
                {state.mode === 'post' ? 'Posting' : 'Preparing the preview'}: {STEP_LABEL[p?.step] || p?.step}
                {p?.total ? ` ${p.done.toLocaleString()} of ${p.total.toLocaleString()}` : ''}. You can leave this page.
              </Typography>
            </Stack>
            <LinearProgress variant={p?.total ? 'determinate' : 'indeterminate'} value={p?.total ? (p.done / p.total) * 100 : 0} />
          </Box>
        )}
        {!running && preview && <Result data={preview} />}
        {!running && !preview && state?.posted && <Result data={state.posted} posted />}
      </CardContent>
    </Card>
  );
};

export default TajOlderRecordsCard;
