import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Chip, CircularProgress, Link, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Tabs, Typography
} from '@mui/material';
import api from '../../services/api';
import { formatPKR } from '../../utils/currency';
import { formatDate } from '../../utils/dateUtils';

const EMPTY = { loading: false, error: '', data: null };

/** Loads a utility bill's comparison with the last bill of each meter. `url` null = nothing to compare. */
export const useBillComparison = (url) => {
  const [state, setState] = useState(EMPTY);
  useEffect(() => {
    setState(EMPTY);
    if (!url) return undefined;
    let live = true;
    setState({ ...EMPTY, loading: true });
    api.get(url)
      .then((res) => { if (live) setState({ ...EMPTY, data: res.data?.data || null }); })
      .catch((err) => { if (live) setState({ ...EMPTY, error: err.response?.data?.message || 'Could not load the comparison' }); });
    return () => { live = false; };
  }, [url]);
  return { ...state, show: Boolean(state.error || state.data?.applicable) };
};

/** Tab label, with the number of points to check on this bill */
export const comparisonTabLabel = (comparison) => (comparison?.data?.warningCount > 0 ? (
  <Stack direction="row" spacing={0.75} alignItems="center">
    <span>Comparison</span>
    <Chip size="small" color="error" label={comparison.data.warningCount} sx={{ height: 18, fontSize: 11 }} />
  </Stack>
) : 'Comparison');

const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatPKR(Math.abs(n))}`;
const changeText = (difference, percent) => `${signed(difference)}${percent != null ? ` (${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent)}%)` : ''}`;
const changeColor = (difference) => (difference > 0 ? 'error.main' : difference < 0 ? 'success.main' : 'text.primary');

/** `billHref(previous)`: page of an earlier bill, or null when this user has none */
export default function BillComparison({ comparison, billHref }) {
  const { loading, error, data } = comparison;
  if (loading) return <Box sx={{ p: 4, textAlign: 'center' }}><CircularProgress size={28} /></Box>;
  if (error) return <Alert severity="error" sx={{ m: 2 }}>{error}</Alert>;
  if (!data?.applicable) return <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>Nothing to compare on this bill.</Typography>;
  const { meters, totals } = data;

  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="h6">Comparison with previous bill</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Each meter on {data.billId} ({formatDate(data.billDate)}) against the last earlier bill of the same meter.
      </Typography>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small" sx={{ minWidth: 640 }}>
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'action.hover' } }}>
              <TableCell>Row</TableCell>
              <TableCell>Meter</TableCell>
              <TableCell>Previous bill</TableCell>
              <TableCell align="right">Previous amount</TableCell>
              <TableCell align="right">This bill</TableCell>
              <TableCell align="right">Change</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {meters.map((m) => {
              const href = m.previous && billHref ? billHref(m.previous) : null;
              return (
                <TableRow key={m.rows.join('-')} sx={{ verticalAlign: 'top' }}>
                  <TableCell>{m.rows.join(', ')}</TableCell>
                  <TableCell sx={{ minWidth: 230, maxWidth: 340 }}>
                    <Typography variant="body2" fontWeight={600}>{m.meterNumber ? `Meter no. ${m.meterNumber}` : m.itemName}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{m.description || m.itemCode}</Typography>
                    {m.warnings.map((w) => (
                      <Typography key={w.code} variant="caption" display="block"
                        color={w.level === 'error' ? 'error.main' : w.level === 'warning' ? 'warning.dark' : 'text.secondary'}
                        fontWeight={w.level === 'error' ? 700 : 400}>
                        {w.text}{w.code === 'after_due' ? ` (after due ${formatPKR(m.afterDue)})` : ''}
                      </Typography>
                    ))}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {m.previous ? (
                      <>
                        <Typography variant="body2">
                          {href ? <Link href={href} target="_blank" rel="noopener">{m.previous.billId}</Link> : m.previous.billId}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">{formatDate(m.previous.billDate)}</Typography>
                      </>
                    ) : '—'}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{m.previous ? formatPKR(m.previous.amount) : '—'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{formatPKR(m.amount)}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, color: m.previous ? changeColor(m.difference) : undefined }}>
                    {m.previous ? changeText(m.difference, m.percent) : '—'}
                  </TableCell>
                </TableRow>
              );
            })}
            {totals.matched > 0 && (
              <TableRow sx={{ '& td': { fontWeight: 700, bgcolor: 'action.hover' } }}>
                <TableCell colSpan={3}>
                  {totals.matched === meters.length ? 'Total' : `Total of the ${totals.matched} of ${meters.length} meters with a previous bill`}
                </TableCell>
                <TableCell align="right">{formatPKR(totals.previousAmount)}</TableCell>
                <TableCell align="right">{formatPKR(totals.amount)}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: changeColor(totals.difference) }}>{changeText(totals.difference, totals.percent)}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
        Increases over {data.increaseWarningPercent}% are marked. The meter number comes from the row&apos;s Meter No., or its description on older bills; one meter on several rows is added together.
      </Typography>
    </Box>
  );
}

/** Pre-Audit: the bill (children) and its Comparison as two tabs. Plain bill when there is nothing to compare. */
export function UtilityBillAuditTabs({ billId, children }) {
  const comparison = useBillComparison(billId ? `/pre-audit/utility-bill/${billId}/comparison` : null);
  const [tab, setTab] = useState('bill');
  useEffect(() => { setTab('bill'); }, [billId]);
  if (!comparison.show) return children;
  return (
    <>
      <Tabs value={tab} onChange={(_, v) => setTab(v)}
        sx={{ px: 2, pt: 1, borderBottom: 1, borderColor: 'divider', '@media print': { display: 'none' } }}>
        <Tab value="bill" label="Utility Bill" />
        <Tab value="comparison" label={comparisonTabLabel(comparison)} />
      </Tabs>
      {tab === 'bill' ? children : <BillComparison comparison={comparison} />}
    </>
  );
}
