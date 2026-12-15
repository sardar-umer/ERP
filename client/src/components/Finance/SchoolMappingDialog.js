import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Paper, Radio, RadioGroup, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField,
  ToggleButton, ToggleButtonGroup, Typography
} from '@mui/material';
import api from '../../services/api';

/**
 * School Receivables Phase 2: link each school campus, bank account, fee head and cash to Tovus.
 * Opens with the saved mapping, or with suggestions when Finance has not saved one yet.
 */

const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);
const accLabel = (a) => (a ? `${a.accountNumber} · ${a.name}` : '');
const ccLabel = (c) => (c ? `${c.code ? `${c.code} · ` : ''}${c.name}` : '');

const Section = ({ title, hint, children }) => (
  <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
    <Typography variant="subtitle1" fontWeight={700}>{title}</Typography>
    {hint && <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{hint}</Typography>}
    {children}
  </Paper>
);

const Pick = ({ options, value, onChange, label, getLabel = accLabel, width = 340, error }) => (
  <Autocomplete
    size="small"
    options={options}
    value={options.find((o) => String(o._id) === idOf(value)) || null}
    onChange={(_, v) => onChange(v ? v._id : null)}
    getOptionLabel={getLabel}
    isOptionEqualToValue={(o, v) => String(o._id) === String(v._id)}
    sx={{ minWidth: width }}
    renderInput={(params) => <TextField {...params} label={label} error={error} placeholder="Choose…" />}
  />
);

const SchoolMappingDialog = ({ open, onClose, onSaved }) => {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError('');
    api.get('/finance/school-receivables/mapping')
      .then((res) => { setData(res.data.data); setForm(res.data.data.mapping); })
      .catch((err) => setError(err.response?.data?.message || 'Could not load the mapping'))
      .finally(() => setLoading(false));
  }, [open]);

  const accounts = useMemo(() => data?.options?.accounts || [], [data]);
  const costCenters = data?.options?.costCenters || [];
  const byType = (...types) => accounts.filter((a) => types.includes(a.type));
  const assets = byType('Asset');
  const banks = assets.filter((a) => /bank/i.test(`${a.detailType} ${a.category}`));
  const cashAccounts = assets.filter((a) => /cash/i.test(`${a.detailType} ${a.name}`) && !/bank/i.test(a.detailType || ''));

  const setRow = (list, key, keyValue, patch) => setForm((f) => ({
    ...f, [list]: f[list].map((r) => (r[key] === keyValue ? { ...r, ...patch } : r))
  }));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await api.put('/finance/school-receivables/mapping', form);
      setData(res.data.data);
      setForm(res.data.data.mapping);
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the mapping');
    } finally {
      setSaving(false);
    }
  };

  const problems = data?.problems || [];

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle>
        School mapping · {data?.options?.company?.name || 'TIGES'}
        <Typography variant="body2" color="text.secondary">
          Where each school record will be booked in Tovus. {data && !data.mapping.saved && 'Not saved yet: these are suggestions, check them and save.'}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        {loading && <Box textAlign="center" py={4}><CircularProgress /></Box>}
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {!loading && form && (
          <>
            {problems.length > 0 ? (
              <Alert severity="warning" sx={{ mb: 2 }}>
                <Typography variant="subtitle2">Still needed before entries can be posted</Typography>
                <Box component="ul" sx={{ m: 0, pl: 2.5 }}>{problems.map((p) => <li key={p}>{p}</li>)}</Box>
              </Alert>
            ) : (
              <Alert severity="success" sx={{ mb: 2 }}>Everything is mapped.</Alert>
            )}

            <Section title="Fee receivable" hint="Every fee voucher is debited here and every payment credited here.">
              <Pick options={assets} value={form.receivableAccount} onChange={(v) => setForm((f) => ({ ...f, receivableAccount: v }))} label="Receivable account" error={!form.receivableAccount} />
            </Section>

            <Section title="Opening balances" hint="What students owed on the cut-off date is debited to the receivable and credited here.">
              <Pick options={byType('Equity')} value={form.openingAccount} onChange={(v) => setForm((f) => ({ ...f, openingAccount: v }))} label="Opening balance account" error={!form.openingAccount} />
              <Typography variant="body2" sx={{ mt: 2 }}>Fees for months up to the cut-off date, when the voucher was issued later</Typography>
              <RadioGroup row value={form.oldFeeMonths || 'opening'} onChange={(e) => setForm((f) => ({ ...f, oldFeeMonths: e.target.value }))}>
                <FormControlLabel value="opening" control={<Radio size="small" />} label="Opening balance (last year's fee)" />
                <FormControlLabel value="income" control={<Radio size="small" />} label="Income when issued (this year)" />
              </RadioGroup>
            </Section>

            <Section title="Campuses → cost centers" hint="Every entry from a campus carries its cost center.">
              <Table size="small">
                <TableHead><TableRow><TableCell>Code</TableCell><TableCell>School campus</TableCell><TableCell>Tovus cost center</TableCell></TableRow></TableHead>
                <TableBody>
                  {form.campuses.map((c) => (
                    <TableRow key={c.code}>
                      <TableCell>{c.code}</TableCell>
                      <TableCell>{c.name}</TableCell>
                      <TableCell>
                        <Pick options={costCenters} value={c.costCenter} getLabel={ccLabel} label="Cost center" error={!c.costCenter}
                          onChange={(v) => setRow('campuses', 'code', c.code, { costCenter: v })} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>

            <Section title="School bank accounts → Tovus bank accounts" hint="Payments into a school bank account are debited to the Tovus account here.">
              <Table size="small">
                <TableHead><TableRow><TableCell>Bank</TableCell><TableCell>Account number</TableCell><TableCell>Tovus account</TableCell></TableRow></TableHead>
                <TableBody>
                  {form.banks.map((b) => (
                    <TableRow key={b.accountNumber}>
                      <TableCell>{b.bankName}<Typography variant="caption" display="block" color="text.secondary">{b.accountTitle}</Typography></TableCell>
                      <TableCell sx={{ fontFamily: 'monospace' }}>{b.accountNumber}</TableCell>
                      <TableCell>
                        <Pick options={banks.length ? banks : assets} value={b.account} label="Bank account" error={!b.account}
                          onChange={(v) => setRow('banks', 'accountNumber', b.accountNumber, { account: v })} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>

            <Section title="Fee heads" hint="Income: credited to an income account. Liability: a refundable deposit (e.g. Security Fee). Skip: never booked (Arrears are old fees already counted).">
              <Table size="small">
                <TableHead><TableRow><TableCell>Code</TableCell><TableCell>Fee head</TableCell><TableCell>Treatment</TableCell><TableCell>Account</TableCell></TableRow></TableHead>
                <TableBody>
                  {form.feeHeads.map((h) => (
                    <TableRow key={h.code}>
                      <TableCell>{h.code}</TableCell>
                      <TableCell>{h.name}</TableCell>
                      <TableCell>
                        <ToggleButtonGroup size="small" exclusive value={h.treatment || null}
                          onChange={(_, v) => v !== null && setRow('feeHeads', 'code', h.code, { treatment: v, account: v === h.treatment ? h.account : null })}>
                          <ToggleButton value="income">Income</ToggleButton>
                          <ToggleButton value="liability">Liability</ToggleButton>
                          <ToggleButton value="skip">Skip</ToggleButton>
                        </ToggleButtonGroup>
                        {!h.treatment && <Chip size="small" color="warning" label="Choose" sx={{ ml: 1 }} />}
                      </TableCell>
                      <TableCell>
                        {h.treatment === 'skip' ? <Typography variant="body2" color="text.secondary">Not booked</Typography>
                          : h.treatment ? (
                            <Pick options={byType(h.treatment === 'income' ? 'Revenue' : 'Liability')} value={h.account}
                              label={h.treatment === 'income' ? 'Income account' : 'Liability account'} error={!h.account}
                              onChange={(v) => setRow('feeHeads', 'code', h.code, { account: v })} />
                          ) : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>

            <Section title="Cash payments" hint="Payments the school marks as cash.">
              <RadioGroup row value={form.cashMode} onChange={(e) => setForm((f) => ({ ...f, cashMode: e.target.value }))}>
                <FormControlLabel value="single" control={<Radio size="small" />} label="One cash account for all campuses" />
                <FormControlLabel value="per_campus" control={<Radio size="small" />} label="One per campus" />
              </RadioGroup>
              {form.cashMode === 'single' ? (
                <Box mt={1}>
                  <Pick options={cashAccounts.length ? cashAccounts : assets} value={form.cashAccount} label="Cash account" error={!form.cashAccount}
                    onChange={(v) => setForm((f) => ({ ...f, cashAccount: v }))} />
                </Box>
              ) : (
                <Stack spacing={1.5} mt={1}>
                  {form.cashByCampus.map((c) => (
                    <Stack key={c.code} direction="row" spacing={2} alignItems="center">
                      <Typography sx={{ minWidth: 280 }} variant="body2">
                        {c.code} · {form.campuses.find((x) => x.code === c.code)?.name}
                      </Typography>
                      <Pick options={cashAccounts.length ? cashAccounts : assets} value={c.account} label="Cash account" error={!c.account}
                        onChange={(v) => setRow('cashByCampus', 'code', c.code, { account: v })} />
                    </Stack>
                  ))}
                </Stack>
              )}
            </Section>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !form}
          startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
          Save mapping
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default SchoolMappingDialog;
