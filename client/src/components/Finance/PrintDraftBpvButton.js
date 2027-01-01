import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Button } from '@mui/material';
import { Print as PrintIcon } from '@mui/icons-material';

const idOf = (v) => String(v?._id || v || '');

/**
 * Prints the saved draft BPV of a payroll / manual salary payment: opens the voucher in a new tab, which prints itself
 * with a DRAFT watermark. When another company pays, the BPV is the paying company's voucher (the other one is a JV).
 */
export default function PrintDraftBpvButton({ payment, children = 'Print BPV', ...props }) {
  const voucherId = idOf(payment?.payingJournalEntryId) || idOf(payment?.journalEntryId);
  if (!voucherId) return null;
  return (
    <Button component={RouterLink} to={`/finance/vouchers/${voucherId}?print=1`} target="_blank" rel="noopener" startIcon={<PrintIcon />}
      title="Prints the draft as it was last saved" {...props}>
      {children}
    </Button>
  );
}
