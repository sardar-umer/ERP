import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, CircularProgress, Divider, FormControlLabel, Grid, IconButton, Link, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, ArrowBack as BackIcon, DeleteOutline as DeleteIcon, PersonAdd as NewCustomerIcon, Search as SearchIcon } from '@mui/icons-material';
import api from '../../../services/api';
import SocietyAgentField from './SocietyAgentField';
import SocietyCustomerForm, { CUSTOMERS_URL, useCustomerSetup } from './SocietyCustomerForm';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import { BOOKINGS_URL } from './SocietyPriceList';
import { fmtMoney } from './societyFormat';
import { openFile } from './societyWork';

const messageOf = (err, fallback) => err.response?.data?.message || fallback;
const shrink = { shrink: true };
const unique = (list) => [...new Set(list)];
const planLabel = (p) => (p.years && p.installments
  ? `${p.years}-year · ${p.advancePercent}% advance · ${p.installments} installments every ${p.gapMonths || 3} months`
  : 'Lump sum · all at once');
const plotLabel = (p) => [`Plot ${p.plotNumber}`, p.street && `street ${p.street}`, p.category].filter(Boolean).join(' · ');
const addDays = (day, days) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
let made = 0;
const keyed = (rows) => rows.map((r) => { made += 1; return { ...r, key: made }; });

const START = {
  sector: '', type: '', sizeCode: '', plot: null, planCode: '', orderDate: '', startDate: '', discount: '', downPayment: '', processingFee: '', possession: '',
  categoryAtEnd: true, formNumber: '', referenceNumber: '', agentId: '', employeeCode: '', nextOfKinId: '', comments: ''
};

const Section = ({ title, action, children }) => (
  <Paper variant="outlined" sx={{ p: 2.5, mb: 2 }}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
      <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
      {action}
    </Stack>
    {children}
  </Paper>
);

/** Society Management → Sales Order → New booking: customer, plot, price and the installments it gives. formId: a received form of Form Series, whose details are filled in; it is then shown in a window there (SocietyFormWindows.js) */
export default function SocietyNewBooking({ formId, onBack, onBooked, onSaving }) {
  const [setup, setSetup] = useState(null);
  const customerSetup = useCustomerSetup();
  const [f, setF] = useState(START);
  const [customer, setCustomer] = useState(null);
  const [form, setForm] = useState(null);
  const [choosing, setChoosing] = useState(''); // 'find' | 'new'
  const [plots, setPlots] = useState([]);
  const [price, setPrice] = useState(null);
  const [rows, setRows] = useState([]);
  const [edited, setEdited] = useState(false);
  const [working, setWorking] = useState(false);
  const [priceError, setPriceError] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const latest = useRef(0);
  useEffect(() => { onSaving?.(saving); }, [saving, onSaving]);
  const set = (values) => setF((v) => ({ ...v, ...values }));

  useEffect(() => {
    let here = true;
    const open = async () => {
      const { data: { data: s } } = await api.get(`${BOOKINGS_URL}/setup`);
      const from = formId && s.on && s.canBook ? (await api.get(`${BOOKINGS_URL}/form/${formId}`)).data.data : null;
      if (!here) return;
      const orderDate = s.today || '';
      setF((v) => ({ ...v, orderDate }));
      if (from) {
        const size = s.sizes.find((x) => x.code === from.sizeCode);
        const sector = size?.sector || (s.sizes.some((x) => x.sector === from.sector) ? from.sector : '');
        const plansHere = s.plans.filter((p) => p.catalogue === sector);
        const only = plansHere.length === 1 ? plansHere[0] : null;
        setF((v) => ({
          ...v, formNumber: from.formNumber, referenceNumber: from.referenceNumber, agentId: from.agentId, comments: from.comments,
          sector, type: size?.type || '', sizeCode: size?.code || '', planCode: only?.code || '', startDate: startOf(only, orderDate)
        }));
        setForm({ ...from, noSize: !size });
        if (size) loadPlots(size.code);
        if (from.customerTajId) pickCustomer({ tajId: from.customerTajId });
      }
      setSetup(s);
    };
    open().catch((err) => { if (here) setError(messageOf(err, 'Could not open the booking form')); });
    return () => { here = false; };
  }, [formId]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadPlots = async (code) => {
    setPlots([]);
    if (!code) return;
    try {
      const res = await api.get(`${BOOKINGS_URL}/plots`, { params: { size: code } });
      setPlots(res.data.data.map((p) => ({ ...p, sizeCode: code })));
    } catch (err) {
      setError(messageOf(err, 'Could not load the free plots'));
    }
  };
  const free = plots.filter((p) => p.sizeCode === f.sizeCode);

  const sizes = useMemo(() => setup?.sizes || [], [setup]);
  const inSector = sizes.filter((s) => s.sector === f.sector);
  const ofType = inSector.filter((s) => s.type === f.type);
  const plans = (setup?.plans || []).filter((p) => p.catalogue === f.sector);
  const plan = plans.find((p) => p.code === f.planCode);
  const lumpSum = plan && (!plan.years || !plan.installments);
  const startOf = (p, orderDate) => (p && orderDate ? addDays(orderDate, p.daysToStart ?? 90) : '');

  const pickSize = (sizeCode, values = {}) => { set({ ...values, sizeCode, plot: null, processingFee: '' }); loadPlots(sizeCode); };

  // Price and installments follow every choice. Whatever was typed into the installments is then made again
  const choice = {
    sizeCode: f.sizeCode, plotId: f.plot?.tajId || null, planCode: f.planCode, orderDate: f.orderDate, startDate: f.startDate, discount: f.discount,
    downPayment: f.downPayment, processingFee: f.processingFee, possession: f.possession, categoryAtEnd: f.categoryAtEnd
  };
  const complete = f.sizeCode && f.planCode && f.orderDate && f.startDate;
  const choiceKey = complete ? JSON.stringify(choice) : '';
  const [refreshes, setRefreshes] = useState(0);
  useEffect(() => {
    latest.current += 1;
    const mine = latest.current;
    setPriceError('');
    if (!choiceKey) { setPrice(null); setRows([]); setWorking(false); return undefined; }
    setWorking(true);
    const t = setTimeout(async () => {
      try {
        const res = await api.post(`${BOOKINGS_URL}/preview`, JSON.parse(choiceKey));
        if (mine !== latest.current) return;
        setPrice(res.data.data);
        setRows(keyed(res.data.data.rows));
        setEdited(false);
      } catch (err) {
        if (mine !== latest.current) return;
        setPrice(null);
        setRows([]);
        setPriceError(messageOf(err, 'Could not work out the price'));
      } finally {
        if (mine === latest.current) setWorking(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [choiceKey, refreshes]);

  const changeRow = (key, values) => { setEdited(true); setRows((list) => list.map((r) => (r.key === key ? { ...r, ...values } : r))); };
  const total = Math.round(rows.filter((r) => setup.priceTypes.includes(r.type)).reduce((s, r) => s + (Number(r.amount) || 0), 0) * 100) / 100;
  const extra = rows.filter((r) => !setup.priceTypes.includes(r.type)).reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const difference = price ? Math.round((price.salePrice - total) * 100) / 100 : 0;

  const pickCustomer = async ({ tajId }) => {
    setChoosing('');
    setError('');
    try {
      const c = (await api.get(`${CUSTOMERS_URL}/${tajId}`)).data.data;
      setCustomer(c);
      set({ nextOfKinId: c.contacts.length === 1 ? c.contacts[0].id : '' });
    } catch (err) {
      setError(messageOf(err, 'Could not load the customer'));
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (!customer) { setError('Choose the customer'); return; }
    setSaving(true);
    try {
      const res = await api.post(BOOKINGS_URL, {
        ...choice, customerTajId: customer.tajId, salePrice: price.salePrice, formNumber: f.formNumber, referenceNumber: f.referenceNumber, comments: f.comments,
        agentId: f.agentId, employeeCode: f.employeeCode, nextOfKinId: f.nextOfKinId,
        rows: rows.map(({ type, dueDate, amount }) => ({ type, dueDate, amount: Number(amount) }))
      });
      onBooked(res.data.data.orderNumber);
    } catch (err) {
      setError(messageOf(err, 'Could not save the booking'));
      setSaving(false);
    }
  };

  if (!setup) return error ? <Alert severity="error" action={<Button color="inherit" onClick={onBack}>Back</Button>}>{error}</Alert> : <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (!setup.on || !setup.canBook) {
    return (
      <Alert severity="info" action={<Button color="inherit" onClick={onBack}>Back</Button>}>
        {setup.on ? 'Your role can only view Society Management.' : 'Bookings are still made in the Taj ERP. Making them in Tovus starts on the day of the switch-over.'}
      </Alert>
    );
  }

  const text = (key, label, props = {}, sm = 4) => (
    <Grid item xs={12} sm={sm}>
      <TextField fullWidth size="small" label={label} value={f[key]} onChange={(e) => set({ [key]: e.target.value })} {...props} />
    </Grid>
  );
  const amount = (key, label, placeholder) => text(key, label, {
    type: 'number', inputProps: { min: 0, step: 'any' }, placeholder: placeholder ? String(placeholder) : '0', InputLabelProps: shrink, helperText: Number(f[key]) ? fmtMoney(f[key]) : ' '
  }, 3);
  const select = (key, label, options, onChange, props = {}, sm = 4) => (
    <Grid item xs={12} sm={sm}>
      <TextField fullWidth select required size="small" label={label} value={f[key]} onChange={(e) => onChange(e.target.value)} {...props}>
        {options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
      </TextField>
    </Grid>
  );
  const asOptions = (list) => unique(list).map((v) => ({ value: v, label: v }));

  return (
    <>
    <Box component="form" onSubmit={save}>
      {formId ? null : (
        <>
          <Button startIcon={<BackIcon />} onClick={onBack} sx={{ mb: 2 }}>Back to sales orders</Button>
          <Typography variant="h6" fontWeight={700} sx={{ mb: 2 }}>New booking</Typography>
        </>
      )}
      {form ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          Filled in from the form. Choose the plot{f.planCode ? '' : ' and the payment plan'}, check the rest and save.
          {form.customerTajId ? '' : ' No customer is tagged on this form: choose one below.'}
          {form.noSize ? ` ${form.size ? `The form's size (${[form.sector, form.size].filter(Boolean).join(', ')}) is not on the price list` : 'The form has no size'}: choose it below.` : ''}
          {form.files.length ? <Box>Files from the agent: {form.files.map((x) => <Link key={x.id} component="button" type="button" variant="body2" sx={{ mr: 1.5 }} onClick={() => openFile(`/forms/${form.id}/files/${x.id}`, x.name).catch(() => setError('Could not open the file'))}>{x.name}</Link>)}</Box> : null}
        </Alert>
      ) : null}

      <Section title="Customer" action={(
        <Stack direction="row" spacing={1}>
          <Button size="small" variant="outlined" startIcon={<SearchIcon />} onClick={() => setChoosing('find')}>{customer ? 'Another customer' : 'Find customer'}</Button>
          <Button size="small" startIcon={<NewCustomerIcon />} onClick={() => setChoosing('new')}>New customer</Button>
        </Stack>
      )}>
        {customer ? (
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} sm={6}>
              <Typography fontWeight={600}>{customer.name}</Typography>
              <Typography variant="body2" color="text.secondary">{[`Code ${customer.code}`, customer.cnic, customer.mobile].filter(Boolean).join(' · ')}</Typography>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField fullWidth select size="small" label="Next of kin" value={f.nextOfKinId} onChange={(e) => set({ nextOfKinId: e.target.value })} InputLabelProps={shrink}
                SelectProps={{ displayEmpty: true }} helperText={customer.contacts.length ? '' : 'This customer has no next of kin yet: add one on the customer\'s page'}>
                <MenuItem value="">None</MenuItem>
                {customer.contacts.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}{c.relation ? ` (${c.relation})` : ''}</MenuItem>)}
              </TextField>
            </Grid>
          </Grid>
        ) : <Typography variant="body2" color="text.secondary">Nobody chosen yet.</Typography>}
      </Section>

      <Section title="Booking">
        <Grid container spacing={2}>
          {text('orderDate', 'Booking date', {
            type: 'date', required: true, InputLabelProps: shrink, inputProps: { max: setup.today },
            onChange: (e) => set({ orderDate: e.target.value, startDate: startOf(plan, e.target.value) || f.startDate })
          })}
          {text('formNumber', 'Form number', { required: true, inputProps: { maxLength: 50, readOnly: Boolean(form) } })}
          {text('referenceNumber', 'Note number', { inputProps: { maxLength: 50, readOnly: Boolean(form?.referenceNumber) } })}
          <Grid item xs={12} sm={4}>
            <SocietyAgentField value={f.agentId} current={form?.agentName} onChange={(agentId) => set({ agentId })} />
          </Grid>
          {text('employeeCode', 'Employee code', { inputProps: { maxLength: 50 } })}
          {text('comments', 'Comments', { required: true, inputProps: { maxLength: 1000 } })}
        </Grid>
      </Section>

      <Section title="Plot and price">
        <Grid container spacing={2}>
          {select('sector', 'Sector', asOptions(sizes.map((s) => s.sector)), (sector) => {
            const types = unique(sizes.filter((s) => s.sector === sector).map((s) => s.type));
            pickSize('', { sector, type: types.length === 1 ? types[0] : '', planCode: '', startDate: '' });
          })}
          {select('type', 'Type', asOptions(inSector.map((s) => s.type)), (type) => pickSize('', { type }), { disabled: !f.sector })}
          {select('sizeCode', 'Size', ofType.map((s) => ({ value: s.code, label: `${s.size} · Rs ${fmtMoney(s.price)}` })), (code) => pickSize(code), { disabled: !f.type })}
          <Grid item xs={12} sm={6}>
            <Autocomplete size="small" options={free} value={f.plot} disabled={!f.sizeCode} onChange={(_, plot) => set({ plot })} getOptionLabel={plotLabel}
              isOptionEqualToValue={(a, b) => a.tajId === b.tajId} renderOption={(props, p) => <li {...props} key={p.tajId}>{plotLabel(p)}</li>} noOptionsText="No free plot of this size"
              renderInput={(params) => <TextField {...params} label="Plot" helperText={f.sizeCode ? `${free.length} free. Without a plot, the order waits for one.` : ' '} />} />
          </Grid>
          {select('planCode', 'Payment plan', plans.map((p) => ({ value: p.code, label: planLabel(p) })), (planCode) => {
            set({ planCode, startDate: startOf(plans.find((p) => p.code === planCode), f.orderDate), downPayment: '' });
          }, { disabled: !f.sector, helperText: f.sector && !plans.length ? `${f.sector} has no active payment plan` : ' ' }, 6)}
          {text('startDate', 'First installment', { type: 'date', required: true, InputLabelProps: shrink, inputProps: { min: f.orderDate } }, 3)}
          {amount('discount', 'Discount (Rs)')}
          {lumpSum ? null : amount('downPayment', 'Down payment (Rs)', plan && price ? Math.round((price.salePrice * plan.advancePercent) / 100) : '')}
          {amount('processingFee', 'Processing fee (Rs)', price?.processingFee)}
          {lumpSum ? null : amount('possession', 'On possession (Rs)')}
          {!lumpSum && f.plot?.percent ? (
            <Grid item xs={12} sm={6}>
              <FormControlLabel control={<Checkbox checked={f.categoryAtEnd} onChange={(e) => set({ categoryAtEnd: e.target.checked })} />}
                label={`Extra price of the ${f.plot.category} plot is paid at the end`} />
            </Grid>
          ) : null}
        </Grid>
        {priceError ? <Alert severity="error" sx={{ mt: 2 }}>{priceError}</Alert> : null}
        {price ? (
          <Stack direction="row" spacing={3} useFlexGap flexWrap="wrap" sx={{ mt: 2, opacity: working ? 0.5 : 1 }}>
            {[['Price', price.listPrice], price.categoryCharges ? [`Plot category (+${price.categoryPercent}%)`, price.categoryCharges] : null, price.discount ? ['Discount', -price.discount] : null, ['Sale price', price.salePrice]]
              .filter(Boolean).map(([label, value]) => (
                <Box key={label}>
                  <Typography variant="caption" color="text.secondary">{label}</Typography>
                  <Typography fontWeight={label === 'Sale price' ? 700 : 400}>Rs {fmtMoney(value)}</Typography>
                </Box>
              ))}
          </Stack>
        ) : null}
      </Section>

      <Section title="Installments" action={price ? (
        <Stack direction="row" spacing={1}>
          {edited ? <Button size="small" onClick={() => { setRows(keyed(price.rows)); setEdited(false); }}>Back to the plan</Button> : null}
          <Button size="small" startIcon={<AddIcon />} onClick={() => { setEdited(true); setRows((list) => [...list, ...keyed([{ type: 'Principal', dueDate: list.at(-1)?.dueDate || f.startDate, amount: '' }])]); }}>Add row</Button>
        </Stack>
      ) : null}>
        {!price ? <Typography variant="body2" color="text.secondary">{working ? 'Working it out…' : 'They are made when the size and the payment plan are chosen.'}</Typography> : (
          <>
            <TableContainer sx={{ maxHeight: 480 }}>
              <Table size="small" stickyHeader sx={{ '& td, & th': { px: 1 } }}>
                <TableHead>
                  <TableRow><TableCell>#</TableCell><TableCell>Payment type</TableCell><TableCell>Due date</TableCell><TableCell>Amount (Rs)</TableCell><TableCell /></TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r, k) => (
                    <TableRow key={r.key}>
                      <TableCell>{k + 1}</TableCell>
                      <TableCell sx={{ minWidth: 170 }}>
                        <TextField select fullWidth size="small" value={r.type} onChange={(e) => changeRow(r.key, { type: e.target.value })} inputProps={{ 'aria-label': `Payment type of row ${k + 1}` }}>
                          {setup.types.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
                        </TextField>
                      </TableCell>
                      <TableCell><TextField required type="date" size="small" value={r.dueDate} onChange={(e) => changeRow(r.key, { dueDate: e.target.value })} inputProps={{ 'aria-label': `Due date of row ${k + 1}` }} /></TableCell>
                      <TableCell sx={{ minWidth: 130 }}>
                        <TextField required type="number" size="small" value={r.amount} onChange={(e) => changeRow(r.key, { amount: e.target.value })} inputProps={{ min: 1, step: 'any', 'aria-label': `Amount of row ${k + 1}` }} />
                      </TableCell>
                      <TableCell align="right">
                        <Tooltip title="Take this row off">
                          <IconButton size="small" aria-label={`Take row ${k + 1} off`} onClick={() => { setEdited(true); setRows((list) => list.filter((x) => x.key !== r.key)); }}><DeleteIcon fontSize="small" /></IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <Divider sx={{ my: 1.5 }} />
            <Typography variant="body2">
              Towards the sale price: <b>Rs {fmtMoney(total)}</b> of Rs {fmtMoney(price.salePrice)}{extra ? ` · on top of it: Rs ${fmtMoney(extra)}` : ''}
            </Typography>
            {difference ? <Alert severity="warning" sx={{ mt: 1 }}>Rs {fmtMoney(Math.abs(difference))} {difference > 0 ? 'is missing' : 'is too much'}: the installments have to add up to the sale price.</Alert> : null}
          </>
        )}
      </Section>

      {error ? (
        <Alert severity="error" sx={{ mb: 2 }} action={/price has changed|not free|just booked/.test(error) ? (
          <Button color="inherit" size="small" onClick={() => { setError(''); set({ plot: null }); loadPlots(f.sizeCode); setRefreshes((n) => n + 1); }}>Load again</Button>
        ) : null}>{error}</Alert>
      ) : null}
      <Stack direction="row" spacing={1} justifyContent="flex-end" sx={formId ? { position: 'sticky', bottom: -16, zIndex: 3, mx: -3, px: 3, py: 1.5, bgcolor: 'background.paper', borderTop: 1, borderColor: 'divider' } : undefined}>
        <Button onClick={onBack} disabled={saving}>Cancel</Button>
        <Button type="submit" variant="contained" disabled={saving || working || !price || Boolean(difference)}>{saving ? <CircularProgress size={20} /> : formId ? 'Create Sales Order' : 'Save booking'}</Button>
      </Stack>

    </Box>
    {/* Outside the booking form: these windows are forms themselves */}
    {choosing === 'find' ? <SocietyCustomerPicker title="Find customer" onPick={pickCustomer} onClose={() => setChoosing('')} /> : null}
    {choosing === 'new' ? <SocietyCustomerForm setup={customerSetup} onSaved={pickCustomer} onClose={() => setChoosing('')} /> : null}
    </>
  );
}
