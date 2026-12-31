import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, Grid, IconButton, LinearProgress, Link, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TableSortLabel, TextField, Tooltip, Typography
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon, FileDownload as ExportIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { FormWindow } from './SocietyCharges';
import { ChangeLog, OrderField, ReasonWindow, makeField, useWorkSetup } from './SocietyWorkParts';
import { fmtDateTime, fmtDay } from './societyFormat';
import { WORK_URL, today } from './societyWork';
import { pakistanDay } from '../../../utils/dateUtils';

const BASE = '/taj-residencia/society-management/liens';
const TEAL = '#36c6d3'; // the Taj ERP's own color, so staff recognise the page
const COLUMNS = [
  { key: 'orderNumber', label: 'Order' },
  { key: 'customerName', label: 'Customer' },
  { key: 'sector', label: 'Sector' },
  { key: 'orderType', label: 'Type' },
  { key: 'plotSize', label: 'Size' },
  { key: 'bank', label: 'Lien Bank' },
  { key: 'createDate', label: 'Lien Create Date' },
  { key: 'dischargeDate', label: 'Lien Discharge Date' },
  { key: 'referenceNumber', label: 'Reference Num' }
];
const NO_SAVING = 'Until the switch-over, liens are changed in the Taj ERP';

const searchText = (l) => [
  l.orderCode, l.customerName, l.customerCode, l.cnic, l.sector, l.orderType, l.plotSize, l.plotNumber, l.bank,
  fmtDay(l.createDate), fmtDay(l.dischargeDate), l.referenceNumber
].join(' ').toLowerCase();

function LienWindow({ lien, onSaved, onClose }) {
  const [f, setF] = useState({
    orderNumber: lien?.orderCode || '', bank: lien?.bank || '', referenceNumber: lien?.referenceNumber || '', createDate: lien?.createDate?.slice(0, 10) || (lien ? '' : today()), dischargeDate: lien?.dischargeDate?.slice(0, 10) || ''
  });
  const field = makeField(f, setF);
  const save = async () => {
    if (lien) await api.put(`${WORK_URL}/liens/${lien.tajId}`, f);
    else await api.post(`${WORK_URL}/liens`, f);
    onSaved(`The lien on order ${f.orderNumber.trim()} was ${lien ? 'changed' : 'marked'}`);
  };
  return (
    <FormWindow title={lien ? `Change the lien on order ${lien.orderCode}` : 'Mark a lien'} button={lien ? 'Save changes' : 'Mark lien'} onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        <Grid item xs={12}><OrderField value={f.orderNumber} disabled={Boolean(lien)} onChange={(orderNumber) => setF((v) => ({ ...v, orderNumber }))} /></Grid>
        {field('bank', 'Lien bank', { sm: 12, required: true })}
        {field('referenceNumber', 'Reference number', { sm: 12, required: true })}
        {field('createDate', 'Lien date', { type: 'date', required: true })}
        {field('dischargeDate', 'Discharge date', { type: 'date', helperText: 'Empty while the lien stands' })}
        {lien?.log?.length ? <Grid item xs={12}><ChangeLog log={lien.log} /></Grid> : null}
      </Grid>
    </FormWindow>
  );
}

/** Society Management → Lien Marking: plots mortgaged to a bank. Read from the Taj ERP until the switch-over */
export default function SocietyLiens() {
  const [{ may }] = useWorkSetup('/liens/setup');
  const [open, setOpen] = useState(null); // { what: 'add' | 'edit' | 'delete', lien }
  const [message, setMessage] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ key: 'orderNumber', dir: 'asc' });

  const load = useCallback(async (refresh) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get(BASE, { params: refresh ? { refresh: 1 } : {} });
      setData(res.data?.data || null);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the liens');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(false); }, [load]);

  const all = useMemo(() => data?.liens || [], [data]);
  const liens = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const sign = sort.dir === 'asc' ? 1 : -1;
    return all
      .filter((l) => { const t = searchText(l); return words.every((w) => t.includes(w)); })
      .sort((a, b) => {
        const x = a[sort.key] ?? ''; const y = b[sort.key] ?? '';
        return sign * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }));
      });
  }, [all, search, sort]);

  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));

  // The file holds what the list shows, in the same order
  const exportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      const res = await api.get(`${BASE}/export`, { params: { ids: liens.map((l) => l.tajId).join(',') }, responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Society-Liens-${pakistanDay()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the liens');
    } finally {
      setExporting(false);
    }
  };

  const saved = (text) => { setOpen(null); setMessage(text); load(false); };
  const on = Boolean(data?.on);

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} justifyContent="space-between" spacing={1.5} sx={{ mb: 2 }}>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" onClick={exportExcel} disabled={exporting || !liens.length}
            startIcon={exporting ? <CircularProgress size={14} /> : <ExportIcon />}>
            Export to Excel
          </Button>
          <Button onClick={() => load(true)} disabled={loading} startIcon={<RefreshIcon />}>Refresh</Button>
          {on && may.save ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setMessage(''); setOpen({ what: 'add' }); }}>Mark a lien</Button> : null}
        </Stack>
        <TextField size="small" label="Search" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ width: { sm: 280 } }} />
      </Stack>

      {message ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert> : null}
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {data?.tajError ? (
        <Alert severity="warning" sx={{ mb: 2 }}>Showing the copy of {fmtDateTime(data.readAt)}. {data.tajError}</Alert>
      ) : null}

      <Paper variant="outlined">
        <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: alpha(TEAL, 0.3), '& th': { fontWeight: 700 }, '& th:first-of-type': { borderLeft: `5px solid ${TEAL}` } }}>
                {COLUMNS.map((c) => (
                  <TableCell key={c.key} sortDirection={sort.key === c.key ? sort.dir : false}>
                    <TableSortLabel active={sort.key === c.key} direction={sort.key === c.key ? sort.dir : 'asc'} onClick={() => sortBy(c.key)}>
                      {c.label}
                    </TableSortLabel>
                  </TableCell>
                ))}
                <TableCell>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {liens.map((l) => (
                <TableRow key={l.tajId} hover sx={{ '& td': { verticalAlign: 'top' } }}>
                  <TableCell>
                    <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${l.orderCode}`} fontWeight={700} underline="hover">
                      {l.orderCode}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{l.customerName || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{l.cnic}</Typography>
                  </TableCell>
                  <TableCell>{l.sector || '—'}</TableCell>
                  <TableCell>{l.orderType || '—'}</TableCell>
                  <TableCell>
                    <Typography variant="body2">{l.plotSize || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{l.plotNumber}</Typography>
                  </TableCell>
                  <TableCell sx={{ minWidth: 240 }}>{l.bank || '—'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(l.createDate)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(l.dischargeDate)}</TableCell>
                  <TableCell>{l.referenceNumber || '—'}</TableCell>
                  <TableCell>
                    <Tooltip title={on ? '' : NO_SAVING}>
                      <Stack direction="row" component="span" sx={{ display: 'inline-flex' }}>
                        <IconButton size="small" disabled={!on || !may.save} onClick={() => { setMessage(''); setOpen({ what: 'edit', lien: l }); }} aria-label={`Edit lien of order ${l.orderCode}`}><EditIcon fontSize="small" /></IconButton>
                        <IconButton size="small" disabled={!on || !may.change} onClick={() => { setMessage(''); setOpen({ what: 'delete', lien: l }); }} aria-label={`Delete lien of order ${l.orderCode}`}><DeleteIcon fontSize="small" /></IconButton>
                      </Stack>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
              {data && !liens.length ? (
                <TableRow>
                  <TableCell colSpan={COLUMNS.length + 1} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    {all.length ? 'No lien matches this search.' : 'No liens.'}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
      {data ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          Showing {liens.length} of {all.length} {all.length === 1 ? 'entry' : 'entries'}
          {on ? '' : ` · read from the Taj ERP ${fmtDateTime(data.readAt)} · view only, liens are still changed in the Taj ERP`}
        </Typography>
      ) : null}
      {open?.what === 'add' || open?.what === 'edit' ? <LienWindow lien={open.lien} onSaved={saved} onClose={() => setOpen(null)} /> : null}
      {open?.what === 'delete' ? (
        <ReasonWindow title={`Delete the lien on order ${open.lien.orderCode}?`} button="Delete" color="error" text={`${open.lien.bank}. For a lien that was marked by mistake; when the bank releases it, write the discharge date instead.`}
          onClose={() => setOpen(null)} onSave={async (reason) => { await api.post(`${WORK_URL}/liens/${open.lien.tajId}/delete`, { reason }); saved(`The lien on order ${open.lien.orderCode} was deleted`); }} />
      ) : null}
    </Box>
  );
}
