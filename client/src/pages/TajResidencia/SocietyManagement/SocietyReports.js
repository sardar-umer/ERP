import React, { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, CardActionArea, CardContent, CircularProgress, Grid, Link, Stack, TableCell, TableRow, Typography } from '@mui/material';
import { ArrowBack as BackIcon, FileDownload as ExportIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { Filters, WorkTable, useWorkList } from './SocietyWorkParts';
import { fmtDay, fmtMoney, fmtRupees } from './societyFormat';
import { WORK_URL, downloadExcel, messageOf } from './societyWork';

/** A calendar day is stored as UTC midnight; a moment is shown as the day it was in Pakistan */
const dayText = (v) => (v && new Date(v).getTime() % 864e5 !== 0 ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }) : fmtDay(v));
const RIGHT = ['money', 'number'];
const cell = (c) => (row) => {
  const v = row[c.key];
  if (c.kind === 'date') return v ? dayText(v) : '—';
  if (c.kind === 'money') return fmtRupees(v);
  if (c.kind === 'number') return fmtMoney(v);
  if (c.kind === 'order') return v ? <Link component={RouterLink} fontWeight={700} to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${v}`}>{v}</Link> : '—';
  return v || '—';
};

function Result({ report, filters }) {
  const list = useWorkList(`/reports/${report.key}`, filters);
  const { data, error } = list;
  const cols = data?.columns || [];
  const columns = cols.map((c) => ({ key: c.key, label: c.label, align: RIGHT.includes(c.kind) ? 'right' : undefined, oneLine: Boolean(c.kind), render: cell(c) }));
  const hasTotals = cols.some((c) => c.total) && data.total > 0;
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /><Typography color="text.secondary" sx={{ mt: 1 }}>Adding up the report</Typography></Box>;
  return (
    <>
      {data.note ? <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{data.note}</Typography> : null}
      <WorkTable list={list} columns={columns} rowKey={(r) => data.rows.indexOf(r)} empty="Nothing found for these choices."
        footer={hasTotals ? (
          <TableRow sx={{ '& td': { fontWeight: 700, position: 'sticky', bottom: 0, bgcolor: 'background.paper', borderTop: 1, borderTopColor: 'divider', whiteSpace: 'nowrap' } }}>
            {cols.map((c, k) => <TableCell key={c.key} align={RIGHT.includes(c.kind) ? 'right' : undefined}>{c.total ? (c.kind === 'number' ? fmtMoney : fmtRupees)(data.totals[c.key]) : k === 0 ? `Total of ${fmtMoney(data.total)}` : ''}</TableCell>)}
          </TableRow>
        ) : null} />
    </>
  );
}

function Report({ report, onBack }) {
  const [filters, setFilters] = useState(report.defaults);
  // A report that needs an order or a plot waits for it
  const ready = (f) => !report.needs || report.needs.some((k) => String(f[k] || '').trim());
  const [shown, setShown] = useState(ready(report.defaults) ? report.defaults : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fields = useMemo(() => report.filters.map((f) => (f.key === 'agent' ? { ...f, agent: { byName: true, names: f.choices } } : f)), [report]);
  const show = (e) => { e.preventDefault(); setError(''); setShown({ ...filters }); };
  const excel = async () => {
    setSaving(true);
    setError('');
    try {
      await downloadExcel(`/reports/${report.key}/export`, shown, `Society ${report.name}${shown.from ? ` ${shown.from} to ${shown.to}` : ''}`);
    } catch (err) {
      // The answer is a file, so its message has to be read out of it
      let text = messageOf(err, 'Could not make the Excel file');
      try { text = JSON.parse(await err.response.data.text()).message || text; } catch { /* keep the general message */ }
      setError(text);
    } finally { setSaving(false); }
  };
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Button size="small" startIcon={<BackIcon />} onClick={onBack}>All reports</Button>
        <Typography variant="h6">{report.name}</Typography>
      </Stack>
      <Box component="form" onSubmit={show}>
        <Filters value={filters} onChange={setFilters} fields={fields} />
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          <Button type="submit" variant="contained" size="small" disabled={!ready(filters)}>Show</Button>
          <Button size="small" variant="outlined" startIcon={saving ? <CircularProgress size={14} /> : <ExportIcon />} disabled={!shown || saving} onClick={excel}>Excel</Button>
        </Stack>
      </Box>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {shown ? <Result key={JSON.stringify(shown)} report={report} filters={shown} /> : <Typography color="text.secondary">Write an order number or a plot number, then press Show.</Typography>}
    </Box>
  );
}

/** Society Management → Reports */
export default function SocietyReports() {
  const [params, setParams] = useSearchParams();
  const [reports, setReports] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let here = true;
    api.get(`${WORK_URL}/reports`).then((res) => { if (here) setReports(res.data.data.reports); }).catch((err) => { if (here) setError(messageOf(err, 'Could not load the reports')); });
    return () => { here = false; };
  }, []);
  const groups = useMemo(() => [...new Set((reports || []).map((r) => r.group))], [reports]);
  const open = reports?.find((r) => r.key === params.get('report'));
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!reports) return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  if (open) return <Report key={open.key} report={open} onBack={() => setParams({})} />;
  return groups.map((g) => (
    <Box key={g} sx={{ mb: 3 }}>
      <Typography fontWeight={700} sx={{ mb: 1 }}>{g}</Typography>
      <Grid container spacing={2}>
        {reports.filter((r) => r.group === g).map((r) => (
          <Grid item xs={12} sm={6} md={4} key={r.key}>
            <Card variant="outlined" sx={{ height: '100%' }}>
              <CardActionArea onClick={() => setParams({ report: r.key })} sx={{ height: '100%' }}>
                <CardContent><Typography fontWeight={600}>{r.name}</Typography><Typography variant="body2" color="text.secondary">{r.about}</Typography></CardContent>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>
    </Box>
  ));
}
