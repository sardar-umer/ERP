import React, { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Grid, Link, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow } from './SocietyCharges';
import SocietyFinanceLink from './SocietyFinanceLink';
import { Filters, WorkTable, useWorkList } from './SocietyWorkParts';
import { fmtDay, fmtMoney } from './societyFormat';
import { WORK_URL, messageOf, today } from './societyWork';

const URL = `${WORK_URL}/finance`;
const STATUS = { draft: ['Draft, waits for signatures', 'warning'], posted: ['Posted', 'success'] };
const VoucherLink = ({ id, number }) => <Link component={RouterLink} to={`/finance/vouchers/${id}`} fontWeight={600} sx={{ whiteSpace: 'nowrap' }}>{number || 'Voucher'}</Link>;
const VoucherState = ({ status }) => <Chip size="small" variant="outlined" label={STATUS[status]?.[0] || status} color={STATUS[status]?.[1] || 'default'} />;

const Row = ({ label, amount, bold, color }) => (
  <TableRow><TableCell sx={{ fontWeight: bold ? 700 : 400 }}>{label}</TableCell><TableCell align="right" sx={{ fontWeight: bold ? 700 : 400, color, whiteSpace: 'nowrap' }}>{fmtMoney(amount)}</TableCell></TableRow>
);

/** Advances of the time before the start date, against the account Finance chooses */
function OpeningWindow({ data, onSaved, onClose }) {
  const [accounts, setAccounts] = useState([]);
  const [account, setAccount] = useState(null);
  useEffect(() => {
    api.get(`${URL}/setup`).then(({ data: { data: d } }) => setAccounts(d.accounts.filter((a) => a.companyId === d.residencia && ['Equity', 'Asset', 'Liability'].includes(a.type) && a._id !== d.setup.advancesAccount))).catch(() => setAccounts([]));
  }, []);
  const save = async () => onSaved((await api.post(`${URL}/opening`, { amount: data.difference, account: account?._id })).data.data.voucher);
  return (
    <FormWindow title="Opening balance of customer advances" button="Make draft voucher" onSave={save} onClose={onClose}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <Typography>Rs {fmtMoney(data.difference)} is not in the advances account yet. The voucher is dated the day before {fmtDay(data.startDate)} and stays a draft until Finance has signed it.</Typography>
        <Autocomplete size="small" options={accounts} value={account} onChange={(_, a) => setAccount(a)} getOptionLabel={(a) => `${a.accountNumber} ${a.name}`} isOptionEqualToValue={(a, b) => a._id === b._id}
          renderInput={(p) => <TextField {...p} required label="Account on the other side" helperText="Finance decides this, for example the opening balance or retained earnings account" />} />
      </Stack>
    </FormWindow>
  );
}

function FeesWindow({ fees, onSaved, onClose }) {
  const [date, setDate] = useState(today());
  const save = async () => onSaved((await api.post(`${URL}/fees`, { date, fees: fees.toBook.fees, surcharge: fees.toBook.surcharge })).data.data.voucher);
  return (
    <FormWindow title="Move fees and surcharge to income" button="Make draft voucher" onSave={save} onClose={onClose}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <Typography>Transfer and file opening fees Rs {fmtMoney(fees.toBook.fees)}, surcharge Rs {fmtMoney(fees.toBook.surcharge)}. Only the ones with an income account under Accounts are moved.</Typography>
        <TextField size="small" type="date" label="Voucher date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
      </Stack>
    </FormWindow>
  );
}

function Check({ data, reload, onDone }) {
  const [open, setOpen] = useState('');
  const done = (voucher) => { setOpen(''); onDone(`Draft voucher ${voucher} is made. Finance signs it under Vouchers.`); reload(); };
  const { fees, opening, ledger } = data;
  const agrees = Math.abs(data.difference) < 1;
  return (
    <Stack spacing={2}>
      <Alert severity={data.on ? 'success' : 'info'}>
        {data.on ? 'The link is on: every verified receipt and every completed buyback, cancellation or merger makes its voucher at once.'
          : 'The link is switched off: no vouchers are made. The accounts can be chosen and the figures checked now.'}
      </Alert>
      {!data.ready ? <Alert severity="warning">{data.isAdmin ? 'Choose' : 'A Society Management administrator has to choose'} the start date and the account for customer advances under Accounts. The comparison below is not complete without them.</Alert> : null}
      <Grid container spacing={2}>
        <Grid item xs={12} md={7}>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead><TableRow><TableCell sx={{ fontWeight: 700 }}>Customer advances</TableCell><TableCell align="right" sx={{ fontWeight: 700 }}>Rs</TableCell></TableRow></TableHead>
              <TableBody>
                {data.society.map((r) => <Row key={r.label} {...r} />)}
                <Row label="Should be in Finance" amount={data.should} bold />
                <Row label="Vouchers from Society Management" amount={ledger.tovus} />
                <Row label="Other vouchers on this account" amount={ledger.others} />
                <Row label="Is in Finance" amount={ledger.balance} bold />
                <Row label="Difference" amount={data.difference} bold color={agrees ? 'success.main' : 'error.main'} />
              </TableBody>
            </Table>
          </TableContainer>
        </Grid>
        <Grid item xs={12} md={5}>
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography fontWeight={700} sx={{ mb: 1 }}>Opening balance</Typography>
              {opening ? <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap><VoucherLink id={opening.entry} number={opening.number} /><Typography variant="body2">Rs {fmtMoney(opening.amount)}</Typography><VoucherState status={opening.status} /></Stack> : (
                <>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>What customers had paid before the start date. Make it once, on the start date, before new receipts are verified.</Typography>
                  {data.isAdmin ? <Button size="small" variant="outlined" disabled={!data.ready || agrees} onClick={() => setOpen('opening')}>Make opening voucher</Button> : null}
                </>
              )}
            </Paper>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography fontWeight={700} sx={{ mb: 1 }}>Fees and surcharge</Typography>
              <Typography variant="body2" sx={{ mb: 1 }}>To move to income: fees Rs {fmtMoney(fees.toBook.fees)}, surcharge Rs {fmtMoney(fees.toBook.surcharge)}{fees.toBook.fees < 0 || fees.toBook.surcharge < 0 ? '. Below 0: given back with a buyback, a cancellation or an un-applied payment.' : ''}</Typography>
              {fees.canBook ? <Button size="small" variant="outlined" disabled={!data.ready || (!fees.toBook.fees && !fees.toBook.surcharge)} onClick={() => setOpen('fees')}>Move to income</Button>
                : <Typography variant="body2" color="text.secondary">Without an income account under Accounts they stay in customer advances.</Typography>}
              {fees.runs.slice(0, 6).map((r) => (
                <Stack key={r.id} direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1 }}><VoucherLink id={r.entry} number={r.number} /><Typography variant="body2">{fmtDay(r.date)}, Rs {fmtMoney(r.amount)}</Typography><VoucherState status={r.status} /></Stack>
              ))}
            </Paper>
          </Stack>
        </Grid>
      </Grid>
      {open === 'opening' ? <OpeningWindow data={data} onSaved={done} onClose={() => setOpen('')} /> : null}
      {open === 'fees' ? <FeesWindow fees={fees} onSaved={done} onClose={() => setOpen('')} /> : null}
    </Stack>
  );
}

const KINDS = [{ value: 'receipts', label: 'Receipts' }, { value: 'closings', label: 'Buyback, cancellation, merger' }];
function Vouchers({ onDone, onError }) {
  const [filters, setFilters] = useState({ kind: 'receipts', state: 'waiting' });
  const [busy, setBusy] = useState(false);
  const list = useWorkList('/finance/vouchers', filters);
  const waits = filters.state === 'waiting';
  const book = async () => {
    setBusy(true);
    try {
      const { tried, booked } = (await api.post(`${URL}/vouchers`)).data.data;
      onDone(`${booked} of ${tried} booked.${tried > booked ? ' The reason of the others is in the list.' : ''}`);
      list.load();
    } catch (err) { onError(messageOf(err, 'Could not book them')); } finally { setBusy(false); }
  };
  const columns = [
    { key: 'name', label: 'Record', render: (r) => <><b>{r.name}</b>{r.instrument ? <Typography variant="caption" display="block" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{r.instrument}</Typography> : null}</> },
    { key: 'date', label: 'Date', oneLine: true, render: (r) => fmtDay(r.date) }, { key: 'customer', label: 'Customer' }, ...(filters.kind === 'receipts' ? [{ key: 'bank', label: 'Bank', oneLine: true }] : []),
    { key: 'amount', label: 'Amount', align: 'right', oneLine: true, render: (r) => fmtMoney(r.amount) },
    waits ? { key: 'reason', label: 'Voucher', minWidth: 260, render: (r) => (r.reason ? <Typography variant="body2" color="warning.main">{r.reason}</Typography>
      : r.plan?.length ? r.plan.map((v) => <Typography key={v.company} variant="body2">{v.company}: Dr {v.debit}, Cr {v.credit}</Typography>) : 'Ready') }
      : { key: 'entries', label: 'Voucher', render: (r) => <Stack>{r.entries.map((e) => <VoucherLink key={e.id} {...e} />)}</Stack> }
  ];
  return (
    <>
      <Filters value={filters} onChange={setFilters} size={4} fields={[{ key: 'kind', label: 'Records', noAll: true, choices: KINDS }, { key: 'state', label: 'Voucher', noAll: true, choices: [{ value: 'waiting', label: 'Not made yet' }, { value: 'booked', label: 'Made' }] }]} />
      {waits && list.data?.on && list.data.total ? <Button variant="contained" size="small" sx={{ mb: 2 }} disabled={busy} startIcon={busy ? <CircularProgress size={14} /> : null} onClick={book}>Make the vouchers now (200 at a time)</Button> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <WorkTable list={list} columns={columns} rowKey={(r) => r.id} empty={waits ? 'Nothing waits: every verified record has its voucher.' : 'No vouchers yet.'} />
    </>
  );
}

function Compare() {
  const [f, setF] = useState(() => ({ from: `${Number(today().slice(0, 4)) - 1}-${today().slice(5, 7)}-01`, to: today() }));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!f.from || !f.to) return undefined;
    let here = true;
    const t = setTimeout(() => {
      api.get(`${URL}/compare`, { params: f }).then((r) => { if (here) { setData(r.data.data); setError(''); } }).catch((err) => { if (here) setError(messageOf(err)); });
    }, 400);
    return () => { here = false; clearTimeout(t); };
  }, [f]);
  return (
    <>
      <Filters value={f} onChange={setF} size={3} fields={[{ key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }]} />
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {data && !data.mapped ? <Alert severity="info">The bank accounts have to be chosen under Accounts first.</Alert> : null}
      {!data && !error ? <CircularProgress /> : null}
      {data?.mapped ? (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Received = verified deposits by credit date. Other entries = everything else debited to the same bank account, such as vouchers typed by hand.</Typography>
          <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: '65vh' }}>
            <Table size="small" stickyHeader>
              <TableHead><TableRow>{['Month', 'Finance account', 'Society bank', 'Received', 'Vouchers from here', 'Other entries', 'Difference'].map((h, k) => <TableCell key={h} align={k > 2 ? 'right' : undefined} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{h}</TableCell>)}</TableRow></TableHead>
              <TableBody>
                {data.rows.map((r) => (
                  <TableRow key={r.key} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.month}</TableCell>
                    <TableCell>{r.account}<Typography variant="caption" display="block" color="text.secondary">{r.company}</Typography>{r.twice ? <Chip size="small" color="error" variant="outlined" label="Also booked by hand: check for double entries" /> : null}</TableCell>
                    <TableCell>{r.banks}</TableCell>
                    {['received', 'booked', 'others', 'difference'].map((k) => <TableCell key={k} align="right" sx={{ whiteSpace: 'nowrap', fontWeight: k === 'difference' ? 700 : 400 }}>{fmtMoney(r[k])}</TableCell>)}
                  </TableRow>
                ))}
                {!data.rows.length ? <TableRow><TableCell colSpan={7} align="center" sx={{ py: 5, color: 'text.secondary' }}>Nothing in this period.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      ) : null}
    </>
  );
}

function RefundWindow({ row, cheque, accounts, onSaved, onClose }) {
  const [account, setAccount] = useState('');
  const save = async () => onSaved((await api.post(`${URL}/refunds/${row.id}/${cheque.id}`, { account })).data.data.voucher);
  return (
    <FormWindow title={`Payment voucher for cheque ${cheque.number}`} button="Make draft voucher" onSave={save} onClose={onClose}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <Typography>{row.name}: Rs {fmtMoney(cheque.amount)} to {cheque.title}, dated {fmtDay(cheque.issueDate)}</Typography>
        <TextField select required size="small" label="Bank account the cheque is drawn on" value={account} onChange={(e) => setAccount(e.target.value)}>
          {accounts.map((a) => <MenuItem key={a._id} value={a._id}>{a.accountNumber} {a.name}</MenuItem>)}
        </TextField>
      </Stack>
    </FormWindow>
  );
}

function Refunds({ onDone }) {
  const [filters, setFilters] = useState({ search: '', state: 'open' });
  const list = useWorkList('/finance/refunds', filters);
  const [open, setOpen] = useState(null);
  const { data } = list;
  const money = (key, label) => ({ key, label, align: 'right', oneLine: true, render: (r) => fmtMoney(r[key]) });
  const columns = [
    { key: 'name', label: 'Request', render: (r) => <Link component={RouterLink} fontWeight={700} to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${r.orderNumber}`}>{r.name}</Link> },
    { key: 'customer', label: 'Customer' }, { key: 'date', label: 'Completed', oneLine: true, render: (r) => fmtDay(r.date) }, money('due', 'To pay back'), money('paid', 'Paid'), money('left', 'Left'),
    {
      key: 'cheques', label: 'Cheques', minWidth: 300,
      render: (r) => (
        <Stack spacing={0.75}>
          {!r.booked ? <Typography variant="body2" color="warning.main">Its own voucher is not made yet: see Vouchers</Typography> : null}
          {r.cheques.map((c) => (
            <Stack key={c.id} direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="body2">{c.number}, Rs {fmtMoney(c.amount)}</Typography>
              {c.voucher ? <><VoucherLink {...c.voucher} /><VoucherState status={c.voucher.status} /></>
                : r.booked && data.on ? <Button size="small" onClick={() => setOpen({ row: r, cheque: c })} aria-label={`Payment voucher for cheque ${c.number}`}>Payment voucher</Button> : null}
            </Stack>
          ))}
          {!r.cheques.length ? <Typography variant="body2" color="text.secondary">No cheque entered. Enter it on the request, button Cheques.</Typography> : null}
        </Stack>
      )
    }
  ];
  return (
    <>
      <Filters value={filters} onChange={setFilters} size={4} fields={[{ key: 'search', label: 'Order or customer' }, { key: 'state', label: 'Show', noAll: true, choices: [{ value: 'open', label: 'Not fully paid' }, { value: 'all', label: 'All' }] }]} />
      {data?.totals ? <Typography sx={{ mb: 1 }}>To pay back Rs {fmtMoney(data.totals.due)}, paid Rs {fmtMoney(data.totals.paid)}, left Rs {fmtMoney(data.totals.left)}</Typography> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <WorkTable list={list} columns={columns} rowKey={(r) => r.id} empty="No completed buyback or cancellation with money to pay back." />
      {open ? <RefundWindow {...open} accounts={data.accounts} onClose={() => setOpen(null)} onSaved={(v) => { setOpen(null); onDone(`Draft payment voucher ${v} is made. Finance signs it under Vouchers.`); list.load(); }} /> : null}
    </>
  );
}

/** Society Management → Finance Link: the society's money in main Finance */
export default function SocietyFinance() {
  const [tab, setTab] = useState('check');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState(null);
  const load = useCallback(async () => {
    try {
      setData((await api.get(`${URL}/check`)).data.data);
      setError('');
    } catch (err) { setError(messageOf(err, 'Could not load the figures')); }
  }, []);
  useEffect(() => { if (tab === 'check') load(); }, [load, tab]);
  const done = (text) => setMessage({ severity: 'success', text });
  const failed = (text) => setMessage({ severity: 'error', text });
  if (error && !data) return <Alert severity="error">{error}</Alert>;
  if (!data) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /><Typography color="text.secondary" sx={{ mt: 1 }}>Adding up the orders</Typography></Box>;
  return (
    <Box>
      <Tabs value={tab} onChange={(_, v) => { setTab(v); setMessage(null); }} variant="scrollable" sx={{ mb: 2 }}>
        <Tab value="check" label="Check" /><Tab value="vouchers" label="Vouchers" /><Tab value="refunds" label="Refund cheques" /><Tab value="compare" label="Banks by month" />
        {data.isAdmin ? <Tab value="accounts" label="Accounts" /> : null}
      </Tabs>
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {tab === 'check' ? <Check data={data} reload={load} onDone={done} /> : null}
      {tab === 'vouchers' ? <Vouchers onDone={done} onError={failed} /> : null}
      {tab === 'refunds' ? <Refunds onDone={done} /> : null}
      {tab === 'compare' ? <Compare /> : null}
      {tab === 'accounts' ? <SocietyFinanceLink onDone={done} /> : null}
    </Box>
  );
}
