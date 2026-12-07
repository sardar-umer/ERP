import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Chip, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { FileDownload as ExportIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { CATEGORIES, CAT_LABEL, PageHead, Pill, Plate, Tiles, fd, nf, usePaged } from './workshopUi';

const GROUPS = ['all', 'Oil change', 'Filters', 'Tyres', 'Battery', 'Other service'];

/** Every service item of every vehicle with its due status: oil, filters, tyres, battery… */
export default function WorkshopServiceDue() {
  const navigate = useNavigate();
  const [category, setCategory] = useState('all');
  const [group, setGroup] = useState('all');
  const [state, setState] = useState('attention');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [canSquad, setCanSquad] = useState(false);

  useEffect(() => { workshopApi.meta().then((r) => setCanSquad(r.data.canSeeSquad)).catch(() => {}); }, []);
  useEffect(() => {
    setRows(null);
    workshopApi.serviceDue({ category, group, state }).then((r) => setRows(r.data)).catch((e) => setError(errMsg(e)));
  }, [category, group, state]);

  const [pageRows, pageRowsPager] = usePaged(rows);
  const count = (s) => (rows || []).filter((r) => r.status.state === s).length;
  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet((rows || []).map((r) => ({
      'Vehicle no.': r.plate, Vehicle: r.name, Category: CAT_LABEL[r.category], Department: r.department, Item: r.item, Every: `${r.interval} ${r.basis}`,
      'Current reading': r.basis === 'days' ? '' : `${r.reading} ${r.unit}`, 'Next due': r.basis === 'days' ? (r.status.due || '') : r.status.dueText, Status: r.status.text
    })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Service due'); XLSX.writeFile(wb, 'service-due.xlsx');
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead title="Service due report" sub="Oil, filters, tyres, battery and other service by KM, engine hours or days" actions={<Button startIcon={<ExportIcon />} onClick={exportXlsx} disabled={!rows?.length}>Excel</Button>} />
      {rows && <Tiles items={[['Overdue', count('over'), 'in this view', count('over') ? 'over' : 'ok'], ['Due soon', count('due'), 'within 10% of interval', count('due') ? 'due' : 'ok'], ['Not recorded', count('none'), 'no last-done date'], ['OK', count('ok'), '', 'ok']]} />}
      <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} justifyContent="space-between" sx={{ mb: 2 }}>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {GROUPS.map((g) => <Chip key={g} label={g === 'all' ? 'All items' : g} color={group === g ? 'primary' : 'default'} variant={group === g ? 'filled' : 'outlined'} onClick={() => setGroup(g)} />)}
        </Stack>
        <Stack direction="row" gap={1}>
          <TextField select size="small" value={category} onChange={(e) => setCategory(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="all">All categories</MenuItem>
            {CATEGORIES.filter((c) => c.key !== 'squad' || canSquad).map((c) => <MenuItem key={c.key} value={c.key}>{c.label}</MenuItem>)}
          </TextField>
          <TextField select size="small" value={state} onChange={(e) => setState(e.target.value)} sx={{ minWidth: 170 }}>
            {[['attention', 'Overdue + due soon'], ['over', 'Overdue'], ['due', 'Due soon'], ['none', 'Not recorded'], ['ok', 'OK'], ['all', 'Everything']].map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
          </TextField>
        </Stack>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!rows ? <LinearProgress /> : (
        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Vehicle</TableCell><TableCell>Department</TableCell><TableCell>Item</TableCell><TableCell>Every</TableCell><TableCell>Last done</TableCell><TableCell>Next due</TableCell><TableCell>Status</TableCell></TableRow></TableHead>
            <TableBody>
              {pageRows.map((r) => (
                <TableRow key={`${r.vehicleId}-${r.itemId}`} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/vehicles/${r.vehicleId}?tab=service`)}>
                  <TableCell><Plate>{r.plate}</Plate> <Typography component="span" variant="body2" fontWeight={700}>{r.name}</Typography></TableCell>
                  <TableCell>{r.department || '—'}</TableCell><TableCell>{r.item}</TableCell>
                  <TableCell>{nf(r.interval)} {r.basis === 'days' ? 'days' : r.unit}</TableCell>
                  <TableCell>{r.basis === 'days' ? fd(r.lastDate) : r.lastReading !== null && r.lastReading !== undefined ? `${nf(r.lastReading)} ${r.unit}` : '—'}</TableCell>
                  <TableCell>{r.basis === 'days' ? (r.status.due ? fd(r.status.due) : '—') : r.status.dueText}</TableCell>
                  <TableCell><Pill state={r.status.state}>{r.status.text}</Pill></TableCell>
                </TableRow>
              ))}
              {!rows.length && <TableRow><TableCell colSpan={7}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>Nothing in this view.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
          {pageRowsPager}
        </Box>
      )}
      {state === 'attention' && rows && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Items never recorded are not counted as due. Use “Not recorded” to see them and mark the last service on each vehicle.</Typography>}
    </Box>
  );
}
