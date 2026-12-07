import React, { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { Edit as EditIcon } from '@mui/icons-material';
import api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import CostCenterSelect from './CostCenterSelect';

const FINANCE_ROLES = ['super_admin', 'developer', 'admin', 'finance_manager'];
/**
 * Any Finance user: an admin / finance base role, or an assigned Finance role
 * (Manager Finance, Sr Manager Finance, GM Finance, General Finance, …).
 */
const isFinanceUser = (user) => {
  if (!user) return false;
  if (FINANCE_ROLES.includes(user.role) || /financ/i.test(String(user.role || ''))) return true;
  const assigned = [user.roleRef, ...(Array.isArray(user.roles) ? user.roles : [])]
    .filter((r) => r && typeof r === 'object' && r.isActive !== false);
  return assigned.some((r) => /financ/i.test(`${r.name || ''} ${r.displayName || ''}`));
};

const labelOf = (cc) => (cc && typeof cc === 'object' ? `${cc.code} — ${cc.path || cc.name}` : '');
const idOf = (v) => String((v && typeof v === 'object' ? v._id : v) || '');
const money = (n) => (Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 });
const lineAmount = (li) => (Number(li.quantity) || 1) * (Number(li.unitPrice) || 0);

/**
 * Cost center line for a document Finance is handling, with "Set / Change" for Finance.
 * `onSave(costCenterId, reason)` performs the request and resolves to { data, message }.
 */
export function DocumentCostCenterPanel({
  costCenter, documentLabel, canEdit, requireReasonOnChange = true, missingText, onSave, onUpdated, companyId
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const hasCurrent = Boolean(costCenter);
  const needReason = hasCurrent && requireReasonOnChange;

  const handleOpen = () => {
    setValue(costCenter?._id || costCenter || '');
    setReason('');
    setError('');
    setOpen(true);
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setError('');
      const result = await onSave(value, reason);
      setOpen(false);
      onUpdated?.(result?.data, result?.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update cost center');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Alert
        severity={hasCurrent ? 'info' : 'warning'}
        icon={false}
        sx={{ mb: 2, alignItems: 'center' }}
        action={canEdit ? (
          <Button size="small" startIcon={<EditIcon fontSize="small" />} onClick={handleOpen}>
            {hasCurrent ? 'Change' : 'Set cost center'}
          </Button>
        ) : null}
      >
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'baseline' }}>
          <Typography variant="body2" fontWeight={700}>Cost center:</Typography>
          <Typography variant="body2">
            {hasCurrent ? labelOf(costCenter) || 'Set' : (missingText || 'Not set')}
          </Typography>
        </Box>
      </Alert>

      <Dialog open={open} onClose={saving ? undefined : () => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>
          {hasCurrent ? 'Change cost center' : 'Set cost center'}{documentLabel ? ` — ${documentLabel}` : ''}
        </DialogTitle>
        <DialogContent dividers>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <CostCenterSelect value={value} companyId={companyId} onChange={(id) => setValue(id)} sx={{ mb: 2 }} />
          {needReason && (
            <TextField
              fullWidth
              required
              multiline
              rows={2}
              label="Reason for change"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              helperText="Saved in the document's history"
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saving || !value || (needReason && !reason.trim())
              || String(value) === String(costCenter?._id || costCenter || '')}
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/**
 * A bill with several lines (centralized store bills: one cost center per item row). Shows "Multiple" with each
 * line's cost center; Finance can change any line (the bill's main cost center = the line with the largest amount,
 * and the posted journal follows).
 */
function LineCostCentersPanel({ bill, canEdit, onUpdated }) {
  const lines = bill.lineItems || [];
  const rowCc = (li) => li.costCenter || bill.costCenter || null;
  const distinct = useMemo(
    () => [...new Set(lines.map((li) => idOf(rowCc(li))).filter(Boolean))],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bill]
  );
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState([]);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const hasAny = distinct.length > 0;
  const missing = lines.some((li) => !idOf(rowCc(li)));
  const companyId = bill.companyId?._id || bill.companyId;

  const handleOpen = () => {
    setValues(lines.map((li) => idOf(rowCc(li))));
    setReason('');
    setError('');
    setOpen(true);
  };
  const unchanged = values.every((v, i) => v === idOf(rowCc(lines[i])));

  const handleSave = async () => {
    try {
      setSaving(true);
      setError('');
      const res = await api.put(`/finance/accounts-payable/${bill._id}/cost-center`, { lineCostCenters: values, reason });
      setOpen(false);
      onUpdated?.(res.data.data, res.data.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update cost centers');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Alert
        severity={hasAny && !missing ? 'info' : 'warning'}
        icon={false}
        sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}
        action={canEdit ? (
          <Button size="small" startIcon={<EditIcon fontSize="small" />} onClick={handleOpen}>
            {hasAny ? 'Change' : 'Set cost centers'}
          </Button>
        ) : null}
      >
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'baseline' }}>
          <Typography variant="body2" fontWeight={700}>Cost center:</Typography>
          <Typography variant="body2">
            {!hasAny
              ? 'Not set — required before this bill can be paid'
              : distinct.length > 1
                ? `Multiple (${distinct.length}) — main: ${labelOf(bill.costCenter) || '—'}`
                : `${labelOf(rowCc(lines[0]))} (all lines)`}
          </Typography>
        </Box>
        {distinct.length > 1 && (
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mt: 0.75 }}>
            {lines.map((li, i) => (
              <Chip
                key={li._id || i}
                size="small"
                variant="outlined"
                label={`Line ${i + 1}: ${labelOf(rowCc(li)) || 'not set'} · ${money(lineAmount(li))}`}
              />
            ))}
          </Box>
        )}
      </Alert>

      <Dialog open={open} onClose={saving ? undefined : () => setOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>Cost center per line — {bill.billNumber}</DialogTitle>
        <DialogContent dividers>
          {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Each line&apos;s expense is booked to its own cost center. The bill&apos;s main cost center becomes the one with
            the largest amount. The posted journal and General Ledger are updated too.
          </Typography>
          <Box sx={{ mb: 2, maxWidth: 420 }}>
            <CostCenterSelect
              size="small"
              label="Set all lines to…"
              value=""
              companyId={companyId}
              required={false}
              helperText="Optional shortcut — then adjust single lines below"
              onChange={(id) => { if (id) setValues(lines.map(() => id)); }}
            />
          </Box>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>#</TableCell>
                <TableCell>Line</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell sx={{ minWidth: 260 }}>Cost center</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {lines.map((li, i) => (
                <TableRow key={li._id || i}>
                  <TableCell>{i + 1}</TableCell>
                  <TableCell sx={{ maxWidth: 260 }}>
                    <Typography variant="body2" noWrap title={li.description}>{li.itemName || li.description}</Typography>
                  </TableCell>
                  <TableCell align="right">{money(lineAmount(li))}</TableCell>
                  <TableCell>
                    <CostCenterSelect
                      size="small"
                      label=""
                      helperText=" "
                      value={values[i] || ''}
                      companyId={companyId}
                      onChange={(id) => setValues((prev) => prev.map((v, k) => (k === i ? id : v)))}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {hasAny && (
            <TextField
              fullWidth
              required
              multiline
              rows={2}
              sx={{ mt: 2 }}
              label="Reason for change"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              helperText="Saved in the bill's history"
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saving || values.some((v) => !v) || unchanged || (hasAny && !reason.trim())}
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/**
 * Bill cost center line with Finance's "Set / Change cost center" (PUT /finance/accounts-payable/:id/cost-center).
 * Bills with several lines get a per-line view ("Multiple"). A bill without one cannot be paid once the cost center
 * go-live date applies to it.
 */
export default function BillCostCenterPanel({ bill, onUpdated }) {
  const { user } = useAuth();
  if (!bill?._id) return null;
  const canEdit = isFinanceUser(user) && bill.status !== 'cancelled';
  if ((bill.lineItems || []).length > 1) {
    return <LineCostCentersPanel bill={bill} canEdit={canEdit} onUpdated={onUpdated} />;
  }
  return (
    <DocumentCostCenterPanel
      costCenter={bill.costCenter}
      documentLabel={bill.billNumber}
      companyId={bill.companyId?._id || bill.companyId}
      canEdit={canEdit}
      missingText="Not set — required before this bill can be paid"
      onSave={async (costCenter, reason) => {
        const res = await api.put(`/finance/accounts-payable/${bill._id}/cost-center`, { costCenter, reason });
        return { data: res.data.data, message: res.data.message };
      }}
      onUpdated={onUpdated}
    />
  );
}
