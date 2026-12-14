import React from 'react';
import { ListSubheader, MenuItem, Typography } from '@mui/material';

/**
 * Taj bank dropdowns (deposits, payments, suspense, filters): the entries from the Banks page grouped by
 * bank, then Cash, then Non-cash adjustments, then entries whose details are not filled in yet.
 * The value is still the entry's NAME, which is what deposits store.
 */

export function groupTajBanks(banks = []) {
  const groups = new Map();
  const add = (title, bank) => {
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(bank);
  };
  const byBank = [...banks].filter((b) => b.kind === 'bank').sort((a, b) =>
    String(a.bankName).localeCompare(String(b.bankName)) || String(a.name).localeCompare(String(b.name)));
  byBank.forEach((b) => add(b.bankName || 'Bank', b));
  banks.filter((b) => b.kind === 'cash').sort((a, b) => a.name.localeCompare(b.name)).forEach((b) => add('Cash', b));
  banks.filter((b) => b.kind === 'adjustment').sort((a, b) => a.name.localeCompare(b.name)).forEach((b) => add('Non-cash adjustments', b));
  banks.filter((b) => !b.kind).sort((a, b) => a.name.localeCompare(b.name)).forEach((b) => add('Other (details not filled in)', b));
  return [...groups.entries()].map(([title, items]) => ({ title, items }));
}

/**
 * MenuItems for a MUI <Select>: an array (Select does not accept fragments).
 * banks: objects from GET /taj-utilities/banks, or plain names (shown ungrouped).
 */
export function tajBankMenuItems(banks = [], { emptyText = 'No banks available. Add banks from the Banks page.' } = {}) {
  if (!banks.length) {
    return [
      <MenuItem key="__empty" disabled value="">
        <Typography variant="body2" color="text.secondary">{emptyText}</Typography>
      </MenuItem>
    ];
  }
  if (typeof banks[0] === 'string') {
    return banks.map((name) => <MenuItem key={name} value={name}>{name}</MenuItem>);
  }
  const out = [];
  groupTajBanks(banks).forEach((g) => {
    out.push(<ListSubheader key={`__h_${g.title}`} sx={{ lineHeight: '32px', fontWeight: 700 }}>{g.title}</ListSubheader>);
    g.items.forEach((b) => {
      // One line: the name already carries bank · branch · type · last digits, and it is what the field shows
      out.push(<MenuItem key={b._id || b.name} value={b.name} sx={{ pl: 3 }}>{b.name}</MenuItem>);
    });
  });
  return out;
}
