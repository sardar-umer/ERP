import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Grid, Link } from '@mui/material';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import SocietyOrderFinder from './SocietyOrderFinder';
import { Lines, OrderFinance, planOf } from './SocietyOrderParts';
import { fmtDay, fmtMoney, planText } from './societyFormat';

/** Everything the Taj ERP holds about the order itself */
function OrderRecord({ order, detail }) {
  const plan = detail ? planOf(detail) : null;
  const has = Boolean(detail?.hasDetails);
  const money = (n) => (has ? fmtMoney(n) : '—');
  const percent = (n) => (has ? `${fmtMoney(n)}%` : '—');
  return (
    <>
      <Alert severity="info" sx={{ mb: 2 }}>View only. Orders are still changed in the Taj ERP; the changes then show here.</Alert>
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
    </>
  );
}

const VIEWS = [
  { value: 'order', label: 'Order', render: ({ order, detail }) => <OrderRecord order={order} detail={detail} /> },
  { value: 'finance', label: 'Installments and payments', render: ({ order, detail, refresh }) => (detail ? <OrderFinance order={order} detail={detail} onChanged={refresh} /> : null) }
];

/** Society Management → Ops → Order Master: the full record of an order (view only) */
export default function SocietyOrderMaster() {
  return <SocietyOrderFinder views={VIEWS} />;
}
