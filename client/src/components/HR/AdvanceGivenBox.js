import React from 'react';
import { Box, Chip, Paper, Typography } from '@mui/material';
import { advancePartsOf } from '../../utils/advanceSalarySplit';

const money = (n) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`;

const Part = ({ chip, color, total, lines, note }) => (
  <Box sx={{ flex: '1 1 260px' }}>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5, flexWrap: 'wrap' }}>
      <Chip label={chip} color={color} size="small" />
      <Typography variant="h6">{money(total)}</Typography>
    </Box>
    {lines.map(({ label, amount }) => (
      <Box key={label} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, maxWidth: 380 }}>
        <Typography variant="body2" color="text.secondary">{label}</Typography>
        <Typography variant="body2" color="text.secondary">{money(amount)}</Typography>
      </Box>
    ))}
    {note && <Typography variant="caption" color="text.secondary">{note}</Typography>}
  </Box>
);

/** Read only: what this month's advance salary already gave the employee, and what is left to pay */
export default function AdvanceGivenBox({ payroll }) {
  const parts = advancePartsOf(payroll);
  if (!parts) return null;
  const day = (d) => (d ? ` on ${new Date(d).toLocaleDateString('en-GB')}` : '');
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 3, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      <Part
        chip={parts.isPaid ? 'Given in advance' : 'In advance'}
        color="info"
        total={parts.advanceAmount}
        lines={parts.given}
        note={parts.isPaid ? `Paid${day(payroll.advancePayment?.advancePaidAt)}` : 'Advance not marked Paid yet'}
      />
      <Part
        chip={parts.isBalancePaid ? 'Balance paid' : 'Left to pay'}
        color={parts.isBalancePaid ? 'success' : 'warning'}
        total={parts.heldAmount}
        lines={parts.left}
        note={parts.isBalancePaid ? `Paid${day(payroll.advancePayment?.balancePaidAt)}` : 'Paid with the regular monthly payroll'}
      />
    </Paper>
  );
}
