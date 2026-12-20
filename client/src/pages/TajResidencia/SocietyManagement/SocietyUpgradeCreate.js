import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, InputAdornment,
  MenuItem, Paper, Stack, TextField, Typography
} from '@mui/material';
import { Close as CloseIcon, Search as SearchIcon } from '@mui/icons-material';
import api from '../../../services/api';
import useSocietyOrder from './useSocietyOrder';
import { OrderAlerts, OrderSummary } from './SocietyOrderParts';
import { useSave } from './SocietyOrderRequestWindows';
import { UPGRADE, requestsUrl } from './societyOrderRequestKinds';
import { directionText, plotText } from './societyUpgradeText';
import { fmtDay, fmtMoney } from './societyFormat';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const plain = (v) => v.replace(/[,\s]/g, '');
// Charged beside the plot's price; the server works with the same rule
const BESIDE_PRICE = /fee|charges|tax|refund|additional land|feature/i;

/** The change of one request in a list */
export const ChangeCell = ({ change: c }) => {
  if (!c) return <Typography variant="body2" color="text.secondary">Not given by the Taj ERP</Typography>;
  return (
    <>
      <Chip size="small" variant="outlined" color={c.direction === 'upgrade' ? 'success' : 'warning'} label={directionText(c)} />
      <Typography variant="body2">{plotText(c.from)} → <b>{plotText(c.to)}</b></Typography>
      <Typography variant="caption" color="text.secondary">Difference {c.difference < 0 ? '− ' : ''}Rs {fmtMoney(Math.abs(c.difference))}</Typography>
    </>
  );
};

const Figure = ({ label, value, strong }) => (
  <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.75, borderTop: 1, borderColor: 'divider' }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={strong ? 700 : 400} color={strong ? 'primary.main' : undefined}>{value}</Typography>
  </Stack>
);

/** Create an upgrade or downgrade request: find the order, choose the new plot and its price */
export default function SocietyUpgradeCreate({ onClose, onSaved }) {
  const [typed, setTyped] = useState('');
  const [orderCode, setOrderCode] = useState('');
  const [choices, setChoices] = useState([]);
  const [form, setForm] = useState({ direction: 'upgrade', sector: '', size: '', plotNumber: '', price: '', charges: '', narration: '' });
  const { data, loading, error: orderError } = useSocietyOrder(orderCode);
  const { busy, error, save } = useSave(onSaved);
  const set = (change) => setForm((f) => ({ ...f, ...change }));
  useEffect(() => {
    // Sector and size can still be typed without them
    api.get(`${requestsUrl(UPGRADE)}/choices`).then((res) => setChoices(res.data.data)).catch(() => {});
  }, []);

  const order = data?.order;
  const detail = data?.detail;
  const ready = order && detail && !loading && typed.trim() === orderCode;
  const sectors = useMemo(() => [...new Set(choices.map((c) => c.sector))], [choices]);
  const sizes = useMemo(() => [...new Set(choices.filter((c) => !form.sector || c.sector === form.sector).map((c) => c.size))], [choices, form.sector]);
  const guides = choices.filter((c) => c.sector === form.sector && c.size === form.size && c.price);
  const guide = guides.find((c) => c.type === order?.orderType) || guides[0];

  const price = plain(form.price);
  const charges = plain(form.charges);
  const priceOk = !price || AMOUNT.test(price);
  const chargesOk = !charges || AMOUNT.test(charges);
  const present = detail ? detail.salePrice || detail.listPrice : 0;
  const paid = detail ? detail.installments.filter((i) => !BESIDE_PRICE.test(i.type || '')).reduce((s, i) => s + i.paid, 0) : 0;
  const hasPrice = ready && present > 0 && Number(price) > 0 && priceOk && chargesOk;
  const difference = Number(price) - present;
  const balance = Number(price) + Number(charges || 0) - paid;
  const wrongWay = hasPrice && (form.direction === 'upgrade' ? difference < 0 : difference > 0);
  const closed = order && !UPGRADE.usualStatus.test(order.status || '');
  const submit = () => save(
    () => api.post(requestsUrl(UPGRADE), { ...form, order: orderCode, price, charges: charges || '0' }),
    `${form.direction === 'upgrade' ? 'Upgrade' : 'Downgrade'} request of order ${orderCode} created`
  );
  const money = { startAdornment: <InputAdornment position="start">Rs</InputAdornment> };

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="lg" aria-labelledby="upgrade-create-title">
      <DialogTitle id="upgrade-create-title" sx={{ pr: 6 }}>
        Create UP/Downgrade Request
        <IconButton aria-label="Close window" disabled={busy} onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack component="form" direction="row" spacing={1} justifyContent="center" sx={{ mb: 2 }} onSubmit={(e) => { e.preventDefault(); setOrderCode(typed.trim()); }}>
          <TextField autoFocus size="small" label="Select Order" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <Button type="submit" variant="outlined" aria-label="Search order" disabled={loading || !typed.trim()}>{loading ? <CircularProgress size={20} /> : <SearchIcon />}</Button>
        </Stack>
        {orderError ? <Alert severity="error" sx={{ mb: 2 }}>{orderError}</Alert> : null}
        {closed ? <Alert severity="warning" sx={{ mb: 2 }}>This order is &quot;{order.status || 'without status'}&quot; in the Taj ERP. Check it before making a request.</Alert> : null}
        {data ? <OrderAlerts data={data} /> : null}
        {ready && !present ? <Alert severity="error" sx={{ mb: 2 }}>The Taj ERP has no price for this order, so the difference cannot be worked out.</Alert> : null}
        <OrderSummary data={data} />

        <Typography variant="h6" textAlign="center" color="error.main" sx={{ mt: 4, mb: 2 }}>UP/Downgrade Details</Typography>
        <Grid container spacing={2}>
          <Grid item xs={12} md={7}>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <TextField select fullWidth label="Request" value={form.direction} onChange={(e) => set({ direction: e.target.value })}>
                  <MenuItem value="upgrade">Upgrade</MenuItem>
                  <MenuItem value="downgrade">Downgrade</MenuItem>
                </TextField>
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth label="New Plot Number (if known)" value={form.plotNumber} inputProps={{ maxLength: 100 }} onChange={(e) => set({ plotNumber: e.target.value })} />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Autocomplete freeSolo options={sectors} inputValue={form.sector} onInputChange={(_, v) => set({ sector: v })} renderInput={(p) => <TextField {...p} required label="New Sector" />} />
              </Grid>
              <Grid item xs={12} sm={6}>
                <Autocomplete freeSolo options={sizes} inputValue={form.size} onInputChange={(_, v) => set({ size: v })} renderInput={(p) => <TextField {...p} required label="New Plot Size" />} />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField required fullWidth label="New Price" value={form.price} error={!priceOk} InputProps={money} onChange={(e) => set({ price: e.target.value })}
                  helperText={priceOk ? guide ? `Last order of this size: Rs ${fmtMoney(guide.price)} (order ${guide.priceOrder}, ${fmtDay(guide.priceDate)})` : 'After discount' : 'Enter an amount, for example 2100000'} />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField fullWidth label="Upgrade/Downgrade Charges" value={form.charges} error={!chargesOk} InputProps={money} helperText={chargesOk ? 'Leave empty if there are none' : 'Enter an amount, for example 25000'} onChange={(e) => set({ charges: e.target.value })} />
              </Grid>
              <Grid item xs={12}>
                <TextField required fullWidth multiline label="Notes" value={form.narration} inputProps={{ maxLength: 2000 }} helperText="Shown to the approvers as the narration" onChange={(e) => set({ narration: e.target.value })} />
              </Grid>
            </Grid>
          </Grid>
          <Grid item xs={12} md={5}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography fontWeight={700} sx={{ pb: 1 }}>Price</Typography>
              <Figure label="Present price (after discount)" value={ready && present ? `Rs ${fmtMoney(present)}` : '—'} />
              <Figure label="New price" value={hasPrice ? `Rs ${fmtMoney(price)}` : '—'} />
              <Figure strong label="Difference" value={hasPrice ? `${difference < 0 ? '− ' : ''}Rs ${fmtMoney(Math.abs(difference))}` : '—'} />
              <Figure label="Charges" value={hasPrice ? `Rs ${fmtMoney(charges)}` : '—'} />
              <Figure label="Paid towards the plot" value={ready ? `Rs ${fmtMoney(paid)}` : '—'} />
              <Figure strong label={hasPrice && balance < 0 ? 'To give back to the customer' : 'Balance on the new plot'} value={hasPrice ? `Rs ${fmtMoney(Math.abs(balance))}` : '—'} />
              <Typography variant="caption" color="text.secondary">Paid leaves out fees, charges, taxes and the feature price. Surcharge is not counted.</Typography>
            </Paper>
            {wrongWay ? <Alert severity="warning" sx={{ mt: 2 }}>The new price is {difference > 0 ? 'higher' : 'lower'} than the present one. Choose {difference > 0 ? 'Upgrade' : 'Downgrade'}.</Alert> : null}
          </Grid>
        </Grid>
        {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button variant="outlined" disabled={busy} onClick={onClose}>Close</Button>
        <Button variant="contained" onClick={submit} disabled={busy || !hasPrice || wrongWay || !form.sector.trim() || !form.size.trim() || !form.narration.trim()}>Create Request</Button>
      </DialogActions>
    </Dialog>
  );
}
