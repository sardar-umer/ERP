import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, CircularProgress, Grid, InputAdornment, LinearProgress, Link, MenuItem, Paper, Stack, Table,
  TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TableSortLabel, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Add as AddIcon, EditNote as OverwriteIcon, FileDownload as ExportIcon, Search as SearchIcon, Sync as SyncIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { useChargeSetup } from './SocietyCharges';
import { ApplySurchargeWindow, SurchargeRuns } from './SocietySurchargeRuns';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

const BASE = '/taj-residencia/society-management/surcharge';
const COLUMNS = [
  { key: 'order', label: 'Order' },
  { label: 'Customer' },
  { label: 'Plot' },
  { label: 'Installment' },
  { key: 'dueDate', label: 'Due date' },
  { key: 'days', label: 'Days', right: true },
  { key: 'amount', label: 'Amount', right: true },
  { key: 'balance', label: 'Balance', right: true },
  { key: 'current', label: 'Current surcharge', right: true },
  { key: 'new', label: 'New surcharge', right: true },
  { key: 'difference', label: 'Difference', right: true }
];

const todayInput = () => pakistanDay();
const count = (n) => (Number(n) || 0).toLocaleString('en-PK');
const signed = (n) => `${n > 0 ? '+' : ''}${fmtMoney(n)}`;
const plural = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;

const Tile = ({ label, value, hint, color }) => (
  <Grid item xs={12} sm={6} md={3}>
    <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h6" fontWeight={700} color={color}>{value}</Typography>
      {hint ? <Typography variant="caption" color="text.secondary">{hint}</Typography> : null}
    </Paper>
  </Grid>
);

/** Society Management → Surcharge: overdue installments and the surcharge they get up to a date, which can be saved and undone */
export default function SocietySurcharge() {
  const [options, setOptions] = useState({ sectors: [], types: [], sizes: [], installmentTypes: ['Principal'] });
  const [copy, setCopy] = useState(null);
  const [form, setForm] = useState({
    sectors: [], type: '', size: '', installmentType: 'Principal', endDate: todayInput(), rate: '0.05', basis: 'amount', orderCodes: '', voucherCodes: ''
  });
  // The search that was sent: paging, sorting and the export use it, not what is being typed
  const [sent, setSent] = useState(null);
  const [result, setResult] = useState(null);
  const [searching, setSearching] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const setup = useChargeSetup();
  const [applying, setApplying] = useState(''); // 'add' or 'overwrite': its window is open
  const [savedRun, setSavedRun] = useState(null);
  const latest = useRef(0);

  const loadOptions = useCallback(async () => {
    try {
      const { copy: state, ...choices } = (await api.get(`${BASE}/options`)).data.data;
      setOptions(choices);
      setCopy(state);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the page');
    }
  }, []);
  useEffect(() => { loadOptions(); }, [loadOptions]);

  const reading = Boolean(copy?.reading);
  useEffect(() => {
    if (!reading) return undefined;
    const t = setInterval(loadOptions, 10000);
    return () => clearInterval(t);
  }, [reading, loadOptions]);

  const startCopy = async () => {
    setError('');
    try {
      await api.post(`${BASE}/copy`);
    } catch (err) {
      if (err.response?.status !== 409) {
        setError(err.response?.data?.message || 'Could not start reading the installments');
        return;
      }
    }
    setCopy((c) => ({ ...c, reading: true, lastError: null }));
  };

  const run = useCallback(async (query, readNow = false) => {
    latest.current += 1;
    const mine = latest.current;
    setSearching(true);
    setError('');
    try {
      const res = await api.post(`${BASE}/search`, { ...query, page: query.page + 1, readNow });
      if (mine !== latest.current) return;
      // Only a new search checks the codes with the Taj ERP; its messages stay while turning pages
      setResult((old) => (readNow ? res.data.data : { ...res.data.data, notReadNow: old?.notReadNow || [], notRefreshed: old?.notRefreshed || 0 }));
      setSent(query);
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not search the overdue installments');
    } finally {
      if (mine === latest.current) setSearching(false);
    }
  }, []);

  const hasCodes = Boolean(form.orderCodes.trim() || form.voucherCodes.trim());
  const rate = Number(form.rate);
  const missing = !form.type && !hasCodes ? 'Select a type, or enter order or voucher codes.'
    : !form.endDate ? 'Enter the end date.'
      : !(rate > 0 && rate <= 10) ? 'Enter a surcharge rate above 0, up to 10.' : '';

  const search = (e) => {
    e.preventDefault();
    if (missing) {
      setError(missing);
      return;
    }
    run({ ...form, page: 0, limit: sent?.limit || 50, sortBy: sent?.sortBy || 'order', sortDir: sent?.sortDir || 'desc' }, true);
  };

  const exportCsv = async () => {
    setExporting(true);
    setError('');
    try {
      const res = await api.post(`${BASE}/export`, sent, { responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Society-Surcharge-until-${sent.endDate}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the overdue installments');
    } finally {
      setExporting(false);
    }
  };

  const set = (key) => (e) => { const { value } = e.target; setForm((f) => ({ ...f, [key]: value })); };
  const sortBy = (key) => run({ ...sent, page: 0, sortBy: key, sortDir: sent.sortBy === key && sent.sortDir === 'desc' ? 'asc' : 'desc' });

  const formNow = JSON.stringify(form);
  const formSent = sent ? JSON.stringify(Object.fromEntries(Object.keys(form).map((k) => [k, sent[k]]))) : '';
  const changed = Boolean(sent) && formNow !== formSent;
  const totals = result?.totals;
  const rows = result?.rows || [];
  const incomplete = copy && copy.ordersCopied < copy.ordersTotal;
  const cannotSave = !setup.on ? 'Surcharges are still kept in the Taj ERP: saving starts on the day of the switch-over.'
    : !setup.canChange ? 'Your role needs the "approve" right on Society Management for this.' : '';
  const saved = (text) => {
    setApplying('');
    setSavedRun({ text, at: Date.now() });
    if (sent) run({ ...sent, page: 0 });
  };

  return (
    <Box>
      {copy && (incomplete || reading || copy.lastError) ? (
        <Alert
          severity={reading ? 'info' : 'warning'}
          sx={{ mb: 2 }}
          action={reading ? null : (
            <Button color="inherit" size="small" startIcon={<SyncIcon />} onClick={startCopy} sx={{ whiteSpace: 'nowrap' }}>
              {incomplete ? 'Copy the rest' : 'Try again'}
            </Button>
          )}
        >
          {incomplete
            ? `Installments are copied for ${count(copy.ordersCopied)} of ${count(copy.ordersTotal)} orders, so a search by sector, type or size is not complete yet. Order codes work for every order.`
            : reading ? 'Reading the latest balances from the Taj ERP.' : 'All orders are copied, but the last update was not finished.'}
          {reading ? ` ${copy.progress ? `${count(copy.progress.done)} of ${count(copy.progress.total)} read. ` : ''}All orders take 1 to 3 hours; you can keep working.` : ''}
          {copy.lastError ? ` ${copy.lastError}` : ''}
        </Alert>
      ) : null}

      <Paper variant="outlined" component="form" noValidate onSubmit={search} sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6} md={3}>
            <Autocomplete
              multiple size="small" limitTags={2} disableCloseOnSelect options={options.sectors} value={form.sectors}
              onChange={(_, sectors) => setForm((f) => ({ ...f, sectors }))}
              renderInput={(params) => (
                <TextField {...params} label="Sector(s)" placeholder={form.sectors.length ? '' : 'All sectors'} InputLabelProps={{ ...params.InputLabelProps, shrink: true }} />
              )}
            />
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <TextField select fullWidth size="small" required={!hasCodes} label="Type" value={form.type} onChange={set('type')}>
              <MenuItem value="">{hasCodes ? 'All types' : 'Select type'}</MenuItem>
              {options.types.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <Autocomplete
              size="small" options={options.sizes} value={form.size || null}
              onChange={(_, v) => setForm((f) => ({ ...f, size: v || '' }))}
              renderInput={(params) => <TextField {...params} label="Size" placeholder="All sizes" InputLabelProps={{ ...params.InputLabelProps, shrink: true }} />}
            />
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <Autocomplete
              size="small" options={options.installmentTypes} value={form.installmentType || null}
              onChange={(_, v) => setForm((f) => ({ ...f, installmentType: v || '' }))}
              renderInput={(params) => (
                <TextField {...params} label="Installment type" placeholder="All installment types" InputLabelProps={{ ...params.InputLabelProps, shrink: true }}
                  helperText="The Taj ERP charges Principal only" />
              )}
            />
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <TextField fullWidth size="small" required type="date" label="End date" value={form.endDate} onChange={set('endDate')}
              InputLabelProps={{ shrink: true }} helperText="Surcharge is counted up to this day" />
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <TextField fullWidth size="small" required type="number" label="Surcharge rate" value={form.rate} onChange={set('rate')}
              inputProps={{ step: 0.01, min: 0 }} InputProps={{ endAdornment: <InputAdornment position="end">% per day</InputAdornment> }} />
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <TextField fullWidth size="small" multiline minRows={2} maxRows={5} label="Order code(s)" value={form.orderCodes} onChange={set('orderCodes')}
              placeholder="Paste comma or newline separated codes" InputLabelProps={{ shrink: true }} />
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <TextField fullWidth size="small" multiline minRows={2} maxRows={5} label="Voucher code(s)" value={form.voucherCodes} onChange={set('voucherCodes')}
              placeholder="Paste comma or newline separated codes" InputLabelProps={{ shrink: true }} />
          </Grid>
          <Grid item xs={12} sm={6} md={3}>
            <TextField select fullWidth size="small" label="Calculate on" value={form.basis} onChange={set('basis')}>
              <MenuItem value="amount">Full installment amount (as the Taj ERP)</MenuItem>
              <MenuItem value="balance">Unpaid balance only</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={12} md={9}>
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent={{ md: 'flex-end' }}>
              <Button type="submit" variant="contained" disabled={searching} startIcon={searching ? <CircularProgress size={14} /> : <SearchIcon />}>
                {searching ? 'Searching…' : 'Search Overdue'}
              </Button>
              <Button variant="outlined" onClick={exportCsv} disabled={exporting || searching || changed || !totals?.installments}
                startIcon={exporting ? <CircularProgress size={14} /> : <ExportIcon />}>
                Export CSV
              </Button>
              {[['add', 'Add Surcharge', <AddIcon key="a" />], ['overwrite', 'Overwrite Surcharge', <OverwriteIcon key="o" />]].map(([mode, label, icon]) => (
                <Tooltip key={mode} title={cannotSave}>
                  <span>
                    <Button variant="contained" color={mode === 'overwrite' ? 'error' : 'primary'} startIcon={icon} onClick={() => setApplying(mode)}
                      disabled={Boolean(cannotSave) || searching || changed || !totals?.installments}>{label}</Button>
                  </span>
                </Tooltip>
              ))}
            </Stack>
          </Grid>
        </Grid>
      </Paper>

      {applying ? <ApplySurchargeWindow mode={applying} search={sent} totals={totals} onSaved={saved} onClose={() => setApplying('')} /> : null}
      {savedRun ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSavedRun(null)}>{savedRun.text}</Alert> : null}
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {changed ? <Alert severity="info" sx={{ mb: 2 }}>The form has changed. Press "Search Overdue" to see the new result.</Alert> : null}
      {result?.ordersNotFound.length ? (
        <Alert severity="warning" sx={{ mb: 2 }}>No such order: {result.ordersNotFound.slice(0, 20).join(', ')}{result.ordersNotFound.length > 20 ? '…' : ''}</Alert>
      ) : null}
      {result?.vouchersNotFound.length ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Voucher not found{incomplete ? ' in the orders copied so far' : ''}: {result.vouchersNotFound.slice(0, 20).join(', ')}{result.vouchersNotFound.length > 20 ? '…' : ''}
        </Alert>
      ) : null}
      {result?.notReadNow.length ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The Taj ERP did not answer for {result.notReadNow.slice(0, 20).join(', ')}{result.notReadNow.length > 20 ? '…' : ''}; the last copy is used where there is one.
        </Alert>
      ) : null}
      {result?.notRefreshed ? (
        <Alert severity="info" sx={{ mb: 2 }}>The first 50 orders were read from the Taj ERP now. The other {count(result.notRefreshed)} use the last copy.</Alert>
      ) : null}

      {result ? (
        <Box sx={{ opacity: searching ? 0.5 : 1 }}>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Tile label="Overdue installments" value={count(totals.installments)} hint={`in ${plural(totals.orders, 'order')}`} />
            <Tile label="Unpaid balance (Rs)" value={fmtMoney(totals.balance)} hint={`of ${fmtMoney(totals.amount)} due`} />
            <Tile label="New surcharge (Rs)" value={fmtMoney(totals.newSurcharge)} hint={`${sent.rate}% per day until ${fmtDay(sent.endDate)}`} color="primary.main" />
            <Tile label="Difference (Rs)" value={signed(totals.difference)} hint={`Current surcharge ${fmtMoney(totals.surcharge)}`} />
          </Grid>
          <Paper variant="outlined">
            <Box sx={{ height: 4 }}>{searching ? <LinearProgress /> : null}</Box>
            <TableContainer sx={{ maxHeight: '65vh' }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    {COLUMNS.map((c) => (
                      <TableCell key={c.label} align={c.right ? 'right' : 'left'} sx={{ fontWeight: 700 }} sortDirection={c.key && sent.sortBy === c.key ? sent.sortDir : false}>
                        {c.key ? (
                          <TableSortLabel active={sent.sortBy === c.key} direction={sent.sortBy === c.key ? sent.sortDir : 'desc'} onClick={() => sortBy(c.key)}>{c.label}</TableSortLabel>
                        ) : c.label}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r, i) => (
                    <TableRow key={`${r.orderNumber}-${r.voucherCode}-${i}`} hover sx={{ '& td': { verticalAlign: 'top' } }}>
                      <TableCell>
                        <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${r.orderNumber}`} fontWeight={700} underline="hover">{r.orderNumber}</Link>
                        <Typography variant="caption" color="text.secondary" display="block">{r.status}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{r.customerName || '—'}</Typography>
                        <Typography variant="caption" color="text.secondary">Code: {r.customerCode || '—'}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{r.block || '—'}</Typography>
                        <Typography variant="caption" color="text.secondary">{[r.plotSize, r.plotNumber].filter(Boolean).join(' | ')}</Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{r.type || '—'}</Typography>
                        <Typography variant="caption" color="text.secondary">Voucher {r.voucherCode}</Typography>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(r.dueDate)}</TableCell>
                      <TableCell align="right">{count(r.days)}</TableCell>
                      <TableCell align="right">{fmtMoney(r.amount)}</TableCell>
                      <TableCell align="right">{fmtMoney(r.balance)}</TableCell>
                      <TableCell align="right">
                        <Typography variant="body2">{r.surcharge ? fmtMoney(r.surcharge) : '—'}</Typography>
                        {r.surchargeDiscount ? <Typography variant="caption" color="text.secondary">{fmtMoney(r.surchargeDiscount)} waived</Typography> : null}
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>{fmtMoney(r.newSurcharge)}</TableCell>
                      <TableCell align="right" sx={{ color: r.difference ? 'text.primary' : 'text.secondary' }}>{signed(r.difference)}</TableCell>
                    </TableRow>
                  ))}
                  {!rows.length ? (
                    <TableRow>
                      <TableCell colSpan={COLUMNS.length} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                        No overdue installment matches this search{incomplete && !hasCodes ? ' in the orders copied so far' : ''}.
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination
              component="div"
              count={totals.installments}
              page={totals.installments ? Math.min(sent.page, Math.ceil(totals.installments / sent.limit) - 1) : 0}
              rowsPerPage={sent.limit}
              rowsPerPageOptions={[25, 50, 100, 200]}
              onPageChange={(_, page) => run({ ...sent, page })}
              onRowsPerPageChange={(e) => run({ ...sent, page: 0, limit: Number(e.target.value) })}
              showFirstButton
              showLastButton
            />
          </Paper>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
            Nothing is saved until you press Add or Overwrite Surcharge. New surcharge = {sent.basis === 'amount' ? 'full installment amount' : 'unpaid balance'} × days after the due date × {sent.rate}%.
            {!setup.on && totals.oldestReadAt ? ` Balances were read from the Taj ERP ${fmtDateTime(totals.oldestReadAt)} or later.` : ''}
          </Typography>
        </Box>
      ) : null}

      {setup.on ? <SurchargeRuns canChange={setup.canChange} reload={savedRun?.at} onSaved={saved} /> : null}

      {!setup.on && copy && !reading && !incomplete && !copy.lastError ? (
        <Button size="small" startIcon={<SyncIcon />} onClick={startCopy} sx={{ mt: 2 }}>
          Update all balances{copy.lastSuccessAt ? ` (last ${fmtDateTime(copy.lastSuccessAt)})` : ''}
        </Button>
      ) : null}
    </Box>
  );
}
