import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Grid, LinearProgress, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import api from '../../services/api';

/** The school system's own receivable report for one month, every figure shown exactly as its API sends it. */

const money = (n) => (n === null || n === undefined ? '—' : `PKR ${Number(n).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`);
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const FIGURES = [
  { key: 'vouchers', label: 'Vouchers' },
  { key: 'arrears', label: 'Arrears' },
  { key: 'grandTotal', label: 'Grand total' },
  { key: 'received', label: 'Received', note: '(reconciled + suspense)' },
  { key: 'suspenseInPeriod', label: 'Suspense', hint: 'Included in Received, not matched to a student yet' },
  { key: 'balance', label: 'Balance' }
];

const SchoolReport = ({ month, campus, refreshKey }) => {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    api.get('/finance/school-receivables/report', { params: month ? { month } : {}, timeout: 60000 })
      .then((res) => { if (current) setReport(res.data.data); })
      .catch((err) => {
        if (!current) return;
        setReport(null);
        setError(err.response?.data?.message || 'Could not load the school report');
      })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [month, refreshKey]);

  const rows = (report?.campuses || []).filter((c) => !campus || c.code === campus);
  // One campus picked: its own figures; all campuses: the school's own totals
  const totals = campus ? (rows[0] || {}) : (report?.totals || {});

  return (
    <Box sx={{ mb: 3 }}>
      <Typography variant="subtitle1" fontWeight={700}>
        School report{report ? ` · ${monthName(report.month)}` : ''}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
        The school system's own figures, shown exactly as its API sends them.
        {!month && ' The school reports one month at a time, so this is the current month; pick a month above to see another.'}
      </Typography>
      {loading && <LinearProgress sx={{ mb: 1 }} />}
      {error && <Alert severity="warning" sx={{ mb: 1 }}>{error}</Alert>}
      {report?.stale && (
        <Alert severity="warning" sx={{ mb: 1 }}>
          The school system did not answer. These figures are from {new Date(report.fetchedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}.
        </Alert>
      )}
      {report && (
        <Box sx={{ opacity: loading ? 0.5 : 1 }}>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            {FIGURES.map((f) => (
              <Grid item xs={6} md key={f.key}>
                <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                  <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                    {f.label}
                    {f.note && <Typography variant="caption" display="block">{f.note}</Typography>}
                  </Typography>
                  <Typography variant="h6">{money(totals[f.key])}</Typography>
                  {f.hint && <Typography variant="caption" color="text.secondary">{f.hint}</Typography>}
                </Paper>
              </Grid>
            ))}
          </Grid>
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Campus</TableCell>
                  <TableCell align="right">Students</TableCell>
                  {FIGURES.map((f) => (
                    <TableCell key={f.key} align="right">
                      {f.label}
                      {f.note && <Typography variant="caption" display="block" color="text.secondary">{f.note}</Typography>}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.code} hover>
                    <TableCell>{c.code} · {c.name}</TableCell>
                    <TableCell align="right">{c.noOfStudents ?? '—'}</TableCell>
                    {FIGURES.map((f) => <TableCell key={f.key} align="right">{money(c[f.key])}</TableCell>)}
                  </TableRow>
                ))}
                {!rows.length && <TableRow><TableCell colSpan={FIGURES.length + 2} align="center">The school report has no row for this campus.</TableCell></TableRow>}
                {!campus && rows.length > 1 && (
                  <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                    <TableCell>Total</TableCell>
                    <TableCell align="right">{totals.noOfStudents ?? '—'}</TableCell>
                    {FIGURES.map((f) => <TableCell key={f.key} align="right">{money(totals[f.key])}</TableCell>)}
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
    </Box>
  );
};

export default SchoolReport;
