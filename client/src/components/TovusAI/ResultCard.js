import React from 'react';
import { Chip, IconButton, Paper, Stack, Typography } from '@mui/material';
import { OpenInNew as OpenIcon } from '@mui/icons-material';

const TYPE_LABELS = {
  indent: 'Indent',
  purchase_order: 'PO',
  cash_approval: 'Cash Approval',
  bill: 'Bill / AP',
  voucher: 'Voucher',
  grn: 'GRN',
  utility_bill: 'Utility Bill'
};

const TYPE_COLORS = {
  indent: 'info',
  purchase_order: 'primary',
  cash_approval: 'secondary',
  bill: 'warning',
  voucher: 'success',
  grn: 'default',
  utility_bill: 'info'
};

const formatAmount = (amount) => {
  if (amount == null) return null;
  try {
    return new Intl.NumberFormat('en-PK', {
      style: 'currency',
      currency: 'PKR',
      maximumFractionDigits: 0
    }).format(amount);
  } catch {
    return String(amount);
  }
};

const formatDate = (iso) => {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch {
    return null;
  }
};

/** One ERP document found by Tovus AI; click opens it */
const ResultCard = ({ item, onOpen }) => (
  <Paper
    variant="outlined"
    sx={{
      p: 1.25,
      mb: 1,
      cursor: 'pointer',
      '&:hover': { bgcolor: 'action.hover' }
    }}
    onClick={() => onOpen(item)}
  >
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
      <Chip
        size="small"
        label={TYPE_LABELS[item.type] || item.type}
        color={TYPE_COLORS[item.type] || 'default'}
      />
      <Typography variant="subtitle2" sx={{ fontWeight: 600, flex: 1 }} noWrap>
        {item.number}
      </Typography>
      <IconButton size="small" aria-label="open document">
        <OpenIcon fontSize="small" />
      </IconButton>
    </Stack>
    {item.location ? (
      <Typography
        variant="caption"
        sx={{
          display: 'block',
          fontWeight: 700,
          color: 'primary.main',
          mb: 0.25,
          whiteSpace: 'normal',
          lineHeight: 1.35
        }}
      >
        Now with: {item.location}
      </Typography>
    ) : null}
    <Typography variant="caption" color="text.secondary" display="block">
      {[item.status, item.company, formatAmount(item.amount), formatDate(item.date)]
        .filter(Boolean)
        .join(' · ')}
    </Typography>
    {item.subtitle ? (
      <Typography variant="caption" color="text.secondary" noWrap display="block">
        {item.subtitle}
      </Typography>
    ) : null}
  </Paper>
);

export default ResultCard;
