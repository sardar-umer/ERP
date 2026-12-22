import React, { useMemo } from 'react';
import { FormControl, FormHelperText, InputLabel, MenuItem, Select } from '@mui/material';

const idOf = (v) => String(v?._id || v || '');
const label = (a) => `${a.accountNumber || ''} — ${a.name || ''}`;

/** Accounts of one company plus the common ones; with no company, only the common ones */
export const headsForCompany = (accounts = [], companyId = '') => accounts.filter((a) => {
  const owner = idOf(a.companyId);
  return !owner || owner === idOf(companyId);
});

/** The head set on a category, else on its parent */
const categoryHeadOf = (categories, categoryId) => {
  const cat = categories.find((c) => idOf(c) === idOf(categoryId));
  if (!cat) return null;
  if (cat.chartOfAccount) return cat.chartOfAccount;
  return categories.find((c) => idOf(c) === idOf(cat.parentCategory))?.chartOfAccount || null;
};

/** Account head of a Centralized Store item: only heads the item's company may use */
const StoreItemHeadField = ({ accounts = [], categories = [], categoryId = '', companyId = '', value = '', onChange }) => {
  const allowed = useMemo(() => headsForCompany(accounts, companyId), [accounts, companyId]);
  // A bill is booked to an expense, or to an asset when something is bought to keep
  const options = useMemo(() => allowed.filter((a) => ['Expense', 'Asset'].includes(a.type)), [allowed]);
  const inherited = categoryHeadOf(categories, categoryId);
  const current = value ? accounts.find((a) => idOf(a) === idOf(value)) : null;
  const wrong = Boolean(value) && !allowed.some((a) => idOf(a) === idOf(value));

  let hint = companyId ? 'Heads of the selected company and common heads' : 'Select a company to see its own heads';
  if (wrong) hint = 'This head belongs to another company. On saving, the company\'s own matching head is used if it has one.';

  return (
    <FormControl fullWidth error={wrong}>
      <InputLabel shrink>Account head</InputLabel>
      <Select
        value={value || ''}
        label="Account head"
        displayEmpty
        notched
        onChange={(e) => onChange(e.target.value)}
      >
        <MenuItem value="">
          <em>{inherited?.name ? `Same as category (${label(inherited)})` : 'Same as category'}</em>
        </MenuItem>
        {Boolean(value) && !options.some((a) => idOf(a) === idOf(value)) && (
          <MenuItem value={value}>{current ? label(current) : 'Current head'}</MenuItem>
        )}
        {options.map((a) => (
          <MenuItem key={a._id} value={a._id}>
            {label(a)}{idOf(a.companyId) ? '' : ' (common)'}
          </MenuItem>
        ))}
      </Select>
      <FormHelperText>{hint}</FormHelperText>
    </FormControl>
  );
};

export default StoreItemHeadField;
