import React from 'react';
import { Chip, Tooltip } from '@mui/material';
import { ADVANCE_ALLOWANCE_LINES, advanceAllowancesOf, advanceSplitOf } from '../../utils/advanceSalarySplit';

const money = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');

const CHIP_SX = { height: 18, fontSize: '0.65rem', '& .MuiChip-label': { px: 0.75 } };
const LATER_KEYS = Object.fromEntries(ADVANCE_ALLOWANCE_LINES.map(([key, label]) => [label, key]));

/**
 * Small badge: this allowance is already in the employee's advance salary, so the regular payroll does not pay
 * it again. With `itemKey` it marks one allowance; without it, it lists all of them for the employee.
 * `withBalance` also marks fuel and allowances given after the advance as left to pay.
 */
export default function GivenInAdvanceBadge({ payroll, itemKey = null, withBalance = false, sx = {} }) {
  const info = advanceAllowancesOf(payroll);
  if (!info) return null;
  // Not in the advance: fuel, or an allowance given after it. Paid with the held balance.
  if (withBalance && itemKey) {
    const split = advanceSplitOf(payroll);
    const inBalance = itemKey === 'fuelAllowance'
      ? split.fuelHeld > 0
      : (split.laterAllowances || []).some((a) => LATER_KEYS[a.label] === itemKey);
    if (inBalance) {
      const paid = Boolean(payroll.advancePayment?.balancePaidAt || payroll.status === 'Paid');
      return (
        <Tooltip title={`Not in the advance salary: ${paid ? 'paid' : 'it is paid'} with the balance in the regular monthly payroll.`}>
          <Chip label={paid ? 'Paid with balance' : 'Left to pay'} size="small" color={paid ? 'success' : 'warning'} variant="outlined" sx={{ ...CHIP_SX, ...sx }} />
        </Tooltip>
      );
    }
  }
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
        sx={{ ...CHIP_SX, ...sx }}
      />
    </Tooltip>
  );
}
