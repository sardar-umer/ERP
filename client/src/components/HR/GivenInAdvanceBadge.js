import React from 'react';
import { Chip, Tooltip } from '@mui/material';
import { advanceAllowancesOf } from '../../utils/advanceSalarySplit';

const money = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');

/**
 * Small badge: this allowance is already in the employee's advance salary, so the regular payroll does not pay
 * it again. With `itemKey` it marks one allowance; without it, it lists all of them for the employee.
 */
export default function GivenInAdvanceBadge({ payroll, itemKey = null, sx = {} }) {
  const info = advanceAllowancesOf(payroll);
  if (!info) return null;
  const items = itemKey ? info.items.filter((i) => i.key === itemKey) : info.items;
  if (!items.length) return null;

  const given = info.isPaid ? 'Given in advance' : 'In advance';
  const names = items.map((i) => i.label);
  const shortNames = names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
  const title = `${items.map((i) => `${i.label} ${money(i.amount)}${i.inFull ? ' (in full)' : ''}`).join(', ')} — part of the advance salary${info.isPaid ? ', already paid' : ' (advance not marked Paid yet)'}.${items.some((i) => !i.inFull) ? ' The advance pays 95%; the other 5% is in the balance.' : ''}`;

  return (
    <Tooltip title={title}>
      <Chip
        label={itemKey ? given : `${given}: ${shortNames}`}
        size="small"
        color="info"
        variant="outlined"
        sx={{ height: 18, fontSize: '0.65rem', '& .MuiChip-label': { px: 0.75 }, ...sx }}
      />
    </Tooltip>
  );
}
