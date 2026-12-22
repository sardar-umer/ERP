import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid,
  IconButton, InputAdornment, MenuItem, Paper, Stack, TextField, Tooltip, Typography, useMediaQuery
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { Block as BlockedIcon, CheckCircle as OkIcon, Close as CloseIcon, Help as UnknownIcon, Search as SearchIcon, Warning as WarningIcon } from '@mui/icons-material';
import api from '../../../services/api';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import { fmtMoney } from './societyFormat';

const BASE = '/taj-residencia/society-management';
const NO_SAVING = 'Not available yet: the Taj ERP has no API for creating transfers. Create it in the Taj ERP.';
const EMPTY = { purchaser: null, feeId: '', through: null, openingFee: '', notes: '', special: false, joint: [] };
const CHECK_ICONS = {
  blocked: { Icon: BlockedIcon, color: 'error.main' }, ok: { Icon: OkIcon, color: 'success.main' }, warning: { Icon: WarningIcon, color: 'warning.main' }, unknown: { Icon: UnknownIcon, color: 'text.disabled' }
};

const Section = ({ title, children, md = 4 }) => (
  <Grid item xs={12} md={md}>
    <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
      <Typography fontWeight={700} sx={{ mb: 1.5 }}>{title}</Typography>
      {children}
    </Paper>
  </Grid>
);

const Lines = ({ rows }) => rows.map(([label, value]) => (
  <Stack key={label} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={600} align="right">{value || '—'}</Typography>
  </Stack>
));

/** Name, CNIC (6 digits or more) or customer code */
const customerParams = (typed) => {
  const t = typed.trim();
  if (!/^[\d-]+$/.test(t)) return { name: t };
  return t.replace(/\D/g, '').length >= 6 ? { cnic: t } : { code: t };
};

/** New transfer: order with its checks, purchaser and transfer details. Can be saved once Tovus keeps the transfers. */
export default function SocietyTransferCreate({ open, onClose, onCreated, special = false, startOrder = '' }) {
  const theme = useTheme();
  const small = useMediaQuery(theme.breakpoints.down('md'));
  const [orderCode, setOrderCode] = useState('');
  const [found, setFound] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState(EMPTY);
  const [typed, setTyped] = useState('');
  const [customers, setCustomers] = useState([]);
  const [lookingUp, setLookingUp] = useState(false);
  const [agents, setAgents] = useState([]);
  const [addingJoint, setAddingJoint] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const latestOrder = useRef(0);

  const checkOrder = useCallback(async (code) => {
    latestOrder.current += 1;
    const mine = latestOrder.current;
    setSearching(true);
    setError('');
    setSaveError('');
    setFound(null);
    setForm((f) => ({ ...f, feeId: '' })); // the fees belong to the order's plot size
    try {
      const res = await api.get(`${BASE}/transfers/check-order`, { params: { order: String(code).trim() } });
      if (mine === latestOrder.current) setFound(res.data.data);
    } catch (err) {
      if (mine === latestOrder.current) setError(err.response?.data?.message || 'Could not read the order');
    } finally {
      if (mine === latestOrder.current) setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    latestOrder.current += 1; // an answer for the window that was closed must not show up here
    setOrderCode(startOrder);
    setSaving(false);
    setSaveError('');
    setFound(null);
    setSearching(false);
    setError('');
    setForm({ ...EMPTY, special });
    setTyped('');
    setCustomers([]);
    api.get(`${BASE}/sales-orders/filters`).then((res) => setAgents(res.data?.data?.agents || [])).catch(() => {});
    if (startOrder) checkOrder(startOrder); // the order was already chosen on the page
  }, [open, special, startOrder, checkOrder]);

  useEffect(() => {
    const picked = form.purchaser && typed === form.purchaser.name;
    if (!open || picked || typed.trim().length < 2) {
      setLookingUp(false);
      return undefined;
    }
    let current = true;
    setLookingUp(true);
    const t = setTimeout(async () => {
      try {
        const res = await api.get(`${BASE}/customers`, { params: { ...customerParams(typed), limit: 25, sortBy: 'name', sortDir: 'asc' } });
        if (current) setCustomers(res.data?.data?.customers || []);
      } catch {
        if (current) setCustomers([]);
      } finally {
        if (current) setLookingUp(false);
      }
    }, 350);
    return () => { current = false; clearTimeout(t); };
  }, [typed, open, form.purchaser]);

  const search = (e) => {
    e.preventDefault();
    checkOrder(orderCode);
  };

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const order = found?.order;
  const fees = found?.fees || [];
  const fee = fees.find((f) => f.tajId === form.feeId);
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const inTovus = Boolean(found?.inTovus);
  const blocked = Boolean(found?.checks.some((c) => c.state === 'blocked'));
  const create = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const { tajId } = (await api.post(`${BASE}/transfers`, {
        orderNumber: order.orderNumber, feeId: form.feeId, purchaserTajId: form.purchaser.tajId, jointTajIds: form.joint.map((c) => c.tajId), through: form.through || '',
        openingFee: form.openingFee, notes: form.notes, isSpecial: form.special
      })).data.data;
      onCreated(`Transfer ${tajId} of order ${order.orderNumber} was created and sent for approval`);
    } catch (err) {
      setSaveError(err.response?.data?.message || 'Could not create the transfer');
    } finally {
      setSaving(false);
    }
  };
  const sameCustomer = Boolean(order && form.purchaser && digits(form.purchaser.cnic) && digits(form.purchaser.cnic) === digits(order.customer.cnic));

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} fullWidth maxWidth="lg" fullScreen={small} aria-labelledby="transfer-create-title">
      <DialogTitle id="transfer-create-title" sx={{ pr: 6 }}>
        New transfer
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack component="form" direction="row" spacing={1} onSubmit={search} sx={{ mb: 2 }}>
          <TextField size="small" label="Order code" value={orderCode} onChange={(e) => setOrderCode(e.target.value)} autoFocus sx={{ width: 200 }} />
          <Button type="submit" variant="contained" disabled={searching || !orderCode.trim()} startIcon={searching ? <CircularProgress size={14} /> : <SearchIcon />}>
            {searching ? 'Checking…' : 'Search'}
          </Button>
        </Stack>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {!order && !error ? <Alert severity="info">Enter the order code to see the plot, its owner, and whether it is ready for a transfer.</Alert> : null}

        {order ? (
          <Grid container spacing={2}>
            <Section title="Order">
              <Lines rows={[
                ['Order code', order.orderNumber], ['Size', order.size], ['Sector', order.sector], ['Status', order.status],
                ['Payment plan', /^\d+$/.test(order.paymentPlan) ? `${order.paymentPlan}-Year` : order.paymentPlan]
              ]} />
            </Section>
            <Section title="Seller (current owner)">
              <Lines rows={[['Name', order.customer.name], ['CNIC', order.customer.cnic], ['Mobile', order.customer.mobile]]} />
            </Section>
            <Section title="Ready for transfer?">
              <Stack spacing={1}>
                {found.checks.map((c) => {
                  const { Icon, color } = CHECK_ICONS[c.state];
                  return (
                    <Stack key={c.label} direction="row" spacing={1} alignItems="flex-start">
                      <Icon sx={{ color, fontSize: 20 }} />
                      <Box>
                        <Typography variant="caption" color="text.secondary" display="block">{c.label}</Typography>
                        <Typography variant="body2">{c.text}</Typography>
                      </Box>
                    </Stack>
                  );
                })}
              </Stack>
            </Section>

            <Section title="Purchaser">
              <Autocomplete
                size="small" options={customers} value={form.purchaser} filterOptions={(x) => x} loading={lookingUp}
                inputValue={typed}
                onInputChange={(_, v) => setTyped(v)}
                onChange={(_, v) => set('purchaser', v)}
                getOptionLabel={(c) => c.name || ''}
                isOptionEqualToValue={(a, b) => a.tajId === b.tajId}
                noOptionsText={typed.trim().length < 2 ? 'Type a name, CNIC or customer code' : 'No customer found'}
                renderOption={(props, c) => (
                  <li {...props} key={c.tajId}>
                    <Box>
                      <Typography variant="body2">{c.name || 'No name'}</Typography>
                      <Typography variant="caption" color="text.secondary">Code {c.code} | {c.cnic || 'No CNIC'}</Typography>
                    </Box>
                  </li>
                )}
                renderInput={(params) => <TextField {...params} label="Purchaser" placeholder="Name, CNIC or code" />}
              />
              <Box sx={{ my: 1 }}>
                <Lines rows={[['Code', form.purchaser?.code], ['CNIC', form.purchaser?.cnic], ['Mobile', form.purchaser?.mobile]]} />
              </Box>
              {sameCustomer ? <Alert severity="warning" sx={{ mb: 1.5 }}>The purchaser is the current owner.</Alert> : null}
              {inTovus ? (
                <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 1.5 }}>
                  {form.joint.map((c) => <Chip key={c.tajId} size="small" label={`Joint: ${c.name}`} onDelete={() => set('joint', form.joint.filter((x) => x.tajId !== c.tajId))} />)}
                  <Button size="small" onClick={() => setAddingJoint(true)}>Add joint purchaser</Button>
                </Stack>
              ) : null}
              <Autocomplete size="small" options={agents} value={form.through} onChange={(_, v) => set('through', v)}
                renderInput={(params) => <TextField {...params} label="Transferred through" />} />
            </Section>
            <Section title="Transfer">
              <Stack spacing={2}>
                <TextField select size="small" label="Transfer type" value={form.feeId} onChange={(e) => set('feeId', e.target.value)} disabled={!fees.length}
                  helperText={fees.length ? '' : found.feesError ? `The fees could not be read. ${found.feesError}` : `There is no transfer fee for ${order.size || 'this plot size'}. Add it in Transfer Fee first.`}>
                  {fees.map((f) => <MenuItem key={f.tajId} value={f.tajId}>{f.typeName} (Rs {fmtMoney(f.fee)})</MenuItem>)}
                </TextField>
                <Lines rows={[['Transfer fee', fee ? `Rs ${fmtMoney(fee.fee)}` : '']]} />
                <TextField size="small" type="number" label="File opening fee" value={form.openingFee} onChange={(e) => set('openingFee', e.target.value)}
                  inputProps={{ min: 0 }} InputProps={{ startAdornment: <InputAdornment position="start">Rs</InputAdornment> }} />
              </Stack>
            </Section>
            <Section title="Other">
              <TextField fullWidth size="small" multiline minRows={4} label="Notes" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
              <FormControlLabel sx={{ mt: 1 }} control={<Checkbox checked={form.special} onChange={(e) => set('special', e.target.checked)} />} label="Special transfer" />
            </Section>
          </Grid>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Typography variant="body2" color={saveError ? 'error' : 'text.secondary'} sx={{ flex: 1 }}>
          {saveError || (!found ? '' : !inTovus ? 'Transfers are still created in the Taj ERP. Nothing is saved here yet.'
            : blocked ? 'This order cannot be transferred now: see "Ready for transfer?".' : 'The fee is put on the order, due in 30 days, and the transfer goes for approval.')}
        </Typography>
        <Button onClick={onClose} disabled={saving}>Close</Button>
        <Tooltip title={found && !inTovus ? NO_SAVING : ''}>
          <span><Button variant="contained" onClick={create} disabled={!inTovus || blocked || saving || !form.purchaser || !form.feeId}>{saving ? 'Creating…' : 'Create transfer'}</Button></span>
        </Tooltip>
      </DialogActions>
      {addingJoint ? (
        <SocietyCustomerPicker title="Joint purchaser" onClose={() => setAddingJoint(false)}
          onPick={(c) => { setAddingJoint(false); setForm((f) => (f.joint.some((x) => x.tajId === c.tajId) || f.purchaser?.tajId === c.tajId ? f : { ...f, joint: [...f.joint, c] })); }} />
      ) : null}
    </Dialog>
  );
}
