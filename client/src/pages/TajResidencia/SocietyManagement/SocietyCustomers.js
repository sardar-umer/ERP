import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Grid, IconButton, LinearProgress, MenuItem, Paper, Stack, Table,
  TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TableSortLabel, TextField, Tooltip, Typography
} from '@mui/material';
import {
  ArrowBack as BackIcon, Edit as EditIcon, FileDownload as ExportIcon, PersonAdd as AddIcon, Sync as SyncIcon, Visibility as ViewIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import SocietyCustomerForm, { CustomerPeople, useCustomerSetup } from './SocietyCustomerForm';
import { fmtDateTime } from './societyFormat';
import { FileButton } from './SocietyWorkParts';
import { WORK_URL, messageOf, uploadForm } from './societyWork';
import { pakistanDay } from '../../../utils/dateUtils';

const BASE = '/taj-residencia/society-management/customers';
const EMPTY_FILTERS = { code: '', name: '', cnic: '', mobile: '', userName: '', login: '' };
const FILTER_FIELDS = [
  { key: 'code', label: 'Code', lg: 1.5 },
  { key: 'name', label: 'Name', lg: 3 },
  { key: 'cnic', label: 'CNIC', lg: 2 },
  { key: 'mobile', label: 'Mobile', lg: 2 },
  { key: 'userName', label: 'User Name', lg: 2 }
];
const COLUMNS = [
  { key: 'code', label: 'Code' },
  { key: 'name', label: 'Name' },
  { key: 'cnic', label: 'CNIC' },
  { key: 'mobile', label: 'Contact' },
  { key: 'email', label: 'Email' }
];

const fmt = (n) => (Number(n) || 0).toLocaleString('en-PK');
const clean = (filters) => Object.fromEntries(Object.entries(filters).filter(([, v]) => String(v).trim()));

const LoginChip = ({ set }) => (
  <Chip size="small" variant="outlined" color={set ? 'success' : 'default'} label={set ? 'Login set' : 'Not found'} />
);

/** The customer's picture, and the button to add or replace it */
function Picture({ customer, canSave, onSaved }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const id = customer.photo?.id;
  const path = `${WORK_URL}/customers/${customer.tajId}/photo`;
  useEffect(() => {
    if (!id) return undefined;
    let made = '';
    let here = true;
    api.get(path, { responseType: 'blob' }).then(({ data }) => { if (here) { made = window.URL.createObjectURL(data); setUrl(made); } }).catch(() => { if (here) setError('Could not load the picture'); });
    return () => { here = false; if (made) window.URL.revokeObjectURL(made); };
  }, [id, path]);
  const save = async (file) => {
    setSaving(true);
    setError('');
    try {
      await api.post(path, uploadForm({}, file));
      onSaved();
    } catch (err) {
      setError(messageOf(err, 'Could not save the picture'));
      setSaving(false);
    }
  };
  if (!id && !canSave) return null;
  return (
    <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
      {url ? <Box component="img" src={url} alt={customer.name} sx={{ width: 96, height: 112, objectFit: 'cover', borderRadius: 1, border: 1, borderColor: 'divider' }} /> : null}
      <Box>
        {canSave ? <FileButton label={id ? 'Replace picture' : 'Add picture'} accept=".jpg,.jpeg,.png" onPick={save} disabled={saving} /> : null}
        {error ? <Typography variant="body2" color="error">{error}</Typography> : null}
      </Box>
    </Stack>
  );
}

function CustomerDetail({ tajId, setup, onBack }) {
  const [customer, setCustomer] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [saves, setSaves] = useState(0);

  useEffect(() => {
    let active = true;
    setCustomer(null);
    setError('');
    api.get(`${BASE}/${encodeURIComponent(tajId)}`)
      .then((res) => { if (active) setCustomer(res.data?.data || null); })
      .catch((err) => { if (active) setError(err.response?.data?.message || 'Could not load the customer'); });
    return () => { active = false; };
  }, [tajId, saves]);

  const fields = customer ? [
    ['Code', customer.code],
    ['Name', customer.name],
    ['Relation name', customer.relationName],
    ['CNIC', customer.cnic],
    ['Mobile', customer.mobile],
    ['Landline', customer.landline],
    ['Email', customer.email],
    ['Tax filer', customer.isFiler ? 'Yes' : 'No'],
    ['User name', customer.userName],
    ['App login', <LoginChip set={customer.hasLogin} />],
    ['Referral name', customer.referralName],
    ['Referral CNIC', customer.referralCnic]
  ] : [];

  return (
    <Box>
      <Button startIcon={<BackIcon />} onClick={onBack} sx={{ mb: 2 }}>Back to customers</Button>
      {error ? <Alert severity="error">{error}</Alert> : null}
      {!customer && !error ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : null}
      {customer ? (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
            <Typography variant="h6" fontWeight={700}>{customer.name || 'No name'}</Typography>
            {setup.on && setup.canSave ? <Button size="small" variant="contained" startIcon={<EditIcon />} onClick={() => setEditing(true)}>Change</Button> : null}
          </Stack>
          {customer.removedFromTajAt ? (
            <Alert severity="warning" sx={{ mb: 2 }}>
              This customer is no longer in the Taj ERP (since {fmtDateTime(customer.removedFromTajAt)}).
            </Alert>
          ) : null}
          <Picture customer={customer} canSave={setup.on && setup.canSave} onSaved={() => setSaves((n) => n + 1)} />
          <Grid container spacing={2}>
            {fields.map(([label, value]) => (
              <Grid item xs={12} sm={6} md={4} key={label}>
                <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
                <Typography component="div" sx={{ overflowWrap: 'anywhere' }}>{value || '—'}</Typography>
              </Grid>
            ))}
            <Grid item xs={12}>
              <Typography variant="caption" color="text.secondary" display="block">Notes</Typography>
              <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{customer.notes || '—'}</Typography>
            </Grid>
          </Grid>
        </Paper>
      ) : null}
      {customer ? <CustomerPeople customer={customer} /> : null}
      {customer?.changeLog?.length ? (
        <Paper variant="outlined" sx={{ p: 2.5, mt: 2 }}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>Changes</Typography>
          {[...customer.changeLog].reverse().map((l) => (
            <Typography key={`${l.at}${l.note}`} variant="body2" sx={{ overflowWrap: 'anywhere' }}>{fmtDateTime(l.at)} · {l.byName} · {l.note}</Typography>
          ))}
        </Paper>
      ) : null}
      {editing ? <SocietyCustomerForm customer={customer} setup={setup} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setSaves((n) => n + 1); }} /> : null}
    </Box>
  );
}

/** Society Management → Customer: copied from the Taj ERP; kept in Tovus from the switch-over on */
export default function SocietyCustomers() {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewId = searchParams.get('view');
  const setup = useCustomerSetup();
  const [adding, setAdding] = useState(false);

  const [filters, setFilters] = useState(EMPTY_FILTERS);
  // What the list shows: filters apply shortly after typing stops, always from page 1
  const [query, setQuery] = useState({ filters: {}, page: 0, limit: 100, sortBy: 'code', sortDir: 'desc' });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const latest = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      const next = clean(filters);
      setQuery((q) => (JSON.stringify(q.filters) === JSON.stringify(next) ? q : { ...q, filters: next, page: 0 }));
    }, 350);
    return () => clearTimeout(t);
  }, [filters]);

  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const { filters: f, page, ...rest } = query;
      const res = await api.get(BASE, { params: { ...f, ...rest, page: page + 1 } });
      if (mine !== latest.current) return; // a newer search is on its way
      setData(res.data?.data || null);
      setSyncing(Boolean(res.data?.data?.sync?.running));
      setError('');
    } catch (err) {
      if (mine === latest.current) setError(err.response?.data?.message || 'Could not load the customers');
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  // While a sync runs, follow it and reload the list when it ends
  useEffect(() => {
    if (!syncing) return undefined;
    const t = setInterval(async () => {
      try {
        const s = (await api.get(`${BASE}/sync`)).data?.data;
        if (!s || s.running) return;
        setSyncing(false);
        if (!s.lastError && s.lastRun) {
          setNotice(`Sync finished: ${fmt(s.lastRun.added)} new, ${fmt(s.lastRun.updated)} changed, ${fmt(s.lastRun.removed)} removed.`);
        }
        load();
      } catch {
        // keep following; the next check may get through
      }
    }, 3000);
    return () => clearInterval(t);
  }, [syncing, load]);

  const startSync = async () => {
    setNotice('');
    setError('');
    try {
      await api.post(`${BASE}/sync`);
      setSyncing(true);
    } catch (err) {
      if (err.response?.status === 409) setSyncing(true);
      else setError(err.response?.data?.message || 'Could not start the sync');
    }
  };

  const exportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      const res = await api.get(`${BASE}/export`, {
        params: { ...query.filters, sortBy: query.sortBy, sortDir: query.sortDir },
        responseType: 'blob'
      });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Society-Customers-${pakistanDay()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the customers');
    } finally {
      setExporting(false);
    }
  };

  const sortBy = (key) => setQuery((q) => ({
    ...q, page: 0, sortBy: key, sortDir: q.sortBy === key && q.sortDir === 'asc' ? 'desc' : 'asc'
  }));
  const setFilter = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  if (viewId) return <CustomerDetail tajId={viewId} setup={setup} onBack={() => setSearchParams({})} />;

  const customers = data?.customers || [];
  const sync = data?.sync;
  const filtered = Object.keys(query.filters).length > 0;

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {data ? `${fmt(data.total)} ${filtered ? 'matching ' : ''}${data.total === 1 ? 'customer' : 'customers'}` : 'Customers'}
          {sync?.lastSuccessAt && !setup.on ? ` · last synced ${fmtDateTime(sync.lastSuccessAt)}` : ''}
        </Typography>
        <Stack direction="row" spacing={1}>
          <Button size="small" variant="outlined" onClick={exportExcel} disabled={exporting || !data?.total}
            startIcon={exporting ? <CircularProgress size={14} /> : <ExportIcon />}>
            Export
          </Button>
          {setup.on ? null : (
            <Button size="small" variant="contained" onClick={startSync} disabled={syncing}
              startIcon={syncing ? <CircularProgress size={14} /> : <SyncIcon />}>
              {syncing ? 'Syncing…' : 'Sync now'}
            </Button>
          )}
          {setup.on && setup.canSave ? <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>New customer</Button> : null}
        </Stack>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {notice ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert> : null}
      {sync?.lastError && !syncing && !setup.on ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The last sync failed, so this list may be out of date. {sync.lastError}
        </Alert>
      ) : null}

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5}>
          {FILTER_FIELDS.map((f) => (
            <Grid item xs={12} sm={4} lg={f.lg} key={f.key}>
              <TextField fullWidth size="small" label={f.label} value={filters[f.key]} onChange={setFilter(f.key)} />
            </Grid>
          ))}
          <Grid item xs={12} sm={4} lg={1.5}>
            <TextField fullWidth select size="small" label="Login" value={filters.login} onChange={setFilter('login')}
              InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
              <MenuItem value="">All</MenuItem>
              <MenuItem value="yes">Login set</MenuItem>
              <MenuItem value="no">Not found</MenuItem>
            </TextField>
          </Grid>
        </Grid>
      </Paper>

      <Paper variant="outlined">
        <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
        <TableContainer sx={{ maxHeight: '65vh' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                {COLUMNS.map((c) => (
                  <TableCell key={c.key} sortDirection={query.sortBy === c.key ? query.sortDir : false}>
                    <TableSortLabel active={query.sortBy === c.key} direction={query.sortBy === c.key ? query.sortDir : 'asc'} onClick={() => sortBy(c.key)}>
                      {c.label}
                    </TableSortLabel>
                  </TableCell>
                ))}
                <TableCell>Login</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {customers.map((c) => (
                <TableRow key={c.tajId} hover>
                  <TableCell>{c.code}</TableCell>
                  <TableCell>{c.name || '—'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{c.cnic || '—'}</TableCell>
                  <TableCell>{c.mobile || c.landline || '—'}</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{c.email || '—'}</TableCell>
                  <TableCell><LoginChip set={c.hasLogin} /></TableCell>
                  <TableCell align="right">
                    <Tooltip title="View customer">
                      <IconButton size="small" color="primary" aria-label={`View customer ${c.code}`} onClick={() => setSearchParams({ view: String(c.tajId) })}>
                        <ViewIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
              {data && !customers.length ? (
                <TableRow>
                  <TableCell colSpan={COLUMNS.length + 2} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    {filtered ? 'No customer matches this search.' : syncing
                      ? 'Reading the customers from the Taj ERP…'
                      : 'No customers yet. Press "Sync now" to read them from the Taj ERP.'}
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
          rowsPerPageOptions={[25, 50, 100, 200]}
          onPageChange={(_, page) => setQuery((q) => ({ ...q, page }))}
          onRowsPerPageChange={(e) => setQuery((q) => ({ ...q, page: 0, limit: Number(e.target.value) }))}
          showFirstButton
          showLastButton
        />
      </Paper>
      {adding ? <SocietyCustomerForm setup={setup} onClose={() => setAdding(false)} onSaved={(c) => { setAdding(false); setSearchParams({ view: String(c.tajId) }); }} /> : null}
    </Box>
  );
}
