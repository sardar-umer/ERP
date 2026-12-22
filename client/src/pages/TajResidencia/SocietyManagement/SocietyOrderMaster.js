import React, { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, Link, Paper, Stack, Typography } from '@mui/material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import SocietyOrderFinder from './SocietyOrderFinder';
import { Lines, OrderFinance, planOf } from './SocietyOrderParts';
import { ChangeLog, useWorkSetup } from './SocietyWorkParts';
import { CustomerWindow, HiddenWindow, InfoWindow, OrderPlotWindow, PlanWindow, PriceWindow, StatusWindow, TillWindow } from './SocietyOrderEditWindows';
import { fmtDateTime, fmtDay, fmtMoney, planText } from './societyFormat';
import { WORK_URL, messageOf } from './societyWork';

const WINDOWS = { info: InfoWindow, customer: CustomerWindow, price: PriceWindow, plan: PlanWindow, status: StatusWindow, till: TillWindow };

/** The changes staff can make, once Tovus keeps the orders */
function OrderActions({ order, detail, setup, onSaved }) {
  const [open, setOpen] = useState('');
  const [message, setMessage] = useState('');
  const { may, busy, isClosed, status } = setup;
  const saved = (text) => { setOpen(''); setMessage(text); onSaved(); };
  const close = () => setOpen('');
  const start = (what) => { setMessage(''); setOpen(what); };
  const Window = WINDOWS[open];
  const free = !busy && !isClosed;
  const buttons = [
    ['info', 'Sales information', may.save], ['plot', order.plotNumber ? 'Change plot' : 'Give a plot', free && (order.plotNumber ? may.change : may.save)], ['customer', 'Customer', may.change && free], ['price', 'Price', may.change && free],
    ['plan', 'Payment plan', may.change && free], ['status', 'Status', may.change && status.choices.length > 0], ['till', 'Restricted till', may.change && free], ['hidden', setup.isHidden ? 'Show again' : 'Hide order', may.change && !busy]
  ].filter(([, , can]) => can);
  return (
    <Box sx={{ mb: 2 }}>
      {setup.isHidden ? <Alert severity="warning" sx={{ mb: 1 }}>This order is hidden: it is on no list or report.</Alert> : null}
      {busy ? <Alert severity="info" sx={{ mb: 1 }}>{busy}. Until that is finished only the sales information can be changed.</Alert> : null}
      {!busy && may.change && !status.choices.length && status.why ? <Alert severity="info" sx={{ mb: 1 }}>{status.why}.</Alert> : null}
      {message ? <Alert severity="success" sx={{ mb: 1 }} onClose={() => setMessage('')}>{message}</Alert> : null}
      {buttons.length ? (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
          <Typography variant="body2" color="text.secondary">Change:</Typography>
          {buttons.map(([key, label]) => <Button key={key} size="small" variant="outlined" color={key === 'hidden' && !setup.isHidden ? 'error' : 'primary'} onClick={() => start(key)}>{label}</Button>)}
        </Stack>
      ) : null}
      {Window ? <Window order={order} detail={detail} setup={setup} onSaved={saved} onClose={close} /> : null}
      {open === 'plot' ? <OrderPlotWindow orderNumber={order.orderNumber} onSaved={saved} onClose={close} /> : null}
      {open === 'hidden' ? <HiddenWindow order={order} hide={!setup.isHidden} onSaved={saved} onClose={close} /> : null}
    </Box>
  );
}

/** Everything known about the order itself */
function OrderRecord({ order, detail, refresh }) {
  const [setup, readSetup] = useWorkSetup(`/orders/${order.orderNumber}`);
  const plan = detail ? planOf(detail) : null;
  const has = Boolean(detail?.hasDetails);
  const money = (n) => (has ? fmtMoney(n) : '—');
  const percent = (n) => (has ? `${fmtMoney(n)}%` : '—');
  return (
    <>
      {setup.on ? <OrderActions order={order} detail={detail} setup={setup} onSaved={() => { refresh(); readSetup(); }} /> : (
        <Alert severity="info" sx={{ mb: 2 }}>View only. Orders are still changed in the Taj ERP; the changes then show here.</Alert>
      )}
      <Grid container spacing={4}>
        <Lines title="Order" rows={[
          ['Order number', order.orderCode],
          ['Status', order.status],
          ['Order date', fmtDay(order.orderDate)],
          ['Form #', detail?.formNumber],
          ['Ref #', detail?.referenceNumber],
          ['Project', detail?.project],
          ['Restricted till', fmtDay(detail?.restrictedTill)],
          ['Comments', detail?.comments || order.comments]
        ]} />
        <Lines title="Customer" rows={[
          ['Customer name', order.customerTajId ? (
            <Link component={RouterLink} color="inherit" to={`${SOCIETY_BASE_PATH}/customers?view=${order.customerTajId}`}>{order.customerName || 'No name'}</Link>
          ) : order.customerName],
          ['Customer code', order.customerCode],
          ['CNIC', order.cnic],
          ['Contact', detail?.mobile],
          ['Customer type', detail?.customerType],
          ['Associate', order.isAssociate ? 'Yes' : 'No']
        ]} />
        <Lines title="Plot" rows={[
          ['Sector', order.block],
          ['Plot type', order.orderType],
          ['Plot size', order.plotSize],
          ['Plot number', order.plotNumber],
          ['Street', detail?.plotStreet],
          ['Category', detail?.plotCategory],
          ['Item code', detail?.itemCode || order.itemCode],
          ['Taj plot ID', detail?.tajPlotId]
        ]} />
        <Lines title="Price (Rs)" rows={[
          ['List price', money(detail?.listPrice)],
          ['Discount percent', percent(detail?.discountPercent)],
          ['Discount value', money(detail?.discountValue)],
          ['Discount amount', money(detail?.discount)],
          ['Sale price', money(detail?.salePrice)],
          ['Processing fee', money(detail?.processingFee)]
        ]} />
        <Lines title="Payment plan" rows={[
          ['Plan', planText(order)],
          ['Down payment (Rs)', money(detail?.downPayment)],
          ['Installment start', fmtDay(detail?.installmentStartDate)],
          ['No of installments', plan?.count],
          ['Per installment (Rs)', plan?.amount ? fmtMoney(plan.amount) : '—']
        ]} />
        <Lines title="Agent and referral" rows={[
          ['Agent name', order.agentName || detail?.agentShortName],
          ['Commission percent', percent(detail?.commissionPercent)],
          ['Commission value (Rs)', money(detail?.commissionValue)],
          ['Referral employee code', detail?.referralEmployeeCode],
          ['Referral CNIC', detail?.referralCnic],
          ['Created by', detail?.enteredBy],
          ['Created on', fmtDay(order.createdDate)]
        ]} />
      </Grid>
      {setup.log?.length ? <Paper variant="outlined" sx={{ p: 2, mt: 3 }}><ChangeLog log={setup.log} newestFirst={false} /></Paper> : null}
    </>
  );
}

const VIEWS = [
  { value: 'order', label: 'Order', render: ({ order, detail, refresh }) => <OrderRecord key={order.orderNumber} order={order} detail={detail} refresh={refresh} /> },
  { value: 'finance', label: 'Installments and payments', render: ({ order, detail, refresh }) => (detail ? <OrderFinance order={order} detail={detail} onChanged={refresh} /> : null) }
];

function HiddenOrders({ onClose }) {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setOrders((await api.get(`${WORK_URL}/orders/hidden`)).data.data);
    } catch (err) {
      setError(messageOf(err, 'Could not load the hidden orders'));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Hidden orders</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error">{error}</Alert> : null}
        {!orders && !error ? <Box sx={{ textAlign: 'center', py: 3 }}><CircularProgress /></Box> : null}
        {orders && !orders.length ? <Typography color="text.secondary">No order is hidden.</Typography> : null}
        <Stack spacing={1}>
          {(orders || []).map((o) => (
            <Typography key={o.orderNumber}>
              <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${o.orderNumber}`} onClick={onClose}>{o.orderCode}</Link>
              {' '}{[o.customerName, o.block, o.plotNumber, o.status].filter(Boolean).join(', ')}, hidden {fmtDateTime(o.hiddenAt)}
            </Typography>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

/** Society Management → Ops → Order Master: the full record of an order, changed here from the switch-over on */
export default function SocietyOrderMaster() {
  const [{ on }] = useWorkSetup('/inventory/setup');
  const [showHidden, setShowHidden] = useState(false);
  return (
    <>
      {on ? <Box sx={{ textAlign: 'right', mb: 1 }}><Button size="small" onClick={() => setShowHidden(true)}>Hidden orders</Button></Box> : null}
      <SocietyOrderFinder views={VIEWS} />
      {showHidden ? <HiddenOrders onClose={() => setShowHidden(false)} /> : null}
    </>
  );
}
