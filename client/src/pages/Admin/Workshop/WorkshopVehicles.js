import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, FormControlLabel, LinearProgress, MenuItem, Snackbar, Stack, Switch, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, FileDownload as ExportIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import VehicleFormDialog from './VehicleFormDialog';
import { CATEGORIES, CAT_LABEL, PageHead, Pill, Plate, STATUSES, StatusPill, nf, usePaged } from './workshopUi';

export function attentionPill(v) {
  if (v.overdueCount) return <Pill state="over">{v.overdueCount} overdue</Pill>;
  if (v.dueCount) return <Pill state="due">{v.dueCount} due soon</Pill>;
  return <Pill state="ok">OK</Pill>;
}

export default function WorkshopVehicles() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const category = params.get('category') || 'all';
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [onlyAttention, setOnlyAttention] = useState(false);
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => { workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, []);
  const load = useCallback(() => {
    setError('');
    workshopApi.vehicles({ category, status, search: search.trim() || undefined, attention: onlyAttention ? 'attention' : undefined })
      .then((r) => setRows(r.data)).catch((e) => setError(errMsg(e, 'Could not load vehicles')));
  }, [category, status, search, onlyAttention]);
  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);

  const [pageRows, pageRowsPager] = usePaged(rows);
  const cats = useMemo(() => CATEGORIES.filter((c) => c.key !== 'squad' || meta?.canSeeSquad), [meta]);

  const exportXlsx = () => {
    const data = (rows || []).map((v) => ({
      Code: v.code, 'Vehicle no.': v.plate, Name: v.name, Category: CAT_LABEL[v.category], 'Model year': v.year || '', Department: v.department,
      Status: v.status, Fuel: v.fuel, Reading: v.reading, Unit: v.unit, Driver: v.driver?.name || '', Overdue: v.overdueCount, 'Due soon': v.dueCount, Remarks: v.remarks
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Vehicles');
    XLSX.writeFile(wb, `workshop-vehicles-${category}.xlsx`);
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Vehicles"
        sub="Lite vehicles, motorbikes / loaders and heavy machinery · click a vehicle for service, documents, history and photos"
        actions={[
          <Button key="x" startIcon={<ExportIcon />} onClick={exportXlsx} disabled={!rows?.length}>Excel</Button>,
          meta?.canCreate && <Button key="a" variant="contained" startIcon={<AddIcon />} onClick={() => setForm(true)}>Add vehicle</Button>
        ].filter(Boolean)}
      />

      <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} justifyContent="space-between" sx={{ mb: 2 }}>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {[{ key: 'all', label: 'All' }, ...cats].map((c) => (
            <Chip key={c.key} label={c.label} color={category === c.key ? 'primary' : 'default'} variant={category === c.key ? 'filled' : 'outlined'}
              onClick={() => setParams(c.key === 'all' ? {} : { category: c.key })} />
          ))}
        </Stack>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
          <FormControlLabel control={<Switch size="small" checked={onlyAttention} onChange={(e) => setOnlyAttention(e.target.checked)} />} label="Needs attention" />
          <TextField select size="small" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
            <MenuItem value="all">All statuses</MenuItem>
            {STATUSES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
          </TextField>
          <TextField size="small" placeholder="Search number, name, department…" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 240 }} />
        </Stack>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {!rows ? <LinearProgress /> : (
        <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Code</TableCell><TableCell>Vehicle no.</TableCell><TableCell>Name</TableCell><TableCell>Category</TableCell>
                <TableCell>Department</TableCell><TableCell>Status</TableCell><TableCell align="right">Reading</TableCell><TableCell>Driver</TableCell><TableCell>Service & documents</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pageRows.map((v) => (
                <TableRow key={v._id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/vehicles/${v._id}`)}>
                  <TableCell>{v.code}</TableCell>
                  <TableCell><Plate>{v.plate}</Plate></TableCell>
                  <TableCell><Typography variant="body2" fontWeight={700}>{v.name}</Typography>{v.year ? <Typography variant="caption" color="text.secondary">{v.year}</Typography> : null}</TableCell>
                  <TableCell>{CAT_LABEL[v.category]}</TableCell>
                  <TableCell>{v.department || '—'}</TableCell>
                  <TableCell><StatusPill status={v.status} /></TableCell>
                  <TableCell align="right">{v.reading ? `${nf(v.reading)} ${v.unit}` : '—'}</TableCell>
                  <TableCell>{v.driver?.name || '—'}</TableCell>
                  <TableCell>{attentionPill(v)}</TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={9}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No vehicles match.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
          {pageRowsPager}
        </TableContainer>
      )}
      {rows && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{rows.length} vehicle(s)</Typography>}

      <VehicleFormDialog open={form} meta={meta} defaultCategory={category} onClose={() => setForm(false)}
        onSaved={(v, m) => { setForm(false); setMsg(m || 'Saved'); navigate(`/admin/workshop/vehicles/${v._id}`); }} />
      <Snackbar open={Boolean(msg)} autoHideDuration={3000} onClose={() => setMsg('')} message={msg} />
    </Box>
  );
}
