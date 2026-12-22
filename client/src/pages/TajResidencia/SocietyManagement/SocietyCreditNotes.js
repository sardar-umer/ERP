import React, { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, InputAdornment, Link, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as DeleteIcon, FileDownload as ExportIcon, Print as PrintIcon, Visibility as ViewIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow } from './SocietyCharges';
import { ChangeLog, FileButton, Filters, ReasonWindow, WorkTable, useWorkList } from './SocietyWorkParts';
import { printCreditNote } from './societyCreditNotePrint';
import { fmtDay, fmtMoney } from './societyFormat';
import { WORK_URL, downloadExcel, messageOf, openFile, percentText, today, uploadForm } from './societyWork';

const TYPES = ['Sales Commission', 'Buyback', 'General'];
const COMMISSIONS = ['Full Commission', 'Partial Commission'];
const PATH = '/credit-notes';
const round = (v, places = 2) => Number((Number(v) || 0).toFixed(places));
const EMPTY = { search: '', from: '', to: '', type: '', status: '', commissionType: '', split: '', sector: '', agent: '', sort: 'newest' };

const netOf = (l) => Math.max(0, l.salePrice + (Number(l.deduction) || 0));
const valueOf = (l, buyback) => (buyback ? Math.max(0, round(l.paid + (Number(l.deduction) || 0))) : Number(l.amount) || 0);
const OrderLink = ({ line }) => <Link component={RouterLink} target="_blank" to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${line.orderNumber}`}>{line.orderCode}</Link>;

/** New credit note, or an open one being changed */
function NoteWindow({ note, may, onSaved, onClose }) {
  const [f, setF] = useState(() => ({
    type: note?.type || 'Sales Commission', commissionType: note?.commissionType || 'Full Commission', date: note ? note.date.slice(0, 10) : today(), issuedTo: note?.issuedTo || '', remarks: note?.remarks || '',
    dealerCommission: note?.dealerCommission || '', split: Boolean(note?.teams), teams: note?.teams?.map((t) => ({ name: t.name, issuedTo: t.issuedTo, share: t.share })) || [{ name: 'Team A', issuedTo: '', share: 50 }, { name: 'Team B', issuedTo: '', share: 50 }]
  }));
  const [lines, setLines] = useState(note?.lines || []);
  const [code, setCode] = useState('');
  const [adding, setAdding] = useState(false);
  const [accept, setAccept] = useState(false);
  const [dealerPercent, setDealerPercent] = useState('');
  const [message, setMessage] = useState('');
  const buyback = f.type === 'Buyback';
  const set = (key) => (e) => setF((v) => ({ ...v, [key]: e.target.value }));
  const setLine = (k, change) => setLines((all) => all.map((l, i) => {
    if (i !== k) return l;
    const next = { ...l, ...change };
    // Either the % or the amount is typed, the other follows
    if ('amount' in change) return { ...next, percent: netOf(next) ? round((Number(change.amount) * 100) / netOf(next), 4) : 0 };
    return { ...next, amount: round((netOf(next) * (Number(next.percent) || 0)) / 100) };
  }));
  const payable = lines.reduce((s, l) => s + valueOf(l, buyback), 0);
  const total = payable + (buyback ? Number(f.dealerCommission) || 0 : 0);

  const addOrder = async () => {
    const typed = code.trim();
    if (!typed) return;
    setMessage('');
    if (lines.some((l) => l.orderCode === typed)) { setMessage(`Order ${typed} is already on this note`); return; }
    setAdding(true);
    try {
      const { data } = await api.get(`${WORK_URL}${PATH}/order/${encodeURIComponent(typed)}`, { params: { type: f.type, ...(note ? { id: note.id } : {}) } });
      setLines((all) => [...all, data.data]);
      setCode('');
    } catch (err) {
      setMessage(messageOf(err, 'Could not read this order'));
    } finally {
      setAdding(false);
    }
  };
  const readExcel = async (file) => {
    setMessage('');
    setAdding(true);
    try {
      const { data } = await api.post(`${WORK_URL}${PATH}/read-excel`, uploadForm({ type: f.type, id: note?.id || '' }, file));
      setLines((all) => [...all, ...data.data.filter((n) => !all.some((l) => l.orderNumber === n.orderNumber)).map((l) => ({ ...l, amount: round((netOf(l) * l.percent) / 100) }))]);
    } catch (err) {
      setMessage(messageOf(err, 'Could not read this file'));
    } finally {
      setAdding(false);
    }
  };
  const warnings = lines.flatMap((l) => [
    ...(l.sameNotes?.length ? [`Order ${l.orderCode} is already on ${l.sameNotes.join(', ')}`] : []),
    ...(!buyback && l.issuedPercent !== undefined && Number(l.percent) > l.maxPercent - l.issuedPercent + 0.0001 ? [`Order ${l.orderCode}: more than what is left of its ${percentText(l.maxPercent)} limit (${percentText(l.issuedPercent)} already given)`] : [])
  ]);
  const save = async () => {
    const body = {
      ...f, accept, dealerCommission: buyback ? Number(f.dealerCommission) || 0 : 0,
      lines: lines.map(({ orderNumber, deduction, maxPercent, percent, amount }) => ({ orderNumber, deduction: Number(deduction) || 0, maxPercent, percent: Number(percent) || 0, amount: Number(amount) || 0 }))
    };
    const { data } = note ? await api.put(`${WORK_URL}${PATH}/${note.id}`, { ...body, rev: note.rev }) : await api.post(`${WORK_URL}${PATH}`, body);
    onSaved(data.data.id, `Credit note ${data.data.number} was ${note ? 'changed' : 'made'}`);
  };
  const number = { type: 'number', inputProps: { step: 'any' } };
  return (
    <FormWindow title={note ? `Change ${note.number}` : 'New credit note'} button={note ? 'Save changes' : 'Make credit note'} maxWidth="lg" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        <Grid item xs={12} sm={4} md={3}>
          <TextField select fullWidth required size="small" label="Type" value={f.type} onChange={set('type')} disabled={Boolean(lines.length)} helperText={lines.length ? 'Take the orders off to change it' : ' '}>
            {TYPES.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
          </TextField>
        </Grid>
        {buyback ? null : (
          <Grid item xs={12} sm={4} md={3}>
            <TextField select fullWidth required size="small" label="Commission" value={f.commissionType} onChange={set('commissionType')}>{COMMISSIONS.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}</TextField>
          </Grid>
        )}
        <Grid item xs={12} sm={4} md={2}><TextField fullWidth required size="small" type="date" label="Date" value={f.date} onChange={set('date')} InputLabelProps={{ shrink: true }} /></Grid>
        <Grid item xs={12} sm={12} md={4}><TextField fullWidth required size="small" label="Issued to" value={f.issuedTo} onChange={set('issuedTo')} inputProps={{ maxLength: 200 }} /></Grid>
        <Grid item xs={12}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <TextField size="small" label="Order number" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOrder(); } }} />
            <Button variant="outlined" onClick={addOrder} disabled={adding || !code.trim()} startIcon={adding ? <CircularProgress size={14} /> : <AddIcon />}>Add order</Button>
            <FileButton label="Orders from Excel" accept=".xlsx" onPick={readExcel} disabled={adding} />
            <Button size="small" onClick={() => downloadExcel(`${PATH}/sample`, {}, 'Credit-Note-Orders-Sample').catch((err) => setMessage(messageOf(err)))}>Sample file</Button>
          </Stack>
          {message ? <Alert severity="error" sx={{ mt: 1 }}>{message}</Alert> : null}
        </Grid>
        <Grid item xs={12}>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small" sx={{ minWidth: 900, '& td, & th': { px: 1 } }}>
              <TableHead>
                <TableRow>
                  <TableCell>Order</TableCell><TableCell>Booking person</TableCell><TableCell align="right">Sale price</TableCell><TableCell align="right">Down payment</TableCell><TableCell align="right">Paid</TableCell>
                  <TableCell>Deduction (−) / premium</TableCell>{buyback ? null : <TableCell>Commission %</TableCell>}<TableCell align={buyback ? 'right' : 'left'}>{buyback ? 'Payable' : 'Commission (Rs)'}</TableCell><TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {lines.map((l, k) => (
                  <TableRow key={l.orderNumber}>
                    <TableCell><OrderLink line={l} /><Typography variant="caption" display="block" color="text.secondary">{l.sector}</Typography></TableCell>
                    <TableCell>{l.customerName || '—'}<Typography variant="caption" display="block" color="text.secondary">{l.agentName}</Typography></TableCell>
                    <TableCell align="right">{fmtMoney(l.salePrice)}</TableCell><TableCell align="right">{fmtMoney(l.downPayment)}</TableCell><TableCell align="right">{fmtMoney(l.paid)}</TableCell>
                    <TableCell><TextField size="small" {...number} value={l.deduction} onChange={(e) => setLine(k, { deduction: e.target.value })} sx={{ width: 115 }} inputProps={{ step: 'any', 'aria-label': `Deduction of order ${l.orderCode}` }} /></TableCell>
                    {buyback ? null : (
                      <TableCell>
                        <TextField size="small" {...number} value={l.percent} onChange={(e) => setLine(k, { percent: e.target.value })} sx={{ width: 90 }} inputProps={{ step: 'any', min: 0, 'aria-label': `Commission % of order ${l.orderCode}` }} />
                        <Typography variant="caption" display="block" color="text.secondary">Limit {percentText(l.maxPercent)}{l.issuedPercent ? `, given ${percentText(l.issuedPercent)}` : ''}</Typography>
                      </TableCell>
                    )}
                    <TableCell align={buyback ? 'right' : 'left'}>
                      {buyback ? fmtMoney(valueOf(l, true)) : <TextField size="small" {...number} value={l.amount} onChange={(e) => setLine(k, { amount: e.target.value })} sx={{ width: 125 }} inputProps={{ step: 'any', min: 0, 'aria-label': `Commission of order ${l.orderCode}` }} />}
                    </TableCell>
                    <TableCell><IconButton size="small" aria-label={`Take off order ${l.orderCode}`} onClick={() => setLines((all) => all.filter((_, i) => i !== k))}><DeleteIcon fontSize="small" /></IconButton></TableCell>
                  </TableRow>
                ))}
                {lines.length ? null : <TableRow><TableCell colSpan={9} align="center" sx={{ py: 3, color: 'text.secondary' }}>Add the orders of this note.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </TableContainer>
        </Grid>
        {buyback ? (
          <>
            <Grid item xs={12} sm={3}>
              <TextField fullWidth size="small" type="number" label="Dealer commission %" value={dealerPercent} inputProps={{ min: 0, max: 100, step: 'any' }}
                onChange={(e) => { setDealerPercent(e.target.value); setF((v) => ({ ...v, dealerCommission: round((payable * Number(e.target.value)) / 100) })); }} InputProps={{ endAdornment: <InputAdornment position="end">%</InputAdornment> }} />
            </Grid>
            <Grid item xs={12} sm={3}><TextField fullWidth size="small" type="number" label="Dealer commission (Rs)" value={f.dealerCommission} inputProps={{ min: 0, step: 'any' }} onChange={(e) => { setDealerPercent(''); set('dealerCommission')(e); }} /></Grid>
          </>
        ) : (
          <Grid item xs={12}>
            <FormControlLabel control={<Checkbox checked={f.split} onChange={(e) => setF((v) => ({ ...v, split: e.target.checked }))} />} label="Share the commission between two teams" />
            {f.split ? f.teams.map((t, k) => {
              const change = (key, value) => setF((v) => ({ ...v, teams: v.teams.map((x, i) => (i === k ? { ...x, [key]: value } : key === 'share' ? { ...x, share: round(100 - Number(value), 4) } : x)) }));
              return (
                <Stack key={k ? 'b' : 'a'} direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }} alignItems={{ sm: 'center' }}>
                  <TextField size="small" label={`Team ${'AB'[k]} name`} value={t.name} onChange={(e) => change('name', e.target.value)} />
                  <TextField size="small" label="Issued to" value={t.issuedTo} onChange={(e) => change('issuedTo', e.target.value)} />
                  <TextField size="small" type="number" label="Share %" value={t.share} onChange={(e) => change('share', e.target.value)} inputProps={{ min: 0, max: 100, step: 'any' }} sx={{ width: { sm: 120 } }} />
                  <Typography variant="body2">Rs {fmtMoney((total * Number(t.share)) / 100)}</Typography>
                </Stack>
              );
            }) : null}
          </Grid>
        )}
        <Grid item xs={12}><TextField fullWidth size="small" multiline minRows={2} label="Remarks" value={f.remarks} onChange={set('remarks')} inputProps={{ maxLength: 1000 }} /></Grid>
        <Grid item xs={12}><Typography variant="h6">Value of the note: Rs {fmtMoney(total)}</Typography></Grid>
        {warnings.length ? (
          <Grid item xs={12}>
            <Alert severity="warning">
              {warnings.map((w) => <div key={w}>{w}</div>)}
              {may.change ? <FormControlLabel control={<Checkbox size="small" checked={accept} onChange={(e) => setAccept(e.target.checked)} />} label="Save anyway" /> : 'Saving this needs the "approve" right.'}
            </Alert>
          </Grid>
        ) : null}
      </Grid>
    </FormWindow>
  );
}

const StatusChip = ({ status }) => <Chip size="small" variant="outlined" color={status === 'Closed' ? 'default' : 'success'} label={status} />;

function DetailWindow({ note: n, on, may, onEdit, onAsk, onFile, onError, onClose }) {
  const buyback = n.type === 'Buyback';
  const open = n.status === 'Open';
  const facts = [['Date', fmtDay(n.date)], ['Type', [n.type, n.commissionType].filter(Boolean).join(', ')], ['Issued to', n.issuedTo], ['Remarks', n.remarks], ['Made by', n.createdByName || (n.inTaj ? 'Taj ERP' : '')]];
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle><Stack direction="row" spacing={1} alignItems="center"><span>{n.number}</span><StatusChip status={n.status} /></Stack></DialogTitle>
      <DialogContent>
        <Grid container spacing={1} sx={{ mb: 2 }}>
          {facts.map(([label, value]) => <Grid item xs={12} sm={6} md={4} key={label}><Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{label}: <b>{value || '—'}</b></Typography></Grid>)}
        </Grid>
        <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Order</TableCell><TableCell>Booking person</TableCell><TableCell>Sector</TableCell><TableCell align="right">Sale price</TableCell><TableCell align="right">Down payment</TableCell><TableCell align="right">Paid</TableCell>
                <TableCell align="right">Deduction / premium</TableCell>{buyback ? null : <TableCell align="right">%</TableCell>}<TableCell align="right">{buyback ? 'Payable' : 'Commission'}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {n.lines.map((l) => (
                <TableRow key={l.orderCode}>
                  <TableCell>{l.orderNumber ? <OrderLink line={l} /> : l.orderCode}</TableCell><TableCell>{l.customerName || '—'}</TableCell><TableCell>{l.sector || '—'}</TableCell>
                  {['salePrice', 'downPayment', 'paid', 'deduction'].map((k) => <TableCell key={k} align="right">{fmtMoney(l[k])}</TableCell>)}
                  {buyback ? null : <TableCell align="right">{percentText(l.percent)}</TableCell>}<TableCell align="right">{fmtMoney(l.amount)}</TableCell>
                </TableRow>
              ))}
              {n.dealerCommission ? <TableRow><TableCell colSpan={7}>Dealer commission</TableCell><TableCell align="right">{fmtMoney(n.dealerCommission)}</TableCell></TableRow> : null}
              <TableRow sx={{ '& td': { fontWeight: 700 } }}><TableCell colSpan={buyback ? 7 : 8}>Value</TableCell><TableCell align="right">{fmtMoney(n.amount)}</TableCell></TableRow>
            </TableBody>
          </Table>
        </TableContainer>
        {n.teams?.map((t) => <Typography key={t.name} variant="body2">{t.name}{t.issuedTo ? ` (${t.issuedTo})` : ''}: <b>{percentText(t.share)}, Rs {fmtMoney(t.amount)}</b></Typography>)}
        <Stack direction="row" spacing={1} sx={{ my: 2 }} flexWrap="wrap" useFlexGap>
          {n.file?.id ? <Button size="small" onClick={() => openFile(`${PATH}/${n.id}/file`, n.file.name).catch((err) => onError(messageOf(err, 'Could not open the file')))}>{n.file.name}</Button> : null}
          {on && may.save ? <FileButton label={n.file?.id ? 'Replace the file' : 'Attach a file'} onPick={onFile} /> : null}
        </Stack>
        <ChangeLog log={n.log} />
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {on && may.change ? <Button onClick={() => onAsk('status')}>{open ? 'Close (audited)' : 'Open again'}</Button> : null}
        {on && may.change && open ? <Button color="error" onClick={() => onAsk('delete')}>Delete</Button> : null}
        {on && may.save && open ? <Button onClick={onEdit}>Change</Button> : null}
        <Button startIcon={<PrintIcon />} onClick={() => printCreditNote(n)}>Print</Button>
        <Button variant="contained" onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Society Management → Credit Notes: for buybacks and sales commissions */
export default function SocietyCreditNotes() {
  const [filters, setFilters] = useState(EMPTY);
  const list = useWorkList(PATH, filters);
  const [open, setOpen] = useState(null); // { what: 'new' | 'view' | 'edit' | 'status' | 'delete', note }
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const { data } = list;
  const may = data?.may || {};
  const say = (severity, text) => setMessage({ severity, text });

  const view = async (id) => {
    try {
      setOpen({ what: 'view', note: (await api.get(`${WORK_URL}${PATH}/${id}`)).data.data });
    } catch (err) {
      say('error', messageOf(err, 'Could not open this credit note'));
    }
  };
  const done = (id, text) => { say('success', text); list.load(); if (id) view(id); else setOpen(null); };
  const exportExcel = async () => {
    setBusy(true);
    await downloadExcel(`${PATH}/export`, list.query, `Society-Credit-Notes-${today()}`).catch(() => say('error', 'Could not export the credit notes'));
    setBusy(false);
  };
  const note = open?.note;
  const act = async (path, body, id, text) => { await api.post(`${WORK_URL}${PATH}/${note.id}/${path}`, body); done(id, text); };
  const attach = (file) => act('file', uploadForm({}, file), note.id, `${file.name} was attached`).catch((err) => say('error', messageOf(err, 'Could not attach the file')));

  const fields = useMemo(() => [
    { key: 'search', label: 'Number, order, person, remarks', size: 4 }, { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }, { key: 'type', label: 'Type', choices: TYPES }, { key: 'status', label: 'Status', choices: ['Open', 'Closed'] },
    { key: 'commissionType', label: 'Commission', choices: COMMISSIONS }, { key: 'split', label: 'Two teams', choices: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] },
    { key: 'sector', label: 'Sector', choices: data?.sectors || [] }, { key: 'agent', label: 'Agent', choices: data?.agents || [], size: 3 },
    { key: 'sort', label: 'Sort', noAll: true, size: 3, choices: [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'highest', label: 'Highest value first' }, { value: 'lowest', label: 'Lowest value first' }] }
  ], [data?.sectors, data?.agents]);
  const columns = [
    { key: 'number', label: 'Credit note', oneLine: true, render: (r) => <Link component="button" type="button" fontWeight={700} onClick={() => view(r.id)}>{r.number}</Link> },
    { key: 'date', label: 'Date', oneLine: true, render: (r) => fmtDay(r.date) },
    { key: 'type', label: 'Type', render: (r) => <>{r.type}<Typography variant="caption" display="block" color="text.secondary">{r.commissionType}</Typography></> },
    { key: 'lines', label: 'Orders', minWidth: 160, render: (r) => [r.lines.slice(0, 4).map((l) => l.orderCode).join(', '), r.lines.length > 4 ? `and ${r.lines.length - 4} more` : ''].filter(Boolean).join(' ') || '—' },
    { key: 'issuedTo', label: 'Issued to', minWidth: 150 },
    { key: 'amount', label: 'Value (Rs)', align: 'right', oneLine: true, render: (r) => fmtMoney(r.amount) },
    { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} /> },
    {
      key: 'actions', label: '', align: 'right', oneLine: true,
      render: (r) => (
        <>
          <Tooltip title="View"><IconButton size="small" aria-label={`View ${r.number}`} onClick={() => view(r.id)}><ViewIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Print"><IconButton size="small" aria-label={`Print ${r.number}`} onClick={() => printCreditNote(r)}><PrintIcon fontSize="small" /></IconButton></Tooltip>
        </>
      )
    }
  ];
  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary">{data ? `${data.total.toLocaleString('en-PK')} credit note${data.total === 1 ? '' : 's'}, Rs ${fmtMoney(data.amount)}` : ' '}</Typography>
        <Stack direction="row" spacing={1}>
          <Button size="small" variant="outlined" disabled={busy || !data?.total} onClick={exportExcel} startIcon={busy ? <CircularProgress size={14} /> : <ExportIcon />}>Export</Button>
          {data?.on && may.save ? <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => { setMessage(null); setOpen({ what: 'new' }); }}>New credit note</Button> : null}
        </Stack>
      </Stack>
      {data && !data.on ? <Alert severity="info" sx={{ mb: 2 }}>View only: credit notes are made in the Taj ERP until the switch-over.</Alert> : null}
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      {list.error ? <Alert severity="error" sx={{ mb: 2 }}>{list.error}</Alert> : null}
      <Filters fields={fields} value={filters} onChange={setFilters} />
      <WorkTable list={list} columns={columns} rowKey={(r) => r.id} empty="No credit note matches this search." />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>A credit note is only the paper. Its money is received in Bank Deposits, in the bank &quot;Credit Notes&quot; or &quot;Rebate-NC&quot;.</Typography>
      {open?.what === 'new' || open?.what === 'edit' ? <NoteWindow note={note} may={may} onSaved={done} onClose={() => setOpen(note ? { what: 'view', note } : null)} /> : null}
      {open?.what === 'view' ? (
        <DetailWindow note={note} on={data?.on} may={may} onEdit={() => setOpen({ what: 'edit', note })} onAsk={(what) => setOpen({ what, note })} onFile={attach} onError={(text) => say('error', text)} onClose={() => setOpen(null)} />
      ) : null}
      {open?.what === 'status' ? (
        <ReasonWindow title={note.status === 'Open' ? `Close ${note.number}?` : `Open ${note.number} again?`} button={note.status === 'Open' ? 'Close' : 'Open again'} noReason={note.status === 'Open'}
          text={note.status === 'Open' ? 'Closed means audited: the note can no longer be changed or deleted.' : 'It can be changed again.'} onClose={() => setOpen({ what: 'view', note })}
          onSave={(reason) => act('status', { status: note.status === 'Open' ? 'Closed' : 'Open', reason, rev: note.rev }, note.id, `${note.number} is ${note.status === 'Open' ? 'closed' : 'open again'}`)} />
      ) : null}
      {open?.what === 'delete' ? (
        <ReasonWindow title={`Delete ${note.number}?`} button="Delete" color="error" text={`Rs ${fmtMoney(note.amount)}, issued to ${note.issuedTo || '—'}.`} onClose={() => setOpen({ what: 'view', note })}
          onSave={(reason) => act('delete', { reason, rev: note.rev }, null, `${note.number} was deleted`)} />
      ) : null}
    </Box>
  );
}
