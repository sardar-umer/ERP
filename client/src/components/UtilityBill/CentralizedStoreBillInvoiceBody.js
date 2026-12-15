import React from 'react';
import {
  Box,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography
} from '@mui/material';
import LineAttachmentsView from './LineAttachmentsView';
import {
  displayBillValue,
  formatDecimalPk,
  getBillPaymentDeductions,
  formatInvoiceDateDmy,
  formatInvoiceTime12h,
  getStoreBillTaxTotal,
  getStoreInvoiceLinesTotal,
  getStoreInvoiceNarration,
  getStoreLineDescription,
  getStoreLineFigures,
  getStoreLineTaxPercentLabel,
  getStoreLineCategoryOrCode,
  isChartOfAccountsBill,
  getVendorSupplierLine
} from '../../utils/centralizedStoreBillDisplay';

const CHARGE_LABELS = [
  'Service Charges',
  'Freight Charges',
  'Packing Charges',
  'Loading Charges',
  'Income Tax',
  'Special Excise Duty',
  'Custom Duty',
  'Sales Tax'
];

/** Match Finance module print (Arial); avoid Georgia + tabular-nums old-style figures. */
const amountCellSx = {
  textAlign: 'right',
  fontFamily: 'Arial, Helvetica, sans-serif',
  fontVariantNumeric: 'normal'
};

/**
 * Centralized store / Chart of Accounts bill invoice table (line items + per-line attachments).
 * Used on bill detail, print, and audit / workflow document views.
 */
const CentralizedStoreBillInvoiceBody = ({ bill, showChargesSummary = true }) => {
  if (!bill) return null;
  const lines = bill.billLines || [];
  const totalVal = getStoreInvoiceLinesTotal(bill);
  const grossVal = lines.reduce((s, l) => s + getStoreLineFigures(l).value, 0);
  const taxVal = getStoreBillTaxTotal(bill);
  // Tax is optional: its column and total appear only on bills that have it
  const hasTax = taxVal > 0;
  const deductions = getBillPaymentDeductions(bill);
  const discountVal = lines.reduce((s, l) => s + Math.max(0, Number(l.discount) || 0), 0);
  const duePayTotal =
    Number(bill.duePaymentAmount) > 0
      ? Number(bill.duePaymentAmount)
      : lines.reduce((s, l) => s + (Number(l.duePaymentAmount) || 0), 0);
  const isCoa = isChartOfAccountsBill(bill);

  return (
    <Box sx={{ fontFamily: 'Arial, Helvetica, sans-serif' }}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
          gap: { xs: 2, md: 3 },
          mb: 2,
          pb: 2,
          borderBottom: '1px solid',
          borderColor: 'grey.400',
          '@media print': {
            gridTemplateColumns: '1fr 1fr',
            gap: 1.5,
            mb: 1.25,
            pb: 1
          }
        }}
      >
        <Box sx={{ display: 'grid', gridTemplateColumns: '88px 1fr', rowGap: 0.75, columnGap: 1, fontSize: 13 }}>
          <Typography sx={{ fontWeight: 800, color: 'grey.700' }}>Date</Typography>
          <Typography sx={{ fontWeight: 700 }}>{formatInvoiceDateDmy(bill.billDate)}</Typography>
          <Typography sx={{ fontWeight: 800, color: 'grey.700' }}>Bill ID</Typography>
          <Typography sx={{ fontWeight: 700 }}>{bill.billId}</Typography>
          <Typography sx={{ fontWeight: 800, color: 'grey.700' }}>Supplier</Typography>
          <Typography sx={{ fontWeight: 700 }}>{getVendorSupplierLine(bill)}</Typography>
          <Typography sx={{ fontWeight: 800, color: 'grey.700' }}>Address</Typography>
          <Typography sx={{ fontWeight: 700 }}>{displayBillValue(bill.location)}</Typography>
          <Typography sx={{ fontWeight: 800, color: 'grey.700' }}>Due Date</Typography>
          <Typography sx={{ fontWeight: 700 }}>{formatInvoiceDateDmy(bill.dueDate)}</Typography>
        </Box>
        <Box
          sx={{
            display: 'flex',
            justifyContent: { xs: 'flex-start', md: 'flex-end' },
            alignItems: 'baseline',
            gap: 1,
            fontSize: 13
          }}
        >
          <Typography sx={{ fontWeight: 800, color: 'grey.700' }}>Time</Typography>
          <Typography sx={{ fontWeight: 700 }}>
            {formatInvoiceTime12h(bill.createdAt || bill.billDate)}
          </Typography>
        </Box>
      </Box>

      <Box
        sx={{
          bgcolor: 'tint.orange',
          border: '1px solid #e8b86a',
          p: 1.5,
          mb: 2,
          fontWeight: 700,
          fontSize: 13,
          lineHeight: 1.45,
          '@media print': { p: 1, mb: 1.25, fontSize: 11 }
        }}
      >
        Narration: {getStoreInvoiceNarration(bill)}
      </Box>

      <TableContainer
        sx={{
          width: '100%',
          overflowX: { xs: 'auto', md: 'visible' },
          WebkitOverflowScrolling: 'touch',
          '@media print': {
            overflow: 'visible !important',
            width: '100%'
          }
        }}
      >
        <Table
          size="small"
          sx={{
            width: '100%',
            tableLayout: 'fixed',
            minWidth: { xs: 720, md: 0 },
            border: '1px solid',
            borderColor: 'grey.500',
            '@media print': {
              minWidth: '0 !important',
              width: '100%',
              tableLayout: 'fixed'
            },
            '& th': {
              bgcolor: 'grey.100',
              border: '1px solid',
              borderColor: 'grey.500',
              fontSize: 11,
              fontWeight: 800,
              textAlign: 'center',
              lineHeight: 1.2,
              py: 1,
              px: 0.5,
              '@media print': {
                fontSize: '8.5px',
                py: 0.35,
                px: 0.25,
                lineHeight: 1.15
              }
            },
            '& td': {
              border: '1px solid',
              borderColor: 'grey.400',
              fontSize: 12,
              py: 0.75,
              px: 0.5,
              verticalAlign: 'top',
              wordBreak: 'break-word',
              overflowWrap: 'anywhere',
              '@media print': {
                py: 0.3,
                px: 0.25,
                fontSize: '8.5px'
              }
            }
          }}
        >
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: '4%', '@media print': { width: '4%' } }}>S. No</TableCell>
              <TableCell sx={{ width: isCoa ? '13%' : '10%', '@media print': { width: isCoa ? '14%' : '11%' } }}>
                {isCoa ? 'Category' : 'Product Code'}
              </TableCell>
              <TableCell sx={{ width: '9%', '@media print': { width: '10%' } }}>Company</TableCell>
              <TableCell sx={{ width: isCoa ? '22%' : (hasTax ? '15%' : '18%'), '@media print': { width: isCoa ? '26%' : (hasTax ? '15%' : '22%') } }}>
                Description
              </TableCell>
              <TableCell sx={{ width: '10%', '@media print': { display: 'none' } }}>Attachments</TableCell>
              <TableCell sx={{ width: '6%', '@media print': { width: '7%' } }}>Units</TableCell>
              <TableCell sx={{ width: '7%', textAlign: 'right', '@media print': { width: '8%' } }}>Quantity</TableCell>
              <TableCell sx={{ width: '8%', textAlign: 'right', '@media print': { width: '9%' } }}>Rate</TableCell>
              <TableCell sx={{ width: '9%', textAlign: 'right', '@media print': { width: '11%' } }}>
                Value Excl. Tax
              </TableCell>
              <TableCell sx={{ width: '5%', textAlign: 'center', '@media print': { width: '6%' } }}>Disc</TableCell>
              {hasTax && (
                <TableCell sx={{ width: '7%', textAlign: 'right', '@media print': { width: '8%' } }}>Tax</TableCell>
              )}
              <TableCell sx={{ width: '8%', textAlign: 'right', '@media print': { width: '10%' } }}>
                {hasTax ? 'Net Amount Incl. Tax' : 'Net Amount'}
              </TableCell>
              <TableCell sx={{ width: '9%', textAlign: 'right', '@media print': { width: '11%' } }}>
                Amount after Due Date
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {lines.map((line, i) => {
              const duePay = Number(line.duePaymentAmount) || 0;
              const { qty, rate, value: valueExTax, discount, tax, net } = getStoreLineFigures(line);
              const taxPercent = getStoreLineTaxPercentLabel(line);
              const lineLabel = isCoa
                ? (line.description || line.itemName || '—')
                : getStoreLineDescription(line);
              const categoryOrCode = getStoreLineCategoryOrCode(line, isCoa);
              return (
                <TableRow key={line._id || line.storeItem || i}>
                  <TableCell sx={{ textAlign: 'center' }}>{i + 1}</TableCell>
                  <TableCell sx={{ fontSize: 11, fontWeight: isCoa ? 600 : 400 }}>
                    {categoryOrCode}
                  </TableCell>
                  <TableCell sx={{ fontSize: 11 }}>{line.company || line.site || '—'}</TableCell>
                  <TableCell sx={{ lineHeight: 1.35 }}>{lineLabel}</TableCell>
                  <TableCell sx={{ '@media print': { display: 'none' } }}>
                    <LineAttachmentsView line={line} previewTitle={lineLabel} />
                  </TableCell>
                  <TableCell sx={{ textAlign: 'center' }}>{line.unit || (isCoa ? '—' : 'Nos')}</TableCell>
                  <TableCell sx={amountCellSx}>
                    {formatDecimalPk(qty)}
                  </TableCell>
                  <TableCell sx={amountCellSx}>
                    {formatDecimalPk(rate)}
                  </TableCell>
                  <TableCell sx={amountCellSx}>
                    {formatDecimalPk(valueExTax)}
                  </TableCell>
                  <TableCell sx={amountCellSx}>
                    {formatDecimalPk(discount)}
                  </TableCell>
                  {hasTax && (
                    <TableCell sx={amountCellSx}>
                      {formatDecimalPk(tax)}
                      {taxPercent && <Box component="span" sx={{ display: 'block', fontSize: '0.85em' }}>({taxPercent})</Box>}
                    </TableCell>
                  )}
                  <TableCell sx={{ ...amountCellSx, fontWeight: 700 }}>
                    {formatDecimalPk(net)}
                  </TableCell>
                  <TableCell sx={{ ...amountCellSx, fontWeight: 700 }}>
                    {formatDecimalPk(duePay)}
                  </TableCell>
                </TableRow>
              );
            })}
            <TableRow
              sx={{
                '& td': {
                  fontWeight: 800,
                  borderTop: '2px solid',
                  borderColor: 'grey.800',
                  bgcolor: 'grey.50'
                }
              }}
            >
              {/* Screen: 8 cols through Rate (incl. Attachments). Print: Attachments hidden → use 7. */}
              <TableCell
                colSpan={8}
                align="right"
                sx={{
                  borderRight: '1px solid',
                  borderColor: 'grey.400',
                  '@media print': { display: 'none' }
                }}
              >
                Sub Total
              </TableCell>
              <TableCell
                colSpan={7}
                align="right"
                sx={{
                  display: 'none',
                  borderRight: '1px solid',
                  borderColor: 'grey.400',
                  '@media print': { display: 'table-cell' }
                }}
              >
                Sub Total
              </TableCell>
              <TableCell align="right" sx={amountCellSx}>
                {formatDecimalPk(grossVal)}
              </TableCell>
              <TableCell align="right" sx={amountCellSx}>
                {formatDecimalPk(discountVal)}
              </TableCell>
              {hasTax && (
                <TableCell align="right" sx={amountCellSx}>
                  {formatDecimalPk(taxVal)}
                </TableCell>
              )}
              <TableCell align="right" sx={amountCellSx}>
                {formatDecimalPk(totalVal)}
              </TableCell>
              <TableCell align="right" sx={amountCellSx}>
                {formatDecimalPk(duePayTotal)}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </TableContainer>

      {showChargesSummary && (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 1.5, '@media print': { mt: 1 } }}>
          <Stack spacing={0.25} sx={{ width: { xs: '100%', sm: 260 }, fontSize: 12, '@media print': { width: 220 } }}>
            {CHARGE_LABELS.map((label) => {
              const isTaxRow = hasTax && label === 'Sales Tax';
              return (

              <Box
                key={label}
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  borderBottom: '1px solid',
                  borderColor: 'grey.300',
                  py: 0.25,
                  // Zero charges stay off the printout
                  '@media print': { display: isTaxRow ? 'flex' : 'none' }
                }}
              >
                <Typography component="span" sx={{ fontSize: 11 }}>
                  {isTaxRow ? 'Tax' : label}
                </Typography>
                <Typography component="span" sx={{ ...amountCellSx, fontSize: 11 }}>
                  {formatDecimalPk(isTaxRow ? taxVal : 0)}
                </Typography>
              </Box>
              );
            })}
            <Box
              sx={{
                display: 'flex',
                justifyContent: 'space-between',
                pt: 0.5,
                mt: 0.25,
                fontWeight: 800,
                fontSize: 13,
                borderBottom: '3px double',
                borderColor: 'grey.900',
                pb: 0.25
              }}
            >
              <Typography component="span" sx={{ fontWeight: 800 }}>Net Total</Typography>
              <Typography component="span" sx={{ ...amountCellSx, fontWeight: 800 }}>
                {formatDecimalPk(totalVal)}
              </Typography>
            </Box>
            {deductions.rows.map((row) => (
              <Box key={row.label} sx={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid', borderColor: 'grey.300', py: 0.25 }}>
                <Typography component="span" sx={{ fontSize: 11 }}>{row.label}</Typography>
                <Typography component="span" sx={{ ...amountCellSx, fontSize: 11 }}>({formatDecimalPk(row.amount)})</Typography>
              </Box>
            ))}
            {deductions.rows.length > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between', pt: 0.5, borderBottom: '3px double', borderColor: 'grey.900', pb: 0.25 }}>
                <Typography component="span" sx={{ fontWeight: 800 }}>Net Payable</Typography>
                <Typography component="span" sx={{ ...amountCellSx, fontWeight: 800 }}>{formatDecimalPk(deductions.netPayable)}</Typography>
              </Box>
            )}
            <Box
              sx={{
                display: 'flex',
                justifyContent: 'space-between',
                pt: 0.5,
                fontWeight: 800,
                fontSize: 13,
                borderBottom: '3px double',
                borderColor: 'grey.900',
                pb: 0.25
              }}
            >
              <Typography component="span" sx={{ fontWeight: 800 }}>Amount after Due Date</Typography>
              <Typography component="span" sx={{ ...amountCellSx, fontWeight: 800 }}>
                {formatDecimalPk(duePayTotal)}
              </Typography>
            </Box>
          </Stack>
        </Box>
      )}
    </Box>
  );
};

export default CentralizedStoreBillInvoiceBody;
