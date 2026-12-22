import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import { Undo as UndoIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { CHARGES_URL, Reason } from './SocietyCharges';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';

const RUNS_URL = `${CHARGES_URL}/surcharge-runs`;
const STATES = { saving: ['Being saved', 'warning'], done: ['Saved', 'success'], undoing: ['Being undone', 'warning'], undone: ['Undone', 'default'] };
const count = (n) => (Number(n) || 0).toLocaleString('en-PK');

function ReasonWindow({ title, button, color, request, onClose, children }) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await request(reason);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save. Check the list of saved surcharges before trying again.');
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth PaperProps={{ component: 'form', onSubmit: submit }}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        <Typography sx={{ mb: 2 }}>{children}</Typography>
        <Reason value={reason} onChange={setReason} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" variant="contained" color={color} disabled={saving}>{saving ? <CircularProgress size={20} /> : button}</Button>
      </DialogActions>
    </Dialog>
  );
}

const skippedText = (run) => (run.skipped?.length ? ` ${count(run.skipped.length)} left as they were: ${[...new Set(run.skipped.map((s) => s.why.toLowerCase()))].join('; ')}.` : '');

/** Save the surcharge of the search on its installments */
export function ApplySurchargeWindow({ mode, search, totals, onSaved, onClose }) {
  const add = mode === 'add';
  const request = async (reason) => {
    const run = (await api.post(RUNS_URL, {
      mode, search, reason, expected: { installments: totals.installments, newSurcharge: totals.newSurcharge }
    }, { timeout: 180000 })).data.data;
    onSaved(`Surcharge saved on ${count(run.installments)} installments of ${count(run.orders)} orders: Rs ${fmtMoney(run.total)} more.${skippedText(run)}${run.closedOrders ? ` ${count(run.closedOrders)} closed orders were left out.` : ''}`);
  };
  return (
    <ReasonWindow title={add ? 'Add surcharge?' : 'Overwrite surcharge?'} button={add ? 'Yes, add it' : 'Yes, overwrite it'} color={add ? 'primary' : 'error'} request={request} onClose={onClose}>
      {add
        ? `Rs ${fmtMoney(totals.newSurcharge)} is added on top of the surcharge that ${count(totals.installments)} installments in ${count(totals.orders)} orders already have (Rs ${fmtMoney(totals.surcharge)}).`
        : `The surcharge of ${count(totals.installments)} installments in ${count(totals.orders)} orders is replaced: Rs ${fmtMoney(totals.surcharge)} now, Rs ${fmtMoney(totals.newSurcharge)} after.`}
      {' '}Cancelled, merged and other closed orders are left out. It can be undone from the list on this page.
    </ReasonWindow>
  );
}

/** The last surcharges saved, each with Undo. reload: changes when one was just saved */
export function SurchargeRuns({ canChange, reload, onSaved }) {
  const [runs, setRuns] = useState([]);
  const [error, setError] = useState('');
  const [undoing, setUndoing] = useState(null);
  const load = useCallback(async () => {
    try {
      setRuns((await api.get(RUNS_URL)).data.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the saved surcharges');
    }
  }, []);
  useEffect(() => { load(); }, [load, reload]);

  const undo = async (reason) => {
    const run = (await api.post(`${RUNS_URL}/${undoing._id}/undo`, { reason }, { timeout: 180000 })).data.data;
    setUndoing(null);
    onSaved(`The surcharge was undone.${skippedText(run)}`);
  };

  if (error) return <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>;
  if (!runs.length) return null;
  return (
    <Paper variant="outlined" sx={{ mt: 3 }}>
      <Typography fontWeight={600} sx={{ p: 2, pb: 1 }}>Surcharges saved</Typography>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>When</TableCell><TableCell>Who</TableCell><TableCell>What</TableCell><TableCell>Reason</TableCell>
              <TableCell align="right">Orders</TableCell><TableCell align="right">Installments</TableCell><TableCell align="right">Rs</TableCell><TableCell>Status</TableCell><TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {runs.map((r) => (
              <TableRow key={r._id} sx={{ '& td': { verticalAlign: 'top' } }}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt)}</TableCell>
                <TableCell>{r.byName}</TableCell>
                <TableCell>{r.mode === 'add' ? 'Added' : 'Overwritten'}, {r.search?.rate}% per day until {fmtDay(r.search?.endDate)}</TableCell>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>{r.reason}{r.undoReason ? <Typography variant="caption" display="block">Undone by {r.undoneByName}: {r.undoReason}</Typography> : null}</TableCell>
                <TableCell align="right">{count(r.orders)}</TableCell>
                <TableCell align="right">{count(r.installments)}</TableCell>
                <TableCell align="right">{fmtMoney(r.total)}</TableCell>
                <TableCell><Chip size="small" variant="outlined" color={STATES[r.state][1]} label={STATES[r.state][0]} /></TableCell>
                <TableCell align="right">{canChange && r.state === 'done' ? <Button size="small" startIcon={<UndoIcon />} onClick={() => setUndoing(r)}>Undo</Button> : null}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {undoing ? (
        <ReasonWindow title="Undo this surcharge?" button="Yes, undo it" color="error" request={undo} onClose={() => setUndoing(null)}>
          The {count(undoing.installments)} installments get back the surcharge they had before. Any that were changed since then stay as they are.
        </ReasonWindow>
      ) : null}
    </Paper>
  );
}
