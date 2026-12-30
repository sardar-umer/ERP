import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControl, FormControlLabel, FormHelperText, Grid,
  InputLabel, MenuItem, Radio, RadioGroup, Select, TextField, Typography
} from '@mui/material';
import dayjs from 'dayjs';
import { CheckRequestAttachmentsField } from './CheckRequestAttachments';
import IpcApproverPicker, { approverChangeable } from './IpcApproverPicker';
import { createAdvanceIpc, createRetentionRelease, reviseIpc } from '../../services/projectManagementService';

const fmt = (v) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(Number(v || 0));

/**
 * Create or revise the non-work IPC kinds:
 *  - Advance: mobilisation advance against an Active sublet contract, recovered at a % of later IPCs. Either a new one
 *    (approved, then paid by Finance) or one given before Tovus (only recorded, after its approver signs)
 *  - Retention Release: pays back retention held on CEO-approved IPCs
 * `balances` = /subcontractor-balances rows; `editing` = an existing Draft / Rejected IPC of that kind.
 */
export default function IpcKindDialog({ open, kind, onClose, onSaved, projectId, balances = [], editing = null }) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const isAdvance = kind === 'Advance';

  const contracts = useMemo(() => balances.flatMap((b) => (b.activeContracts || []).map((c) => ({ ...c, contractorName: b.contractor.name }))), [balances]);
  const releasable = useMemo(() => balances.filter((b) => b.retentionAvailable > 0), [balances]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setForm(editing
      ? {
          subletContract: String(editing.subletContract?._id || editing.subletContract || ''),
          contractor: String(editing.contractor?._id || editing.contractor || ''),
          amount: editing.grossAmount,
          recoveryPercent: editing.advanceRecoveryPercent || '',
          description: editing.description || '',
          attachments: editing.attachments || [],
          approver: String(editing.approver?._id || editing.approver || ''),
          before: Boolean(editing.givenBeforeTovus),
          givenOn: editing.givenOn ? dayjs(editing.givenOn).format('YYYY-MM-DD') : '',
          comments: ''
        }
      : { subletContract: '', contractor: '', amount: '', recoveryPercent: 10, description: '', attachments: [], approver: '', before: null, givenOn: '', comments: '' });
  }, [open, editing]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const before = isAdvance && form.before === true;
  const typeMissing = isAdvance && form.before === null;
  const selectedBalance = balances.find((b) => String(b.contractor._id) === String(form.contractor));
  // A release being revised may use its own amount again
  const canPickApprover = !editing || approverChangeable(editing);
  const releaseCap = (selectedBalance?.retentionAvailable || 0) + (editing ? Number(editing.grossAmount) || 0 : 0);

  const handleSave = async () => {
    const amount = Number(form.amount);
    if (typeMissing) { setError('Choose if this is a new advance or one that is already given'); return; }
    if (!(amount > 0)) { setError('Enter the amount'); return; }
    if (isAdvance && !editing && !form.subletContract) { setError('Select the sublet contract'); return; }
    if (isAdvance && !(Number(form.recoveryPercent) > 0 && Number(form.recoveryPercent) <= 100)) { setError('Recovery % must be between 1 and 100'); return; }
    if (!isAdvance && !editing && !form.contractor) { setError('Select the subcontractor'); return; }
    if (!isAdvance && amount > releaseCap + 0.01) { setError(`Only ${fmt(releaseCap)} of retention can be released`); return; }
    if (!isAdvance && !String(form.description).trim()) { setError('Say why the retention is being released'); return; }
    if (canPickApprover && !form.approver) { setError('Select the approver'); return; }
    const approver = canPickApprover ? form.approver : undefined;
    try {
      setSaving(true);
      setError('');
      let res;
      if (editing) {
        res = await reviseIpc(projectId, editing._id, {
          amount, recoveryPercent: isAdvance ? Number(form.recoveryPercent) : undefined, description: form.description, approver, comments: form.comments,
          attachments: isAdvance ? form.attachments : undefined, givenOn: before ? form.givenOn : undefined
        });
      } else if (isAdvance) {
        res = await createAdvanceIpc(projectId, {
          subletContract: form.subletContract, amount, recoveryPercent: Number(form.recoveryPercent), description: form.description, approver, attachments: form.attachments,
          givenBeforeTovus: before, givenOn: before ? form.givenOn : undefined
        });
      } else {
        res = await createRetentionRelease(projectId, { contractor: form.contractor, amount, description: form.description, approver });
      }
      onSaved?.(res.data?.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} maxWidth="sm" fullWidth>
      <DialogTitle>
        {editing ? `Revise ${kind} IPC #${editing.ipcNumber}` : isAdvance ? 'Mobilisation Advance' : 'Release Retention'}
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {isAdvance && !editing && (
          <RadioGroup value={form.before === null || form.before === undefined ? '' : String(form.before)} sx={{ mb: 2 }}
            onChange={(e) => setForm((f) => ({ ...f, before: e.target.value === 'true' }))}>
            <FormControlLabel value="false" control={<Radio />} label={(
              <><Typography fontWeight={600}>New advance</Typography>
                <Typography variant="body2" color="text.secondary">Goes to the approver, Audit and the CEO, then Finance pays it</Typography></>
            )} />
            <FormControlLabel value="true" control={<Radio />} sx={{ mt: 1 }} label={(
              <><Typography fontWeight={600}>Already given (not in Tovus)</Typography>
                <Typography variant="body2" color="text.secondary">Only recorded, so IPCs can deduct it. The approver signs; Finance does not pay it</Typography></>
            )} />
          </RadioGroup>
        )}
        {!typeMissing && <Alert severity="info" sx={{ mb: 2 }}>
          {before
            ? 'If part of this advance was already cut from earlier bills, enter only the amount still to be recovered.'
            : isAdvance
            ? 'Paid to the subcontractor up front against an Active sublet contract. Each later IPC deducts the recovery % of its gross until the advance is fully recovered.'
            : 'Pays back retention money held on CEO-approved IPCs — normally after the defects liability period. It goes through the same approval chain.'}
        </Alert>}
        <Grid container spacing={2}>
          {isAdvance ? (
            <Grid item xs={12}>
              <FormControl fullWidth required disabled={Boolean(editing)}>
                <InputLabel>Sublet contract</InputLabel>
                <Select label="Sublet contract" value={form.subletContract || ''} onChange={set('subletContract')}>
                  {!contracts.length && <MenuItem value="" disabled>No Active sublet contracts on this Sub Project</MenuItem>}
                  {contracts.map((c) => (
                    <MenuItem key={c._id} value={String(c._id)}>
                      {c.contractorName} — {c.contractNumber} ({c.contractType === 'Slab' ? 'Slab wise' : 'BOQ wise'}) · {fmt(c.totalAmount)}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
          ) : (
            <Grid item xs={12}>
              <FormControl fullWidth required disabled={Boolean(editing)}>
                <InputLabel>Subcontractor</InputLabel>
                <Select label="Subcontractor" value={form.contractor || ''} onChange={set('contractor')}>
                  {!releasable.length && !editing && <MenuItem value="" disabled>No retention held on approved IPCs yet</MenuItem>}
                  {(editing ? balances : releasable).map((b) => (
                    <MenuItem key={b.contractor._id} value={String(b.contractor._id)}>
                      {b.contractor.name} — {fmt(b.retentionAvailable)} held
                    </MenuItem>
                  ))}
                </Select>
                {selectedBalance && <FormHelperText>Up to {fmt(releaseCap)} can be released</FormHelperText>}
              </FormControl>
            </Grid>
          )}
          <Grid item xs={12} sm={isAdvance ? 6 : 12}>
            <TextField fullWidth required type="number" label={before ? 'Advance still to recover (PKR)' : 'Amount (PKR)'} value={form.amount ?? ''} onChange={set('amount')}
              inputProps={{ min: 0, max: isAdvance ? undefined : releaseCap }} />
          </Grid>
          {isAdvance && (
            <Grid item xs={12} sm={6}>
              <TextField fullWidth required type="number" label="Recovery % of each later IPC" value={form.recoveryPercent ?? ''}
                onChange={set('recoveryPercent')} inputProps={{ min: 1, max: 100 }} />
            </Grid>
          )}
          {before && (
            <Grid item xs={12} sm={6}>
              <TextField fullWidth type="date" label="Date given (if known)" InputLabelProps={{ shrink: true }}
                inputProps={{ max: dayjs().format('YYYY-MM-DD') }} value={form.givenOn || ''} onChange={set('givenOn')} />
            </Grid>
          )}
          <Grid item xs={12}>
            <TextField fullWidth multiline minRows={2} required={!isAdvance}
              label={before ? 'Note (e.g. how it was given, cheque no. if known)' : isAdvance ? 'Description' : 'Reason for release (e.g. defects liability period ended on …)'}
              value={form.description || ''} onChange={set('description')} />
          </Grid>
          {isAdvance && (
            <Grid item xs={12}>
              <CheckRequestAttachmentsField
                projectId={projectId} value={form.attachments || []} required={false}
                title="Attachments (optional)" hint={before ? 'Any proof you have: cheque, voucher, receipt' : "Memo, contractor's request, copy of agreement"}
                onBusy={setUploading} onChange={(attachments) => setForm((f) => ({ ...f, attachments }))}
              />
            </Grid>
          )}
          {open && canPickApprover && (
            <Grid item xs={12}>
              <IpcApproverPicker value={form.approver} initiator={editing?.createdBy} recordOnly={before}
                onChange={(approver) => setForm((f) => ({ ...f, approver }))} />
            </Grid>
          )}
          {editing && (
            <Grid item xs={12}>
              <TextField fullWidth label="What did you change?" value={form.comments || ''} onChange={set('comments')} />
            </Grid>
          )}
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={handleSave} disabled={saving || uploading}>
          {saving ? 'Saving…' : editing ? 'Save revision' : 'Create (then submit for approval)'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
