import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Button, Grid, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import { Add as AddIcon } from '@mui/icons-material';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import SocietyOrderFinder from './SocietyOrderFinder';
import { Lines, OrderFinance, planOf } from './SocietyOrderParts';
import { fmtDay, fmtMoney } from './societyFormat';

/** Title / Description table, as in the Taj ERP */
const DetailsTable = ({ rows }) => (
  <>
    <Typography variant="h5" sx={{ mb: 1 }}>Details</Typography>
    <TableContainer component={Paper} variant="outlined">
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Title</TableCell>
            <TableCell>Description</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map(([label, value]) => (
            <TableRow key={label}>
              <TableCell>{label}</TableCell>
              <TableCell>{value || '—'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  </>
);

function Overview({ order, detail }) {
  const plan = detail ? planOf(detail) : null;
  const price = (n) => (detail?.hasDetails ? fmtMoney(n) : '—');
  return (
    <>
      <Grid container spacing={4} sx={{ mb: 3 }}>
        <Lines title="Order Summary" rows={[
          ['Booking date', fmtDay(order.orderDate)],
          ['Customer type', detail?.customerType || 'Not Found'],
          ['Sector', order.block],
          ['Plot type', order.orderType],
          ['Plot', order.plotNumber],
          ['Comments', detail?.comments || order.comments]
        ]} />
        <Lines title={order.paymentPlan ? `${order.paymentPlan} Payment Plan` : 'Payment Plan'} rows={[
          ['Installment start', fmtDay(detail?.installmentStartDate)],
          ['No of installments', plan?.count],
          ['Agent name', order.agentName],
          ['Form #', detail?.formNumber],
          ['Ref #', detail?.referenceNumber]
        ]} />
        <Lines title="Customer Details" rows={[
          ['Customer name', order.customerTajId ? (
            <Link component={RouterLink} color="inherit" to={`${SOCIETY_BASE_PATH}/customers?view=${order.customerTajId}`}>{order.customerName || 'No name'}</Link>
          ) : order.customerName],
          ['Customer CNIC', order.cnic],
          ['Customer contact', detail?.mobile],
          ['Created by', detail?.enteredBy],
          ['Created on', fmtDay(order.createdDate)]
        ]} />
      </Grid>

      <Grid container spacing={3}>
        <Grid item xs={12} sm={6} lg={3}>
          <DetailsTable rows={[
            ['Processing Fee', price(detail?.processingFee)],
            ['Per Installment Amount', plan?.amount ? fmtMoney(plan.amount) : '—'],
            ['Down Payment', price(detail?.downPayment)],
            ['Discount', price(detail?.discount)],
            ['SalePrice', price(detail?.salePrice)]
          ]} />
        </Grid>
        <Grid item xs={12} sm={6} lg={3}>
          <DetailsTable rows={[
            ['Agent Name', order.agentName],
            ['Street', detail?.plotStreet || 'Not Found'],
            ['Category', detail?.plotCategory]
          ]} />
        </Grid>
        <Grid item xs={12} lg={6}>
          <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 1 }}>
            <Typography variant="h5">Joint Owners</Typography>
            <Button size="small" variant="contained" startIcon={<AddIcon />} disabled>Add Joint Owner</Button>
          </Stack>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Customer Code</TableCell>
                  <TableCell>Customer Name</TableCell>
                  <TableCell>Mobile Number</TableCell>
                  <TableCell>Owner CNIC</TableCell>
                  <TableCell>Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <TableRow>
                  <TableCell colSpan={5} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    Joint owners are not available yet: the Taj ERP has no API for them. Check them in the Taj ERP for now.
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
        </Grid>
      </Grid>
    </>
  );
}

const VIEWS = [
  { value: 'overview', label: 'Overview', render: ({ order, detail }) => <Overview order={order} detail={detail} /> },
  { value: 'finance', label: 'Finance', render: ({ detail }) => (detail ? <OrderFinance detail={detail} /> : null) }
];

/** Society Management → Ops → Sales Ops: an order's overview and finance */
export default function SocietySalesOps() {
  return <SocietyOrderFinder views={VIEWS} />;
}
