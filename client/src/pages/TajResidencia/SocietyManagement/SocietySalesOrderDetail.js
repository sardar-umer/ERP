import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Chip, CircularProgress, Grid, Link, Paper, Stack, Typography } from '@mui/material';
import { ArrowBack as BackIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import useSocietyOrder from './useSocietyOrder';
import { OrderAlerts, OrderFinance } from './SocietyOrderParts';
import { fmtDay, orderStatusColor, planText } from './societyFormat';

const Field = ({ label, children }) => (
  <Grid item xs={6} sm={4} md={3}>
    <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
    <Typography component="div" variant="body2" sx={{ overflowWrap: 'anywhere' }}>{children || '—'}</Typography>
  </Grid>
);

/** One sales order: price, installments and payments, read from the Taj ERP when it is opened */
export default function SocietySalesOrderDetail({ orderNumber, onBack }) {
  const { data, loading, error, refresh } = useSocietyOrder(orderNumber);
  const order = data?.order;
  const detail = data?.detail;

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" sx={{ mb: 2 }}>
        <Button startIcon={<BackIcon />} onClick={onBack}>Back to sales orders</Button>
        {order ? (
          <Button startIcon={loading ? <CircularProgress size={14} /> : <RefreshIcon />} disabled={loading} onClick={refresh}>Refresh</Button>
        ) : null}
      </Stack>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {!order && loading ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : null}

      {order ? (
        <>
          <OrderAlerts data={data} />
          <Paper variant="outlined" sx={{ p: 2.5, mb: 2 }}>
            <Stack direction="row" alignItems="center" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
              <Typography variant="h6" fontWeight={700}>Order {order.orderCode}</Typography>
              <Chip size="small" variant="outlined" color={orderStatusColor(order.status)} label={order.status || 'No status'} />
            </Stack>
            <Grid container spacing={2}>
              <Field label="Customer">
                {order.customerTajId ? (
                  <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/customers?view=${order.customerTajId}`}>{order.customerName || 'No name'}</Link>
                ) : order.customerName}
              </Field>
              <Field label="Customer code">{order.customerCode}</Field>
              <Field label="CNIC">{order.cnic}</Field>
              <Field label="Mobile">{detail?.mobile}</Field>
              <Field label="Block">{[order.block, order.orderType].filter(Boolean).join(', ')}</Field>
              <Field label="Plot size">{order.plotSize}</Field>
              <Field label="Plot number">{order.plotNumber}</Field>
              <Field label="Street">{detail?.plotStreet}</Field>
              <Field label="Order date">{fmtDay(order.orderDate)}</Field>
              <Field label="Payment plan">{planText(order)}</Field>
              <Field label="Agent">{order.agentName}</Field>
              <Field label="Form number">{detail?.formNumber}</Field>
              <Field label="Reference number">{detail?.referenceNumber}</Field>
              <Field label="Created on">{fmtDay(order.createdDate)}</Field>
              <Field label="Created by">{detail?.enteredBy}</Field>
              {detail?.nextOfKin?.name ? <Field label="Next of kin">{`${detail.nextOfKin.name}${detail.nextOfKin.relation ? ` (${detail.nextOfKin.relation})` : ''}`}</Field> : null}
              {detail?.restrictedTill ? <Field label="Restricted till">{fmtDay(detail.restrictedTill)}</Field> : null}
              {detail?.comments ? <Field label="Comments">{detail.comments}</Field> : null}
            </Grid>
          </Paper>

          {detail ? <OrderFinance order={order} detail={detail} onChanged={refresh} /> : null}
        </>
      ) : null}
    </Box>
  );
}
