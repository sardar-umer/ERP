import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box, Button, Grid, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Typography
} from '@mui/material';
import { AttachFile as FileIcon } from '@mui/icons-material';
import api from '../../../services/api';
import SocietyAgentField from './SocietyAgentField';
import { FormWindow, Reason } from './SocietyCharges';
import { fmtDateTime } from './societyFormat';
import { WORK_URL, messageOf } from './societyWork';

const PAGE_SIZES = [25, 50, 100, 200];

/** A list that is read page by page; `filters` apply shortly after typing stops */
export const useWorkList = (path, filters, base = WORK_URL, pageSize = PAGE_SIZES[0]) => {
  const [paging, setPaging] = useState({ page: 0, limit: pageSize });
  const [query, setQuery] = useState(filters);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const wanted = JSON.stringify(filters);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery((q) => {
        if (JSON.stringify(q) === wanted) return q;
        setPaging((p) => ({ ...p, page: 0 }));
        return JSON.parse(wanted);
      });
    }, 350);
    return () => clearTimeout(t);
  }, [wanted]);

  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get(`${base}${path}`, { params: { ...query, page: paging.page + 1, limit: paging.limit } });
      if (mine !== latest.current) return;
      setData(res.data.data);
      setError('');
    } catch (err) {
      if (mine === latest.current) setError(messageOf(err, 'Could not load this list'));
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [base, path, query, paging]);
  useEffect(() => { load(); }, [load]);
  return { data, loading, error, load, paging, setPaging, query };
};

/** The table with its pages. columns: [{ key, label, align, render(row) }]; footer = a last row, such as totals */
export function WorkTable({ list, columns, rowKey, empty, footer }) {
  const { data, loading, paging, setPaging } = list;
  const rows = data?.rows || [];
  const total = data?.total || 0;
  return (
    <Paper variant="outlined">
      <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
      <TableContainer sx={{ maxHeight: '65vh' }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>{columns.map((c) => <TableCell key={c.key} align={c.align} padding={c.padding} sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{c.head || c.label}</TableCell>)}</TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={rowKey(row)} hover sx={{ '& td': { verticalAlign: 'top' } }}>
                {columns.map((c) => <TableCell key={c.key} align={c.align} padding={c.padding} sx={{ whiteSpace: c.oneLine ? 'nowrap' : undefined, minWidth: c.minWidth }}>{c.render ? c.render(row) : row[c.key] || '—'}</TableCell>)}
              </TableRow>
            ))}
            {data && !rows.length ? <TableRow><TableCell colSpan={columns.length} align="center" sx={{ py: 5, color: 'text.secondary' }}>{empty}</TableCell></TableRow> : null}
            {footer}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePagination component="div" count={total} page={total ? Math.min(paging.page, Math.ceil(total / paging.limit) - 1) : 0} rowsPerPage={paging.limit} rowsPerPageOptions={PAGE_SIZES}
        onPageChange={(_, page) => setPaging((p) => ({ ...p, page }))} onRowsPerPageChange={(e) => setPaging({ page: 0, limit: Number(e.target.value) })} />
    </Paper>
  );
}

/** Filter boxes over a list. fields: [{ key, label, choices, type }]; a field without choices is typed; agent = props of the agent dropdown */
export function Filters({ fields, value, onChange, size = 2 }) {
  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Grid container spacing={1.5}>
        {fields.map((f) => (
          <Grid item xs={12} sm={6} md={f.size || size} key={f.key}>
            {f.agent ? <SocietyAgentField stay placeholder="All" label={f.label} value={value[f.key]} onChange={(v) => onChange({ ...value, [f.key]: v })} {...f.agent} /> : <TextField fullWidth size="small" label={f.label} type={f.type} value={value[f.key] ?? ''} onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}
              {...(f.choices ? { select: true, InputLabelProps: { shrink: true }, SelectProps: { displayEmpty: true } } : f.type === 'date' ? { InputLabelProps: { shrink: true } } : {})}>
              {f.choices ? (f.noAll ? [] : [<MenuItem key="" value="">All</MenuItem>]).concat(f.choices.map((c) => <MenuItem key={c.value ?? c} value={c.value ?? c}>{c.label ?? c}</MenuItem>)) : undefined}
            </TextField>}
          </Grid>
        ))}
      </Grid>
    </Paper>
  );
}

/** One question and a reason, then done */
export function ReasonWindow({ title, button, color, text, noReason, onSave, onClose }) {
  const [reason, setReason] = useState('');
  return (
    <FormWindow title={title} button={button} color={color} onSave={() => onSave(reason)} onClose={onClose}>
      {text ? <Typography sx={{ mb: 2 }}>{text}</Typography> : null}
      {noReason ? null : <Box sx={{ pt: 1 }}><Reason value={reason} onChange={setReason} /></Box>}
    </FormWindow>
  );
}

export const ChangeLog = ({ log, newestFirst = true }) => (log?.length ? (
  <Stack spacing={0.5}>
    <Typography variant="subtitle2">Changes</Typography>
    {(newestFirst ? [...log].reverse() : log).map((l, k) => (
      // eslint-disable-next-line react/no-array-index-key
      <Typography key={k} variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{fmtDateTime(l.at)} · {l.byName || 'Taj ERP'} · {l.note}{l.reason ? `. Reason: ${l.reason}` : ''}</Typography>
    ))}
  </Stack>
) : null);

export const FileButton = ({ file, onPick, label = 'Attach a file', accept = '.pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx', ...props }) => (
  <Button component="label" size="small" variant="outlined" startIcon={<FileIcon />} {...props}>
    {file?.name || label}
    <input type="file" hidden accept={accept} onChange={(e) => { const [picked] = e.target.files; e.target.value = ''; if (picked) onPick(picked); }} />
  </Button>
);

const NOTHING = { on: false, may: {} };
/** What a page needs to change things: { on, may: { save, change }, ... }. Without it the page is view only */
export const useWorkSetup = (path) => {
  const [setup, setSetup] = useState(NOTHING);
  const load = useCallback(async () => {
    try {
      setSetup((await api.get(`${WORK_URL}${path}`)).data.data);
    } catch {
      setSetup(NOTHING);
    }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return [setup, load];
};

/** An order number, with whose order it is under it */
export function OrderField({ value, onChange, disabled }) {
  const [found, setFound] = useState('');
  useEffect(() => {
    const typed = String(value).trim();
    setFound('');
    if (!typed || disabled) return undefined;
    let here = true;
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get('/taj-residencia/society-management/sales-orders/search', { params: { order: typed, customer: '', page: 1, limit: 25 } });
        const o = data.data.orders.find((x) => x.orderCode === typed);
        if (here) setFound(o ? [o.customerName, o.block, o.plotSize, o.plotNumber && `plot ${o.plotNumber}`, o.status].filter(Boolean).join(', ') : 'No order with this number');
      } catch {
        // saving tells what is wrong
      }
    }, 400);
    return () => { here = false; clearTimeout(t); };
  }, [value, disabled]);
  return <TextField fullWidth required size="small" label="Order number" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} helperText={found || ' '} />;
}

/** A field of a form kept in one object: field('name', 'Label', props) */
export const makeField = (f, setF) => (key, label, { sm = 6, choices, ...props } = {}) => (
  <Grid item xs={12} sm={sm} key={key}>
    <TextField fullWidth size="small" label={label} value={f[key] ?? ''} onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))}
      {...(props.type === 'date' ? { InputLabelProps: { shrink: true } } : {})} {...(choices ? { select: true } : {})} {...props}>
      {choices ? choices.map((c) => <MenuItem key={c.value ?? c} value={c.value ?? c}>{c.label ?? c}</MenuItem>) : undefined}
    </TextField>
  </Grid>
);
