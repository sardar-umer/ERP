import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import api from '../../services/api';

const money = (n) => Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Line amount the same way the PO model does it: (qty × rate − discount) + tax. */
const lineAmount = (item, rate) => {
  const net = (Number(item.quantity) || 0) * (Number(rate) || 0) - (Number(item.discount) || 0);
  return round2(net + (net * (Number(item.taxRate) || 0)) / 100);
};

/**
 * Audit Director lowers PO item rates (never raises) while the PO is Forwarded to Audit Director.
 * Props: open, purchaseOrderId, onClose, onSaved(updatedPo, message)
 */
export default function AuditRateReductionDialog({ open, purchaseOrderId, onClose, onSaved }) {
  const [po, setPo] = useState(null);
  const [rates, setRates] = useState({});
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !purchaseOrderId) return;
    setPo(null); setRates({}); setReason(''); setError('');
    setLoading(true);
    api.get(`/procurement/purchase-orders/${purchaseOrderId}`)
      .then((r) => {
        const d = r.data?.data;
        setPo(d);
        const init = {};
        (d?.items || []).forEach((it) => { init[it._id] = String(it.unitPrice ?? ''); });
        setRates(init);
      })
      .catch((e) => setError(e.response?.data?.message || 'Could not load the purchase order'))
      .finally(() => setLoading(false));
  }, [open, purchaseOrderId]);

  const originalById = useMemo(() => {
    const map = {};
    (po?.auditRateRevision?.originalItems || []).forEach((o) => { map[String(o.itemId)] = o; });
    return map;
  }, [po]);

  const rows = useMemo(() => (po?.items || []).map((it) => {
    const current = round2(it.unitPrice);
    const raw = rates[it._id];
    const entered = raw === '' || raw == null ? NaN : round2(raw);
    const next = Number.isFinite(entered) ? entered : current;
    let problem = '';
    if (!Number.isFinite(entered)) problem = 'Enter a rate';
    else if (entered <= 0) problem = 'Must be more than 0';
    else if (entered > current) problem = `Cannot be more than ${money(current)}`;
    else if ((Number(it.quantity) || 0) * entered < (Number(it.discount) || 0)) problem = 'Lower than the item discount';
    return {
      it,
      current,
      original: originalById[String(it._id)]?.unitPrice,
      next,
      newAmount: lineAmount(it, next),
      changed: Number.isFinite(entered) && Math.abs(entered - current) >= 0.005,
      problem
    };
  }), [po, rates, originalById]);

  const currentTotal = Number(po?.totalAmount) || 0;
  const newTotal = round2(
    rows.reduce((s, r) => s + r.newAmount, 0) + (Number(po?.shippingCost) || 0) - (Number(po?.orderDiscount) || 0)
  );
  const originalTotal = po?.auditRateRevision?.originalTotal;
  const anyChange = rows.some((r) => r.changed);
  const anyProblem = rows.some((r) => r.problem);
  const canSave = !saving && anyChange && !anyProblem && reason.trim().length >= 5;

  const save = async () => {
    setSaving(true); setError('');
    try {
      const items = rows.filter((r) => r.changed).map((r) => ({ itemId: r.it._id, unitPrice: r.next }));
      const res = await api.put(`/procurement/purchase-orders/${purchaseOrderId}/audit-director-reduce-rates`, { reason: reason.trim(), items });
      onSaved?.(res.data?.data, res.data?.message || 'Rates reduced');
    } catch (e) {
      setError(e.response?.data?.message || 'Could not reduce the rates');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose?.()} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>
        Reduce PO rates{po?.orderNumber ? ` — ${po.orderNumber}` : ''}
      </DialogTitle>
      <DialogContent dividers>
        {loading && <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={28} /></Box>}
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {po && (
          <>
            <Alert severity="info" sx={{ mb: 2 }}>
              Rates can only be reduced. The reduced rates become the PO amount that the CEO approves and Finance pays;
              the original amounts stay visible to the CEO, procurement and Finance.
            </Alert>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Item</TableCell>
                    <TableCell align="right">Qty</TableCell>
                    {originalTotal != null && <TableCell align="right">Original rate</TableCell>}
                    <TableCell align="right">Current rate</TableCell>
                    <TableCell align="right" sx={{ minWidth: 140 }}>New rate</TableCell>
                    <TableCell align="right">New amount</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.it._id} sx={r.changed && !r.problem ? { bgcolor: 'rgba(22,163,74,0.06)' } : undefined}>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>{r.it.itemName || r.it.description || 'Item'}</Typography>
                        {r.it.itemName && r.it.description && (
                          <Typography variant="caption" color="text.secondary">{r.it.description}</Typography>
                        )}
                      </TableCell>
                      <TableCell align="right">{r.it.quantity} {r.it.unit}</TableCell>
                      {originalTotal != null && <TableCell align="right">{r.original != null ? money(r.original) : '—'}</TableCell>}
                      <TableCell align="right">{money(r.current)}</TableCell>
                      <TableCell align="right">
                        <TextField
                          size="small" type="number"
                          value={rates[r.it._id] ?? ''}
                          onChange={(e) => setRates((p) => ({ ...p, [r.it._id]: e.target.value }))}
                          inputProps={{ min: 0, max: r.current, step: '0.01', style: { textAlign: 'right' } }}
                          error={Boolean(r.problem)}
                          helperText={r.problem || ' '}
                          sx={{ width: 140 }}
                        />
                      </TableCell>
                      <TableCell align="right">{money(r.newAmount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
            <Box sx={{ display: 'flex', gap: 3, justifyContent: 'flex-end', flexWrap: 'wrap', mt: 2 }}>
              {originalTotal != null && (
                <Typography variant="body2">Original total: <strong>{money(originalTotal)}</strong></Typography>
              )}
              <Typography variant="body2">Current total: <strong>{money(currentTotal)}</strong></Typography>
              <Typography variant="body2" sx={{ color: anyChange && !anyProblem ? 'success.main' : 'text.primary' }}>
                New total: <strong>{money(newTotal)}</strong>
                {anyChange && !anyProblem && ` (saving ${money(currentTotal - newTotal)})`}
              </Typography>
            </Box>
            <TextField
              fullWidth required multiline rows={3} sx={{ mt: 2 }}
              label="Reason for reducing"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              helperText="Shown to the CEO, procurement and Finance with the original and reduced amounts."
            />
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button disabled={saving} onClick={onClose}>Cancel</Button>
        <Button variant="contained" color="warning" disabled={!canSave} onClick={save}>
          {saving ? 'Saving...' : 'Reduce rates'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
