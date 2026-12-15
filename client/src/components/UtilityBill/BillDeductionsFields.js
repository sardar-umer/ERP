import React from 'react';
import { Box, Checkbox, FormControl, Grid, InputLabel, ListItemText, MenuItem, Select, TextField, Typography } from '@mui/material';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const money = (n) => `PKR ${round2(n).toLocaleString('en-PK')}`;
const rowLabel = (l, i) => `${i + 1}. ${l.itemLabel || l.itemName || 'Item'}${l.description ? ` — ${l.description}` : ''}`;

/**
 * Deductions at payment, worked out the same way as the server (utils/utilityBillLines billDeductions).
 * A percent wins over an amount. Withholding tax is on the chosen rows before tax; SST withheld is on the bill's tax.
 */
export const computeBillDeductions = (form = {}, lines = []) => {
  const taxOf = (l) => (Number(l.amount) > 0 ? Number(l.includedTaxAmount) || 0 : 0);
  const whtBase = round2(lines.filter((l) => !l.noWithholding).reduce((s, l) => s + round2((Number(l.amount) || 0) - taxOf(l)), 0));
  const taxTotal = round2(lines.reduce((s, l) => s + taxOf(l), 0));
  const total = round2(lines.reduce((s, l) => s + (Number(l.amount) || 0), 0));
  const of = (percent, amount, base) => (Number(percent) > 0 ? round2((base * Number(percent)) / 100) : Math.max(0, round2(amount)));
  const wht = of(form.withholdingTaxPercent, form.withholdingTaxAmount, whtBase);
  const sst = of(form.sstWithheldPercent, form.sstWithheldAmount, taxTotal);
  let problem = '';
  if (sst > taxTotal + 0.009) problem = 'SST withheld cannot be more than the tax on the bill';
  else if (wht > whtBase + 0.009) problem = 'Withholding tax cannot be more than the items it is worked out on';
  else if (round2(wht + sst) > 0 && round2(wht + sst) >= total) problem = 'Deductions must be less than the bill total';
  return { whtBase, taxTotal, total, wht, sst, net: round2(total - wht - sst), problem };
};

/** Optional withholding tax and SST withheld on a centralized store bill, each as percent or amount. */
const BillDeductionsFields = ({ form, lines, onChange, onLinesChange, disabled = false }) => {
  const d = computeBillDeductions(form, lines);
  const included = lines.map((l, i) => (l.noWithholding ? null : i)).filter((i) => i !== null);

  const percentField = (key, amountKey, label) => (
    <TextField
      fullWidth
      size="small"
      type="number"
      label={label}
      value={form[key] ?? ''}
      disabled={disabled}
      onChange={(e) => onChange({ [key]: Number(e.target.value) > 100 ? 100 : e.target.value, [amountKey]: '' })}
      inputProps={{ min: 0, max: 100, step: 0.01, 'aria-label': label }}
      InputLabelProps={{ shrink: true }}
    />
  );
  const amountField = (key, percentKey, label, value) => (
    <TextField
      fullWidth
      size="small"
      type="number"
      label={label}
      value={Number(form[percentKey]) > 0 ? value : (form[key] ?? '')}
      disabled={disabled}
      onChange={(e) => onChange({ [key]: e.target.value, [percentKey]: '' })}
      inputProps={{ min: 0, step: 0.01, 'aria-label': label }}
      InputLabelProps={{ shrink: true }}
    />
  );

  return (
    <Box sx={{ mt: 2, p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
      <Typography variant="subtitle2">Deductions at payment (optional)</Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
        Kept back from the vendor when Finance pays. Enter a percent or an amount; leave empty if none.
      </Typography>
      <Grid container spacing={2} alignItems="flex-start">
        <Grid item xs={6} md={2}>{percentField('withholdingTaxPercent', 'withholdingTaxAmount', 'Withholding tax %')}</Grid>
        <Grid item xs={6} md={3}>{amountField('withholdingTaxAmount', 'withholdingTaxPercent', 'Withholding tax amount', d.wht)}</Grid>
        <Grid item xs={12} md={7}>
          <FormControl fullWidth size="small" disabled={disabled}>
            <InputLabel shrink id="wht-rows-label">Withholding tax worked out on</InputLabel>
            <Select
              multiple
              displayEmpty
              notched
              labelId="wht-rows-label"
              label="Withholding tax worked out on"
              value={included}
              onChange={(e) => {
                const keep = new Set(e.target.value);
                onLinesChange(lines.map((l, i) => ({ ...l, noWithholding: !keep.has(i) })));
              }}
              renderValue={(sel) => (sel.length === lines.length
                ? `All items, before tax (${money(d.whtBase)})`
                : sel.length
                  ? `${sel.map((i) => rowLabel(lines[i], i)).join('; ')} (${money(d.whtBase)})`
                  : 'No item selected')}
            >
              {lines.map((l, i) => (
                <MenuItem key={i} value={i}>
                  <Checkbox size="small" checked={!l.noWithholding} />
                  <ListItemText primary={rowLabel(l, i)} secondary={`${money((Number(l.amount) || 0) - (Number(l.includedTaxAmount) || 0))} before tax`} />
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Grid>
        <Grid item xs={6} md={2}>{percentField('sstWithheldPercent', 'sstWithheldAmount', 'SST withheld %')}</Grid>
        <Grid item xs={6} md={3}>{amountField('sstWithheldAmount', 'sstWithheldPercent', 'SST withheld amount', d.sst)}</Grid>
        <Grid item xs={12} md={7}>
          <Typography variant="body2" color="text.secondary" sx={{ pt: 1 }}>
            {d.taxTotal > 0
              ? `Percent of the tax on this bill (${money(d.taxTotal)}). Use 100% when the whole SST is paid to the tax authority by us.`
              : 'Enter the tax on the item row first.'}
          </Typography>
        </Grid>
      </Grid>
      {d.problem && <Typography variant="body2" color="error" sx={{ mt: 1 }}>{d.problem}</Typography>}
      {(d.wht > 0 || d.sst > 0) && !d.problem && (
        <Typography variant="subtitle2" align="right" sx={{ mt: 1 }}>
          {money(d.total)}
          {d.wht > 0 ? ` − withholding tax ${money(d.wht)}` : ''}
          {d.sst > 0 ? ` − SST withheld ${money(d.sst)}` : ''}
          {` = Net payable: ${money(d.net)}`}
        </Typography>
      )}
    </Box>
  );
};

export default BillDeductionsFields;
