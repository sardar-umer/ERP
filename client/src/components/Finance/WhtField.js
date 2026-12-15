import React, { useEffect, useRef } from 'react';
import { InputAdornment, MenuItem, Select, TextField } from '@mui/material';
import { formatPKR } from '../../utils/currency';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * WHT on a bill payment, from the form's `whtBy` ('rate' | 'amount'), `whtRate` and `whtAmount`.
 * Finance gives either the rate or the rupee amount; the other is worked out from the payment total.
 */
export const computeWht = (gross, form = {}) => {
  const total = round2(gross);
  const byAmount = form.whtBy === 'amount';
  const amount = byAmount ? round2(form.whtAmount) : round2(total * ((Number(form.whtRate) || 0) / 100));
  const rate = byAmount
    ? (total > 0 ? Math.round((amount / total) * 100 * 10000) / 10000 : 0)
    : (Number(form.whtRate) || 0);
  const invalid = amount < 0 || (amount > 0 && amount >= total);
  return { byAmount, amount, rate, invalid, net: invalid ? total : round2(total - amount) };
};

/**
 * Deductions on a bill payment: WHT plus SST withheld (`form.sstWithheldAmount`, a rupee amount).
 * `net` is what the bank pays.
 */
export const computeDeductions = (gross, form = {}) => {
  const total = round2(gross);
  const wht = computeWht(total, form);
  const sst = round2(form.sstWithheldAmount);
  const sstInvalid = sst < 0 || (sst > 0 && round2(sst + (wht.invalid ? 0 : wht.amount)) >= total);
  const invalid = wht.invalid || sstInvalid;
  return { wht, sst, sstInvalid, invalid, net: invalid ? total : round2(total - wht.amount - sst) };
};

/**
 * Deductions entered on the bills (centralized store), for what the bank pays now.
 * rows: [{ bill, payAmount, advanceNow }] — only what earlier payments have not withheld yet (bill.withheldSoFar).
 * A part payment takes its share of it; the payment that clears the bill takes all that is left.
 */
export const deductionsForPayment = (rows = []) => rows.reduce((sum, { bill, payAmount, advanceNow = 0 }) => {
  const pay = round2(payAmount);
  const byBank = round2((Number(bill?.totalAmount) || 0) - (Number(bill?.advanceApplied) || 0) - (Number(bill?.advancePending) || 0)
    - (Number(bill?.amountPaid) || 0) - (Number(bill?.paymentPending) || 0) - (Number(advanceNow) || 0));
  if (!(pay > 0) || !(byBank > 0)) return sum;
  const share = Math.min(1, pay / byBank);
  const left = (onBill, done) => Math.max(0, round2((Number(onBill) || 0) - (Number(done) || 0)));
  return {
    wht: round2(sum.wht + round2(left(bill.withholdingTaxAmount, bill.withheldSoFar?.wht) * share)),
    sst: round2(sum.sst + round2(left(bill.sstWithheldAmount, bill.withheldSoFar?.sst) * share))
  };
}, { wht: 0, sst: 0 });

/** Fill the payment form from the selected bills' deductions, again whenever the selection changes them. */
export const usePrefillDeductions = (rows, setForm) => {
  const { wht, sst } = deductionsForPayment(rows);
  const filled = useRef(false);
  useEffect(() => {
    if (!wht && !sst && !filled.current) return;
    filled.current = wht > 0 || sst > 0;
    setForm((prev) => ({
      ...prev,
      ...(wht > 0 ? { whtBy: 'amount', whtAmount: wht, whtRate: 0 } : { whtBy: 'rate', whtAmount: '', whtRate: 0 }),
      sstWithheldAmount: sst > 0 ? sst : ''
    }));
  }, [wht, sst, setForm]);
};

/** SST kept back from the vendor, posted to SST Withholding Payable (separate from income tax WHT). */
export const SstWithheldField = ({ gross, form = {}, onChange, ...textFieldProps }) => {
  const d = computeDeductions(gross, form);
  return (
    <TextField
      fullWidth
      size="small"
      type="number"
      label="SST withheld (PKR)"
      value={form.sstWithheldAmount ?? ''}
      onChange={(e) => onChange({ sstWithheldAmount: e.target.value })}
      inputProps={{ min: 0, step: 0.01 }}
      error={d.sstInvalid}
      helperText={d.sstInvalid ? 'WHT and SST together must be less than the payment' : 'Sales tax on services we pay to the authority; leave empty if none'}
      {...textFieldProps}
    />
  );
};

/** What to send with the payment: a typed amount is posted exactly, otherwise the rate. */
export const whtPayload = (form = {}) => (form.whtBy === 'amount'
  ? { whtRate: 0, whtAmount: Number(form.whtAmount) || 0, sstWithheldAmount: Number(form.sstWithheldAmount) || 0 }
  : { whtRate: Number(form.whtRate) || 0, whtAmount: 0, sstWithheldAmount: Number(form.sstWithheldAmount) || 0 });

/**
 * One WHT box with a % / PKR selector. `form` holds whtBy / whtRate / whtAmount;
 * `onChange` receives the fields to merge into it.
 */
const WhtField = ({ gross, form = {}, onChange, label = 'WHT', ...textFieldProps }) => {
  const wht = computeWht(gross, form);
  return (
    <TextField
      fullWidth
      size="small"
      type="number"
      label={label}
      placeholder={wht.byAmount ? 'e.g. 1500' : 'e.g. 4.5'}
      value={wht.byAmount ? (form.whtAmount ?? '') : (form.whtRate || '')}
      onChange={(e) => onChange(wht.byAmount
        ? { whtBy: 'amount', whtAmount: e.target.value, whtRate: 0 }
        : { whtBy: 'rate', whtRate: e.target.value, whtAmount: '' })}
      inputProps={wht.byAmount ? { min: 0, step: 0.01 } : { min: 0, max: 99, step: 0.01 }}
      error={wht.invalid}
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <Select
              variant="standard"
              disableUnderline
              value={wht.byAmount ? 'amount' : 'rate'}
              onChange={(e) => {
                // Switching carries the same WHT over, expressed the other way
                const toAmount = e.target.value === 'amount';
                if (toAmount === wht.byAmount) return;
                onChange(toAmount
                  ? { whtBy: 'amount', whtAmount: wht.amount > 0 ? wht.amount : '', whtRate: 0 }
                  : { whtBy: 'rate', whtRate: wht.amount > 0 && !wht.invalid ? wht.rate : 0, whtAmount: '' });
              }}
              inputProps={{ 'aria-label': 'WHT as percent or amount' }}
              sx={{ fontSize: 14, minWidth: 56 }}
            >
              <MenuItem value="rate">%</MenuItem>
              <MenuItem value="amount">PKR</MenuItem>
            </Select>
          </InputAdornment>
        )
      }}
      helperText={wht.invalid
        ? 'Must be less than the payment amount'
        : wht.amount > 0
          ? (wht.byAmount ? `= ${wht.rate}% of the payment` : `= ${formatPKR(wht.amount)}`)
          : 'Leave empty if no WHT applies'}
      {...textFieldProps}
    />
  );
};

export default WhtField;
