import React, { useEffect, useState } from 'react';
import { Alert, Autocomplete, Box, Button, CircularProgress, Grid, Stack, TextField, Typography } from '@mui/material';
import api from '../../../services/api';
import { FormWindow, Reason } from './SocietyCharges';
import { ReasonWindow, makeField } from './SocietyWorkParts';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import { fmtDay, fmtMoney } from './societyFormat';
import { WORK_URL, messageOf } from './societyWork';

const urlOf = (orderNumber, what) => `${WORK_URL}/orders/${orderNumber}/${what}`;
const NONE = { value: '', label: 'None' };

/** A window that sends one change of the order with its reason */
function Change({ title, button, order, what, body, done, children, start, optional }) {
  const [reason, setReason] = useState('');
  const { onSaved, onClose, ...props } = start;
  const save = async () => {
    const { data } = await api.put(urlOf(order.orderNumber, what), { ...body, reason });
    onSaved(typeof done === 'function' ? done(data.data) : done);
  };
  return (
    <FormWindow title={title} button={button} onSave={save} onClose={onClose} {...props}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {children}
        {optional ? null : <Grid item xs={12}><Reason value={reason} onChange={setReason} /></Grid>}
      </Grid>
    </FormWindow>
  );
}

export function InfoWindow({ order, detail, setup, ...start }) {
  const [f, setF] = useState({
    formNumber: detail?.formNumber || '', referenceNumber: detail?.referenceNumber || '', agentId: setup.agentId ?? '', referralEmployeeCode: detail?.referralEmployeeCode || '', comments: detail?.comments || order.comments || ''
  });
  const field = makeField(f, setF);
  const agents = setup.agents.map((a) => ({ value: a.id, label: a.name }));
  if (setup.agentId && !agents.some((a) => a.value === setup.agentId)) agents.unshift({ value: setup.agentId, label: order.agentName });
  return (
    <Change title={`Sales information of order ${order.orderCode}`} button="Save changes" order={order} what="info" body={{ ...f, agentId: f.agentId || null }} done="The sales information was changed" start={start} optional>
      {field('formNumber', 'Form number')}
      {field('referenceNumber', 'Note number')}
      {field('agentId', 'Agent', { choices: [NONE, ...agents], helperText: setup.agentId === null && order.agentName ? `Now ${order.agentName}, who is not on the list` : undefined })}
      {field('referralEmployeeCode', 'Referral employee code')}
      {field('comments', 'Comments', { sm: 12, multiline: true, minRows: 3 })}
    </Change>
  );
}

export function CustomerWindow({ order, ...start }) {
  const [customer, setCustomer] = useState(null);
  if (!customer) return <SocietyCustomerPicker title={`Whose order is ${order.orderCode}?`} onPick={setCustomer} onClose={start.onClose} />;
  return (
    <Change title={`Change the customer of order ${order.orderCode}`} button="Change customer" order={order} what="customer" body={{ customerTajId: customer.tajId }} done={`The order belongs to ${customer.name}`} start={start}>
      <Grid item xs={12}>
        <Typography>From <b>{order.customerName || 'nobody'}</b> to <b>{customer.name}</b> ({customer.cnic}).</Typography>
        <Button size="small" onClick={() => setCustomer(null)}>Choose somebody else</Button>
        <Alert severity="warning" sx={{ mt: 1 }}>Only to correct a mistake. When a plot is sold or given to somebody else, use Transfer.</Alert>
      </Grid>
    </Change>
  );
}

export function PriceWindow({ order, setup, ...start }) {
  const [f, setF] = useState({ listPrice: setup.price.listPrice, categoryCharges: setup.price.categoryCharges, discount: setup.price.discount });
  const field = makeField(f, setF);
  const salePrice = (Number(f.listPrice) || 0) + (Number(f.categoryCharges) || 0) - (Number(f.discount) || 0);
  const number = { type: 'number', sm: 4, inputProps: { min: 0, step: 'any' } };
  const { categoryPercent, installments } = setup.price;
  return (
    <Change title={`Price of order ${order.orderCode}`} button="Save price" order={order} what="price" body={f} start={start}
      done={(r) => `The sale price is Rs ${fmtMoney(r.salePrice)}${Math.abs(r.salePrice - r.installments) > 1 ? `. The installments still add up to Rs ${fmtMoney(r.installments)}: correct them under "Installments and payments"` : ''}`}>
      {field('listPrice', 'List price (Rs)', { ...number, required: true })}
      {field('categoryCharges', 'Category charges (Rs)', { ...number, helperText: categoryPercent ? `${categoryPercent}% = ${fmtMoney((Number(f.listPrice) * categoryPercent) / 100)}` : undefined })}
      {field('discount', 'Discount (Rs)', number)}
      <Grid item xs={12}>
        <Typography>Sale price: <b>Rs {fmtMoney(salePrice)}</b>, now Rs {fmtMoney(setup.price.salePrice)}</Typography>
        <Typography variant="body2" color="text.secondary">The installments (Rs {fmtMoney(installments)}) are not changed by this.</Typography>
      </Grid>
    </Change>
  );
}

export function PlanWindow({ order, setup, ...start }) {
  const [f, setF] = useState({ planCode: '' });
  return (
    <Change title={`Payment plan of order ${order.orderCode}`} button="Save plan" order={order} what="plan" body={f} done="The payment plan was changed. Its installments stay as they are." start={start}>
      {makeField(f, setF)('planCode', 'Payment plan', { sm: 12, required: true, choices: setup.plans.filter((p) => p.code !== order.planCode).map((p) => ({ value: p.code, label: p.name })) })}
      <Grid item xs={12}><Typography variant="body2" color="text.secondary">Installments already on the order are not changed: correct them under &quot;Installments and payments&quot;.</Typography></Grid>
    </Change>
  );
}

export function StatusWindow({ order, setup, ...start }) {
  const [f, setF] = useState({ status: '' });
  return (
    <Change title={`Status of order ${order.orderCode}`} button="Change status" order={order} what="status" body={f} done={`The order is "${f.status}"`} start={start}>
      {makeField(f, setF)('status', `New status, now "${order.status || 'none'}"`, { sm: 12, required: true, choices: setup.status.choices })}
    </Change>
  );
}

export function TillWindow({ order, detail, ...start }) {
  const [f, setF] = useState({ date: detail?.restrictedTill?.slice(0, 10) || '' });
  return (
    <Change title={`Restrict order ${order.orderCode} till a day`} button="Save" order={order} what="restricted-till" body={f} done={f.date ? `The order is restricted till ${fmtDay(f.date)}` : 'The order is no longer restricted'} start={start}>
      {makeField(f, setF)('date', 'Restricted till', { sm: 12, type: 'date', helperText: 'No transfer, buyback or merger before this day. Empty = not restricted.' })}
    </Change>
  );
}

export const HiddenWindow = ({ order, hide, onSaved, onClose }) => (
  <ReasonWindow title={hide ? `Hide order ${order.orderCode}?` : `Show order ${order.orderCode} again?`} button={hide ? 'Hide' : 'Show again'} color={hide ? 'error' : undefined} onClose={onClose}
    text={hide ? 'It is left out of every list and report. It can be shown again from "Hidden orders".' : 'It comes back on every list and report.'}
    onSave={async (reason) => { await api.put(urlOf(order.orderNumber, 'hidden'), { hidden: hide, reason }); onSaved(`Order ${order.orderCode} is ${hide ? 'hidden' : 'shown again'}`); }} />
);

/** Give an order its plot, give it another one, or take it off */
export function OrderPlotWindow({ orderNumber, onSaved, onClose }) {
  const [setup, setSetup] = useState(null);
  const [order, setOrder] = useState(null);
  const [sector, setSector] = useState('');
  const [free, setFree] = useState(null);
  const [plot, setPlot] = useState(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [takingOff, setTakingOff] = useState(false);
  useEffect(() => {
    let here = true;
    Promise.all([api.get(`${WORK_URL}/orders/${orderNumber}`), api.get('/taj-residencia/society-management/sales-orders/search', { params: { order: orderNumber, customer: '', page: 1, limit: 25 } })])
      .then(([s, o]) => { if (here) { setSetup(s.data.data); setOrder(o.data.data.orders.find((x) => x.orderNumber === Number(orderNumber)) || { orderNumber, orderCode: String(orderNumber) }); } })
      .catch((err) => { if (here) setError(messageOf(err, 'Could not read this order')); });
    return () => { here = false; };
  }, [orderNumber]);
  useEffect(() => {
    let here = true;
    setPlot(null);
    api.get(urlOf(orderNumber, 'plots'), { params: { sector } })
      .then((res) => { if (here) setFree(res.data.data); })
      .catch((err) => { if (here) setError(messageOf(err, 'Could not read the free plots')); });
    return () => { here = false; };
  }, [orderNumber, sector]);

  const has = order?.plotNumber;
  if (takingOff) {
    return (
      <ReasonWindow title={`Take plot ${has} off order ${order.orderCode}?`} button="Take off" color="error" text="The plot becomes free and the order waits for a plot again." onClose={() => setTakingOff(false)}
        onSave={async (why) => { await api.post(urlOf(orderNumber, 'plot/take-off'), { reason: why }); onSaved(`Plot ${has} was taken off order ${order.orderCode}`); }} />
    );
  }
  const save = async () => {
    const { data } = await api.post(urlOf(orderNumber, 'plot'), { plotId: plot?.tajId, reason });
    const r = data.data;
    onSaved(`Order ${orderNumber} has plot ${r.plotNumber}${r.percent ? `. A ${r.category} plot costs ${r.percent}% more: change the price in Order Master if it applies` : ''}`);
  };
  return (
    <FormWindow title={has ? `Another plot for order ${order.orderCode}` : `A plot for order ${orderNumber}`} button="Give this plot" onSave={save} onClose={onClose}>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {!error && (!setup || !free) ? <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress /></Box> : null}
      {setup && free ? (
        <Grid container spacing={2} sx={{ pt: 1 }}>
          <Grid item xs={12}>
            <Typography>{[order.customerName, free.size, free.type, order.block].filter(Boolean).join(', ')}{has ? <>. Now plot <b>{has}</b>.</> : null}</Typography>
            {setup.busy ? <Alert severity="warning" sx={{ mt: 1 }}>{setup.busy}</Alert> : null}
          </Grid>
          {makeField({ sector: free.sector }, () => {})('sector', 'Sector', { choices: [...new Set([free.sector, ...free.sectors])], onChange: (e) => setSector(e.target.value) })}
          <Grid item xs={12} sm={6}>
            <Autocomplete size="small" options={free.plots} value={plot} onChange={(_, v) => setPlot(v)} isOptionEqualToValue={(a, b) => a.tajId === b.tajId} getOptionLabel={(p) => p.plotNumber}
              noOptionsText="No free plot of this size here"
              renderOption={(props, p) => (
                <li {...props} key={p.tajId}>
                  <Stack><span>{p.plotNumber}</span><Typography variant="caption" color="text.secondary">{[p.street && `Street ${p.street}`, p.category, p.percent && `+${p.percent}%`].filter(Boolean).join(' · ')}</Typography></Stack>
                </li>
              )}
              renderInput={(params) => <TextField {...params} required label={`Free plots (${free.plots.length})`} />} />
          </Grid>
          {has ? <Grid item xs={12}><Reason value={reason} onChange={setReason} /></Grid> : null}
          {has && setup.may.change ? <Grid item xs={12}><Button color="error" size="small" onClick={() => setTakingOff(true)}>Take plot {has} off instead</Button></Grid> : null}
        </Grid>
      ) : null}
    </FormWindow>
  );
}
