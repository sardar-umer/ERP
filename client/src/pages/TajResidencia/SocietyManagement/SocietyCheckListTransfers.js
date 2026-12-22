import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, LinearProgress,
  Link, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Typography
} from '@mui/material';
import { Refresh as RefreshIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { fmtDateTime } from './societyFormat';

const BASE = '/taj-residencia/society-management/check-list';
const EMPTY_FILTERS = { order: '', customer: '', type: '' };
const STATES = {
  not_started: { label: 'Not started', color: 'default' },
  in_progress: { label: 'In progress', color: 'warning' },
  complete: { label: 'Complete', color: 'success' },
  no_items: { label: 'No items', color: 'default' }
};

const Person = ({ person }) => (
  <>
    <Typography variant="body2" fontWeight={600}>{person.name || '—'}</Typography>
    <Typography variant="caption" color="text.secondary">{person.cnic}</Typography>
  </>
);

/** Tick the items of one transfer. Every change is saved at once, one after the other. */
function CheckListDialog({ transfer, canEdit, onClose, onSaved }) {
  const queue = useRef(Promise.resolve());
  const failed = useRef(false);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState('');
  const { checkList } = transfer;

  const save = (item, change) => {
    failed.current = false;
    setPending((n) => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        const res = await api.put(`${BASE}/${transfer.tajId}/items/${item.itemId}`, change);
        onSaved(transfer.tajId, res.data.data);
        setError('');
      } catch (err) {
        failed.current = true;
        setError(`"${item.name}" was not saved. ${err.response?.data?.message || 'Try again.'}`);
      } finally {
        setPending((n) => n - 1);
      }
    });
  };
  // A note being typed is saved by leaving its field, so closing waits for that (and stays open when it failed)
  const close = async () => {
    await queue.current;
    if (!failed.current) onClose();
    failed.current = false;
  };

  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm">
      <DialogTitle>
        Order {transfer.orderCode} · Transfer {transfer.tajId}
        <Typography variant="body2" color="text.secondary">
          {transfer.typeName} · {transfer.seller.name || '—'} to {transfer.purchaser.name || '—'}
        </Typography>
      </DialogTitle>
      <Box sx={{ height: 4 }}>{pending ? <LinearProgress /> : null}</Box>
      <DialogContent dividers>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {checkList.items.map((i) => (
          <Stack key={i.itemId} direction="row" spacing={1} alignItems="flex-start" sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
            <Checkbox checked={i.done} disabled={!canEdit} onChange={(e) => save(i, { done: e.target.checked })} inputProps={{ 'aria-label': i.name }} />
            <Box sx={{ flex: 1, minWidth: 0, pt: 1 }}>
              <Typography sx={{ overflowWrap: 'anywhere' }}>
                {i.name}{' '}
                {i.isRequired ? null : <Typography component="span" variant="caption" color="text.secondary">(not mandatory)</Typography>}
              </Typography>
              {i.markedAt ? (
                <Typography variant="caption" color="text.secondary" display="block">
                  {i.done ? 'Ticked' : 'Unticked'} by {i.markedByName || 'unknown'}, {fmtDateTime(i.markedAt)}
                </Typography>
              ) : null}
              {canEdit ? (
                <TextField
                  variant="standard" size="small" fullWidth placeholder="Note" defaultValue={i.note}
                  inputProps={{ maxLength: 300, 'aria-label': `Note for ${i.name}` }}
                  onBlur={(e) => { if (e.target.value.trim() !== i.note) save(i, { note: e.target.value }); }}
                />
              ) : i.note ? <Typography variant="body2">Note: {i.note}</Typography> : null}
            </Box>
          </Stack>
        ))}
        {!checkList.items.length ? <Typography color="text.secondary">No check list items for this transfer type.</Typography> : null}
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between', px: 3 }}>
        <Typography variant="body2" color="text.secondary">{checkList.done} of {checkList.total} ticked</Typography>
        <Button onClick={close}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Check List → Transfers: the check list of its type ticked for each transfer in progress. Kept in Tovus. */
export default function SocietyCheckListTransfers() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [query, setQuery] = useState({ filters: EMPTY_FILTERS, state: '', page: 0, limit: 25 });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const latest = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery((q) => (JSON.stringify(q.filters) === JSON.stringify(filters) ? q : { ...q, filters, page: 0 }));
    }, 350);
    return () => clearTimeout(t);
  }, [filters]);

  const load = useCallback(async (refresh = false) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get(BASE, {
        params: { ...query.filters, state: query.state, page: query.page + 1, limit: query.limit, ...(refresh ? { refresh: 1 } : {}) }
      });
      if (mine !== latest.current) return;
      setData(res.data?.data || null);
      setError('');
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the check list');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [query]);
  useEffect(() => { load(); }, [load]);

  // The Taj ERP needs up to 20 seconds for a new list of transfers: the old one stays until then
  const refreshing = Boolean(data?.sync?.refreshing);
  useEffect(() => {
    if (!refreshing) return undefined;
    const t = setInterval(() => load(), 4000);
    return () => clearInterval(t);
  }, [refreshing, load]);

  const onSaved = (tajId, checkList) => setOpen((t) => (t?.tajId === tajId ? { ...t, checkList } : t));
  const setFilter = (key) => (e) => { const { value } = e.target; setFilters((f) => ({ ...f, [key]: value })); };

  const transfers = data?.transfers || [];
  const sync = data?.sync;
  const views = [{ key: '', label: 'All', n: data?.matching || 0 }]
    .concat(Object.keys(STATES).filter((s) => s !== 'no_items' || data?.stateCounts?.no_items || query.state === s)
      .map((s) => ({ key: s, label: STATES[s].label, n: data?.stateCounts?.[s] || 0 })));

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
          {views.map((v) => (
            <Chip key={v.key} label={`${v.label} (${v.n})`} color={query.state === v.key ? 'primary' : 'default'} variant={query.state === v.key ? 'filled' : 'outlined'}
              aria-pressed={query.state === v.key} onClick={() => setQuery((q) => ({ ...q, state: v.key, page: 0 }))} />
          ))}
        </Stack>
        <Stack direction="row" spacing={1}>
          <Button size="small" onClick={() => load(true)} disabled={refreshing} startIcon={refreshing ? <CircularProgress size={14} /> : <RefreshIcon />}>
            {refreshing ? 'Reading…' : 'Refresh'}
          </Button>
        </Stack>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {sync?.lastError ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The Taj ERP did not give a new list of transfers{sync.lastSuccessAt ? `, so this is the one of ${fmtDateTime(sync.lastSuccessAt)}` : ''}. {sync.lastError}
        </Alert>
      ) : null}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5}>
          <Grid item xs={12} sm={4} md={3}><TextField fullWidth size="small" label="Order code" value={filters.order} onChange={setFilter('order')} /></Grid>
          <Grid item xs={12} sm={4} md={5}><TextField fullWidth size="small" label="Seller or purchaser (name, code, CNIC)" value={filters.customer} onChange={setFilter('customer')} /></Grid>
          <Grid item xs={12} sm={4} md={4}>
            <TextField select fullWidth size="small" label="Type" value={filters.type} onChange={setFilter('type')} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
              <MenuItem value="">All types</MenuItem>
              {(data?.types || []).map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
          </Grid>
        </Grid>
      </Paper>

      <Paper variant="outlined">
        <Box sx={{ height: 4 }}>{loading && !refreshing ? <LinearProgress /> : null}</Box>
        <TableContainer sx={{ maxHeight: '70vh' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell>Transfer</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Seller</TableCell>
                <TableCell>Purchaser</TableCell>
                <TableCell>Waiting at</TableCell>
                <TableCell>Check list</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {transfers.map((t) => {
                const { state, done, total } = t.checkList;
                return (
                  <TableRow key={t.tajId} hover>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${t.orderCode}`} fontWeight={700} underline="hover">Order {t.orderCode}</Link>
                      <Typography variant="caption" color="text.secondary" display="block">Transfer {t.tajId}</Typography>
                    </TableCell>
                    <TableCell>{t.typeName || '—'}</TableCell>
                    <TableCell><Person person={t.seller} /></TableCell>
                    <TableCell><Person person={t.purchaser} /></TableCell>
                    <TableCell>{t.waitingAt}</TableCell>
                    <TableCell sx={{ minWidth: 150 }}>
                      <Chip size="small" variant="outlined" color={STATES[state].color} label={STATES[state].label} />
                      {total ? <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>{done} of {total} ticked</Typography> : null}
                    </TableCell>
                    <TableCell align="right">
                      <Button size="small" variant="outlined" disabled={!total} title={total ? undefined : 'This transfer type has no check list items yet'} onClick={() => setOpen(t)} aria-label={`Open check list of transfer ${t.tajId}`}>Open</Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {data && !transfers.length ? (
                <TableRow>
                  <TableCell colSpan={7} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    {refreshing && !sync?.lastSuccessAt ? 'Reading the transfers from the Taj ERP. This takes up to 20 seconds.' : 'No transfers here.'}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={data?.total || 0}
          page={data?.total ? Math.min(query.page, Math.ceil(data.total / query.limit) - 1) : 0}
          rowsPerPage={query.limit}
          rowsPerPageOptions={[25, 50, 100]}
          onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))}
          onRowsPerPageChange={(e) => setQuery((q) => ({ ...q, page: 0, limit: Number(e.target.value) }))}
        />
      </Paper>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        {data?.inTovus ? 'The last approval of a transfer waits until its mandatory items are ticked.' : `Transfers come from the Taj ERP${sync?.lastSuccessAt ? `, read ${fmtDateTime(sync.lastSuccessAt)}` : ''}. The check list is kept in Tovus only and does not change the Taj ERP.`}
      </Typography>

      {open ? <CheckListDialog transfer={open} canEdit={Boolean(data?.canEdit)} onSaved={onSaved} onClose={() => { setOpen(null); load(); }} /> : null}
    </Box>
  );
}
