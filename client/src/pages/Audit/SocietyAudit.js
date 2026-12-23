import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, Grid, LinearProgress, Link, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs,
  TextField, ToggleButton, ToggleButtonGroup, Typography
} from '@mui/material';
import { FactCheck as AuditIcon } from '@mui/icons-material';
import api from '../../services/api';
import { FormWindow } from '../TajResidencia/SocietyManagement/SocietyCharges';
import { DetailWindow, StatusChip } from '../TajResidencia/SocietyManagement/SocietyCreditNotes';
import { ChangeLog, Filters, ReasonWindow, WorkTable, useWorkList } from '../TajResidencia/SocietyManagement/SocietyWorkParts';
import { fmtDateTime, fmtDay, fmtMoney } from '../TajResidencia/SocietyManagement/societyFormat';
import { messageOf } from '../TajResidencia/SocietyManagement/societyWork';

const URL = '/audit/society';
const TABS = [['changes', 'Changes'], ['waivers', 'Discounts and waivers'], ['order', 'By order'], ['decisions', 'Decisions and findings'], ['notes', 'Credit notes']];
const STATES = {
  open: ['Not checked', 'default'], cleared: ['Cleared', 'success'], not_cleared: ['Not cleared', 'error'], changed: ['Changed since cleared', 'warning']
};
const STATE_CHOICES = [{ value: '', label: 'To check' }, { value: 'cleared', label: 'Cleared' }, { value: 'not_cleared', label: 'Not cleared' }, { value: 'all', label: 'All' }];
const SEVERITIES = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['critical', 'Critical']];

function AuditState({ audit }) {
  const [label, color] = STATES[audit.state];
  const { finding: f } = audit;
  return (
    <>
      <Chip size="small" variant="outlined" color={color} label={label} />
      {audit.byName ? <Typography variant="caption" display="block" color="text.secondary">{audit.byName}{audit.inTaj ? ' in the Taj ERP' : ''}, {fmtDay(audit.at)}{audit.withCharge ? ', with its charge' : ''}</Typography> : null}
      {audit.remark ? <Typography variant="caption" display="block" sx={{ overflowWrap: 'anywhere' }}>{audit.remark}</Typography> : null}
      {f ? <Typography variant="caption" display="block" color={f.overdue ? 'error' : 'text.secondary'}>{f.number}{f.person ? `, ${f.person.name}` : ''}{f.dueDate ? `, by ${fmtDay(f.dueDate)}` : ''}{f.overdue ? ' (late)' : ''}</Typography> : null}
    </>
  );
}

/** Clear one charge or change, or report it as a finding */
function ReviewWindow({ item, today, onSaved, onClose }) {
  const { audit } = item;
  const [state, setState] = useState(audit.state === 'not_cleared' ? 'not_cleared' : 'cleared');
  const [f, setF] = useState({ remark: '', severity: audit.finding?.severity || 'medium', dueDate: '' });
  const [person, setPerson] = useState(audit.finding?.person || null);
  const [typed, setTyped] = useState('');
  const [people, setPeople] = useState([]);
  const set = (key) => (e) => setF((v) => ({ ...v, [key]: e.target.value }));
  const cleared = state === 'cleared';

  useEffect(() => {
    if (cleared || typed.trim().length < 2) return undefined;
    let here = true;
    const t = setTimeout(() => { api.get(`${URL}/people`, { params: { search: typed } }).then((res) => { if (here) setPeople(res.data.data); }).catch(() => {}); }, 300);
    return () => { here = false; clearTimeout(t); };
  }, [typed, cleared]);

  const save = async () => {
    const { data } = await api.post(`${URL}/review`, { key: item.key, rev: audit.rev || 0, state, remark: f.remark, ...(cleared ? {} : { severity: f.severity, assignedTo: person?._id, dueDate: f.dueDate }) });
    onSaved(cleared ? 'Cleared' : `Reported as finding ${data.data.finding}`);
  };
  const { figures } = item;
  return (
    <FormWindow title={`Order ${item.orderCode}${item.voucherCode ? `, voucher ${item.voucherCode}` : ''}`} button={cleared ? 'Clear' : 'Report as finding'} color={cleared ? 'success' : 'error'} onSave={save} onClose={onClose}>
      <Typography sx={{ overflowWrap: 'anywhere' }}>{item.title}</Typography>
      {item.reason ? <Typography variant="body2" color="text.secondary">Reason given: {item.reason}</Typography> : null}
      {item.byName && item.kind === 'change' ? <Typography variant="body2" color="text.secondary">By {item.byName}, {fmtDateTime(item.at)}</Typography> : null}
      {figures ? <Typography variant="body2" color="text.secondary">Discount Rs {fmtMoney(figures.discount)} · surcharge Rs {fmtMoney(figures.surcharge)} · waived Rs {fmtMoney(figures.surchargeDiscount)}</Typography> : null}
      <ToggleButtonGroup exclusive size="small" value={state} onChange={(_, v) => v && setState(v)} sx={{ my: 2 }}>
        <ToggleButton value="cleared" color="success">Cleared</ToggleButton>
        <ToggleButton value="not_cleared" color="error">Not cleared</ToggleButton>
      </ToggleButtonGroup>
      <Grid container spacing={2}>
        <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} required={!cleared} label={cleared ? 'Remark' : 'What is wrong'} value={f.remark} onChange={set('remark')} inputProps={{ maxLength: 1000 }} /></Grid>
        {cleared ? null : (
          <>
            <Grid item xs={12}>
              <Autocomplete size="small" options={people} value={person} filterOptions={(x) => x} onChange={(_, v) => setPerson(v)} onInputChange={(_, v) => setTyped(v)} getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a._id === b._id}
                noOptionsText={typed.trim().length < 2 ? 'Type a name' : 'Nobody found'} renderInput={(p) => <TextField {...p} required label="Who has to correct it" />}
                renderOption={(p, o) => <li {...p} key={o._id}>{o.name}{o.job ? ` · ${o.job}` : ''}</li>} />
            </Grid>
            <Grid item xs={12} sm={6}><TextField select fullWidth size="small" label="How serious" value={f.severity} onChange={set('severity')}>{SEVERITIES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}</TextField></Grid>
            <Grid item xs={12} sm={6}><TextField fullWidth required size="small" type="date" label="To be corrected by" value={f.dueDate} onChange={set('dueDate')} InputLabelProps={{ shrink: true }} inputProps={{ min: today }} /></Grid>
          </>
        )}
        {cleared && audit.finding && !['closed', 'rejected'].includes(audit.finding.status) ? <Grid item xs={12}><Alert severity="info">This also closes finding {audit.finding.number}.</Alert></Grid> : null}
        {audit.log?.length ? <Grid item xs={12}><ChangeLog log={audit.log.map((l) => ({ ...l, note: `${STATES[l.state][0]}${l.remark ? `: ${l.remark}` : ''}` }))} /></Grid> : null}
      </Grid>
    </FormWindow>
  );
}

function ClearManyWindow({ keys, onSaved, onClose }) {
  const [remark, setRemark] = useState('');
  const save = async () => { onSaved((await api.post(`${URL}/clear`, { keys, remark })).data.data); };
  return (
    <FormWindow title={`Clear ${keys.length} at once?`} button="Clear" color="success" onSave={save} onClose={onClose}>
      <TextField fullWidth size="small" multiline minRows={2} label="Remark" value={remark} onChange={(e) => setRemark(e.target.value)} inputProps={{ maxLength: 1000 }} sx={{ mt: 1 }} />
    </FormWindow>
  );
}

const OrderButton = ({ row, onOrder }) => (
  <>
    <Link component="button" type="button" fontWeight={700} onClick={() => onOrder(row.orderNumber)}>{row.orderCode}</Link>
    <Typography variant="caption" display="block" color="text.secondary">{row.customerName}</Typography>
  </>
);

/** Changes, or charges with a discount or waiver: tick several, or open one */
function ToCheck({ path, empty, columns, fields, start, may, today, onOrder, onChanged, note }) {
  const [filters, setFilters] = useState(start);
  const list = useWorkList(path, filters, URL);
  const [ticked, setTicked] = useState([]);
  const [open, setOpen] = useState(null); // an item, or 'many'
  const [message, setMessage] = useState(null);
  const rows = list.data?.rows;
  useEffect(() => { setTicked([]); }, [rows]);
  const canTick = (r) => ['open', 'changed'].includes(r.audit.state);
  const free = (rows || []).filter(canTick).map((r) => r.key);
  const saved = (text, severity = 'success') => { setOpen(null); setMessage({ severity, text }); list.load(); onChanged(); };
  const all = [
    ...(may.save ? [{
      key: 'tick', padding: 'checkbox', head: <Checkbox size="small" disabled={!free.length} checked={Boolean(free.length) && ticked.length === free.length} indeterminate={ticked.length > 0 && ticked.length < free.length} onChange={(e) => setTicked(e.target.checked ? free : [])} inputProps={{ 'aria-label': 'Tick all' }} />,
      render: (r) => <Checkbox size="small" disabled={!canTick(r)} checked={ticked.includes(r.key)} onChange={(e) => setTicked((t) => (e.target.checked ? [...t, r.key] : t.filter((k) => k !== r.key)))} inputProps={{ 'aria-label': `Tick ${r.title}` }} />
    }] : []),
    { key: 'order', label: 'Order', minWidth: 130, render: (r) => <OrderButton row={r} onOrder={onOrder} /> },
    ...columns,
    { key: 'audit', label: 'Audit', minWidth: 170, render: (r) => <AuditState audit={r.audit} /> },
    ...(may.save ? [{ key: 'do', label: '', align: 'right', render: (r) => <Button size="small" onClick={() => setOpen(r)}>Review</Button> }] : [])
  ];
  return (
    <>
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <Filters fields={fields} value={filters} onChange={setFilters} />
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1, minHeight: 32 }}>
        <Typography variant="body2" color="text.secondary">{list.data ? note(list.data) : ' '}</Typography>
        {ticked.length ? <Button size="small" variant="contained" color="success" onClick={() => setOpen('many')}>Clear {ticked.length} ticked</Button> : null}
      </Stack>
      <WorkTable list={list} columns={all} rowKey={(r) => r.key} empty={empty} />
      {open === 'many' ? (
        <ClearManyWindow keys={ticked} onClose={() => setOpen(null)}
          onSaved={({ cleared, failed }) => saved(`${cleared} cleared${failed.length ? `, ${failed.length} not: ${[...new Set(failed.map((x) => x.why))].join('. ')}` : ''}`, failed.length ? 'warning' : 'success')} />
      ) : open ? <ReviewWindow item={open} today={today} onSaved={saved} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

const SEARCH = { key: 'search', label: 'Order, voucher or customer', size: 4 };
const STATE = { key: 'state', label: 'Audit', noAll: true, choices: STATE_CHOICES };

const Changes = (props) => (
  <ToCheck {...props} path="/changes" start={{ search: '', risk: '', state: '', from: '', to: '' }} empty="No change matches. Changes made to charges and orders in Tovus are listed here."
    note={(d) => `${d.total.toLocaleString('en-PK')} change${d.total === 1 ? '' : 's'}, ${d.risky.toLocaleString('en-PK')} important`}
    fields={[SEARCH, { key: 'risk', label: 'Which', choices: [{ value: 'risky', label: 'Important only' }] }, STATE, { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }]}
    columns={[
      { key: 'title', label: 'What was changed', minWidth: 280, render: (r) => <>{r.risky ? <Chip size="small" color="warning" label="Important" sx={{ mr: 1 }} /> : null}{r.voucherCode ? `Voucher ${r.voucherCode}. ` : ''}{r.title}{r.reason ? <Typography variant="caption" display="block" color="text.secondary">Reason: {r.reason}</Typography> : null}</> },
      { key: 'by', label: 'By', minWidth: 130, render: (r) => <>{r.byName}<Typography variant="caption" display="block" color="text.secondary">{fmtDateTime(r.at)}</Typography></> }
    ]} />
);

const Waivers = (props) => (
  <ToCheck {...props} path="/waivers" start={{ search: '', min: '', state: '' }} empty="No charge matches."
    note={(d) => `${d.total.toLocaleString('en-PK')} charge${d.total === 1 ? '' : 's'}, Rs ${fmtMoney(d.given)} given`}
    fields={[SEARCH, { key: 'min', label: 'From Rs', type: 'number' }, STATE]}
    columns={[
      { key: 'voucher', label: 'Charge', minWidth: 150, render: (r) => <>{r.type || 'No type'}<Typography variant="caption" display="block" color="text.secondary">Voucher {r.voucherCode}, due {fmtDay(r.dueDate)}</Typography></> },
      ...[['amount', 'Amount'], ['discount', 'Discount'], ['surcharge', 'Surcharge'], ['surchargeDiscount', 'Waived']].map(([key, label]) => ({ key, label, align: 'right', oneLine: true, render: (r) => fmtMoney(r.figures[key]) }))
    ]} />
);

/** One order as the Taj ERP's Audit Master showed it: its charges, and here also its changes */
function ByOrder({ order: wanted, may, today, onOrder, onChanged }) {
  const [typed, setTyped] = useState(wanted || '');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null);
  const [message, setMessage] = useState(null);
  const load = useCallback(async () => {
    if (!wanted) return;
    setLoading(true);
    try {
      setData((await api.get(`${URL}/orders/${encodeURIComponent(wanted)}`)).data.data);
    } catch (err) {
      setData(null);
      setMessage({ severity: 'error', text: messageOf(err, 'Could not open this order') });
    } finally {
      setLoading(false);
    }
  }, [wanted]);
  useEffect(() => { setTyped(wanted || ''); setMessage(null); load(); }, [wanted, load]);
  const saved = (text) => { setOpen(null); setMessage({ severity: 'success', text }); load(); onChanged(); };
  const auditCell = (r) => (
    <TableCell sx={{ minWidth: 150 }}><AuditState audit={r.audit} />{may.save ? <Button size="small" sx={{ display: 'block', minWidth: 0, p: 0, mt: 0.5 }} onClick={() => setOpen(r)}>Review</Button> : null}</TableCell>
  );
  const o = data?.order;
  return (
    <>
      <Stack component="form" direction="row" spacing={1} sx={{ mb: 2 }} onSubmit={(e) => { e.preventDefault(); if (typed.trim()) onOrder(typed.trim()); }}>
        <TextField size="small" label="Order number" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <Button type="submit" variant="contained">Open</Button>
      </Stack>
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {loading ? <LinearProgress sx={{ mb: 1 }} /> : null}
      {o ? (
        <>
          <Typography sx={{ mb: 1 }}><b>Order {o.orderCode}</b> · {[o.customerName, o.block, o.plotSize, o.plotNumber && `plot ${o.plotNumber}`, o.status].filter(Boolean).join(' · ')} · sale price Rs {fmtMoney(o.salePrice)}</Typography>
          <TableContainer component={Paper} variant="outlined" sx={{ mb: 3, maxHeight: '60vh' }}>
            <Table size="small" stickyHeader sx={{ '& td, & th': { px: 1.25 }, '& td': { verticalAlign: 'top' }, '& th': { fontWeight: 700, whiteSpace: 'nowrap' } }}>
              <TableHead><TableRow><TableCell>Charge</TableCell>{['Amount', 'Discount', 'Surcharge', 'Waived', 'Paid', 'Left'].map((h) => <TableCell key={h} align="right">{h}</TableCell>)}<TableCell>Payments</TableCell><TableCell>Audit</TableCell></TableRow></TableHead>
              <TableBody>
                {data.charges.map((r) => (
                  <TableRow key={r.key} hover>
                    <TableCell sx={{ minWidth: 140 }}>{r.type || 'No type'}<Typography variant="caption" display="block" color="text.secondary">Voucher {r.voucherCode}, due {fmtDay(r.dueDate)}</Typography>{r.narration ? <Typography variant="caption" display="block" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{r.narration}</Typography> : null}</TableCell>
                    {[r.figures.amount, r.figures.discount, r.figures.surcharge, r.figures.surchargeDiscount, r.paid, r.left].map((v, k) => <TableCell key={['a', 'd', 's', 'w', 'p', 'l'][k]} align="right">{fmtMoney(v)}</TableCell>)}
                    <TableCell sx={{ minWidth: 140 }}>{r.payments.length ? r.payments.map((p, k) => (
                      // eslint-disable-next-line react/no-array-index-key
                      <Typography key={k} variant="caption" display="block">{p.instrument || 'No number'}: Rs {fmtMoney(p.amount)}{p.paidOn ? `, ${fmtDay(p.paidOn)}` : ''}</Typography>)) : '—'}</TableCell>
                    {auditCell(r)}
                  </TableRow>
                ))}
                {data.charges.length ? null : <TableRow><TableCell colSpan={9} align="center" sx={{ py: 4, color: 'text.secondary' }}>This order has no charges in Tovus.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>Changes made in Tovus</Typography>
          {data.changes.length ? (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small" sx={{ '& td': { verticalAlign: 'top' } }}>
                <TableBody>
                  {data.changes.map((r) => (
                    <TableRow key={r.key} hover>
                      <TableCell>{r.voucherCode ? `Voucher ${r.voucherCode}. ` : ''}{r.title}<Typography variant="caption" display="block" color="text.secondary">{r.byName}, {fmtDateTime(r.at)}{r.reason ? `. Reason: ${r.reason}` : ''}</Typography></TableCell>
                      {auditCell(r)}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          ) : <Typography variant="body2" color="text.secondary">None.</Typography>}
        </>
      ) : null}
      {open ? <ReviewWindow item={open} today={today} onSaved={saved} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function Decisions({ onOrder, start }) {
  const [filters, setFilters] = useState({ search: '', state: '', finding: start });
  const list = useWorkList('/decisions', filters, URL);
  return (
    <>
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <Filters value={filters} onChange={setFilters} fields={[
        { ...SEARCH, label: 'Order, voucher, customer, auditor, remark' }, { key: 'state', label: 'Decision', choices: [{ value: 'cleared', label: 'Cleared' }, { value: 'not_cleared', label: 'Not cleared' }] },
        { key: 'finding', label: 'Finding', choices: [{ value: 'open', label: 'Open' }, { value: 'overdue', label: 'Late' }] }]} />
      <WorkTable list={list} rowKey={(r) => r.key} empty="No decision matches. The Taj ERP's old remarks are on each order, and in Society Management → Taj Records." columns={[
        { key: 'order', label: 'Order', minWidth: 130, render: (r) => <OrderButton row={r} onOrder={onOrder} /> },
        { key: 'title', label: 'What', minWidth: 260, render: (r) => `${r.voucherCode ? `Voucher ${r.voucherCode}. ` : ''}${r.title}` },
        { key: 'state', label: 'Decision', minWidth: 200, render: (r) => <AuditState audit={r} /> }
      ]} />
    </>
  );
}

function CreditNotes({ on, may, onOrder }) {
  const [filters, setFilters] = useState({ search: '', type: '', status: 'Open', from: '', to: '', sort: 'newest' });
  const list = useWorkList('/credit-notes', filters, URL);
  const [open, setOpen] = useState(null); // { note, asking }
  const [message, setMessage] = useState(null);
  const say = (severity, text) => setMessage({ severity, text });
  const view = (id) => api.get(`${URL}/credit-notes/${id}`).then((res) => setOpen({ note: res.data.data })).catch((err) => say('error', messageOf(err, 'Could not open this credit note')));
  const note = open?.note;
  const isOpen = note?.status === 'Open';
  const toOrder = (line) => <Link component="button" type="button" onClick={() => onOrder(line.orderNumber)}>{line.orderCode}</Link>;
  const save = async (reason) => {
    await api.post(`${URL}/credit-notes/${note.id}/${isOpen ? 'close' : 'open'}`, { reason, rev: note.rev });
    say('success', `${note.number} is ${isOpen ? 'closed' : 'open again'}`);
    setOpen(null);
    list.load();
  };
  return (
    <>
      {on ? null : <Alert severity="info" sx={{ mb: 2 }}>View only: credit notes are kept in the Taj ERP until the switch-over.</Alert>}
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <Filters value={filters} onChange={setFilters} fields={[
        { key: 'search', label: 'Number, order, person, remarks', size: 4 }, { key: 'status', label: 'Status', choices: ['Open', 'Closed'] }, { key: 'type', label: 'Type', choices: ['Sales Commission', 'Buyback', 'General'] },
        { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }]} />
      <WorkTable list={list} rowKey={(r) => r.id} empty="No credit note matches." columns={[
        { key: 'number', label: 'Credit note', oneLine: true, render: (r) => <Link component="button" type="button" fontWeight={700} onClick={() => view(r.id)}>{r.number}</Link> },
        { key: 'date', label: 'Date', oneLine: true, render: (r) => fmtDay(r.date) }, { key: 'type', label: 'Type' }, { key: 'issuedTo', label: 'Issued to', minWidth: 150 },
        { key: 'lines', label: 'Orders', render: (r) => r.lines.length }, { key: 'amount', label: 'Value (Rs)', align: 'right', oneLine: true, render: (r) => fmtMoney(r.amount) },
        { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} /> }]} />
      {note && !open.asking ? (
        <DetailWindow note={note} on={false} may={{}} base={URL} renderOrder={toOrder} onError={(text) => say('error', text)} onClose={() => setOpen(null)}>
          {on && (isOpen ? may.save : may.reopen) ? <Button color={isOpen ? 'success' : 'warning'} onClick={() => setOpen({ note, asking: true })}>{isOpen ? 'Close (audited)' : 'Open again'}</Button> : null}
        </DetailWindow>
      ) : null}
      {open?.asking ? (
        <ReasonWindow title={isOpen ? `Close ${note.number}?` : `Open ${note.number} again?`} button={isOpen ? 'Close' : 'Open again'} noReason={isOpen}
          text={isOpen ? 'Closed means audited: the note can no longer be changed or deleted.' : 'It can be changed again.'} onSave={save} onClose={() => setOpen({ note })} />
      ) : null}
    </>
  );
}

/** Audit → Society Audit: the Taj ERP's Audit Master, with findings, and the closing of credit notes */
export default function SocietyAudit() {
  const [params, setParams] = useSearchParams();
  const order = params.get('order') || '';
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : order ? 'order' : 'changes';
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get(`${URL}/summary`).then((res) => setSummary(res.data.data)).catch((err) => setError(messageOf(err, 'Could not open Society Audit'))), []);
  useEffect(() => { load(); }, [load]);
  const go = useCallback((next) => setParams(next), [setParams]);
  const shared = useMemo(() => ({ may: summary?.may || {}, today: summary?.today, onOrder: (n) => go({ tab: 'order', order: String(n) }), onChanged: load }), [summary, go, load]);
  const facts = summary ? [['Cleared', summary.cleared], ['Not cleared', summary.notCleared], ['Open findings', summary.findings, 'open'], ['Late findings', summary.overdue, 'overdue']] : [];
  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}><AuditIcon color="primary" /><Typography variant="h5" fontWeight={700}>Society Audit</Typography></Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Checks on the charges, changes and credit notes of Taj Residencia sales orders. Transfers, buybacks, cancellations and mergers are approved in Pre Audit.</Typography>
      {error ? <Alert severity="error">{error}</Alert> : null}
      {summary ? (
        <>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            {facts.map(([label, n, finding]) => (
              <Chip key={label} label={`${label}: ${n.toLocaleString('en-PK')}`} color={finding === 'overdue' && n ? 'error' : 'default'} variant="outlined" onClick={finding ? () => go({ tab: 'decisions', finding }) : undefined} />
            ))}
          </Stack>
          <Tabs value={tab} onChange={(_, v) => go(v === 'order' && order ? { tab: v, order } : { tab: v })} variant="scrollable" sx={{ mb: 2 }}>{TABS.map(([k, l]) => <Tab key={k} value={k} label={l} />)}</Tabs>
          {tab === 'changes' ? <Changes {...shared} /> : null}
          {tab === 'waivers' ? <Waivers {...shared} /> : null}
          {tab === 'order' ? <ByOrder {...shared} order={order} /> : null}
          {tab === 'decisions' ? <Decisions key={params.get('finding') || ''} onOrder={shared.onOrder} start={params.get('finding') || ''} /> : null}
          {tab === 'notes' ? <CreditNotes {...shared} on={summary.on} /> : null}
        </>
      ) : null}
    </Box>
  );
}
