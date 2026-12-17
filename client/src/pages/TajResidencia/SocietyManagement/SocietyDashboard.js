import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardActionArea, CardContent, CircularProgress, Grid, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { Refresh as RefreshIcon } from '@mui/icons-material';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import api from '../../../services/api';

const fmt = (n) => (Number(n) || 0).toLocaleString('en-PK');
const pct = (n, total) => (total ? `${((n / total) * 100).toFixed(1)}%` : '—');
// Statuses shown as tiles; the rest (Generated, Not set) are in the table
const TILE_STATUSES = ['Sold', 'Active', 'Hold', 'Reserve', 'InActive'];

/** Society Management → Dashboard: plot inventory by type and status, live from the Taj ERP */
export default function SocietyDashboard() {
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const barColor = dark ? '#338ced' : '#257de0';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // A status tile picked: the chart shows that status per type (null = all plots)
  const [status, setStatus] = useState(null);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/taj-residencia/society-management/dashboard', { params: refresh ? { refresh: 1 } : {} });
      setData(res.data?.data || null);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the dashboard from the Taj ERP');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const chartRows = useMemo(() => (data?.types || [])
    .map((t) => ({ type: t.type, value: status ? (t.statuses[status] || 0) : t.total, statuses: t.statuses, total: t.total }))
    .filter((r) => !status || r.value > 0)
    .sort((a, b) => b.value - a.value), [data, status]);

  if (!data && loading) {
    return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  }

  const total = data?.total || 0;
  const tiles = [{ key: null, label: 'Total plots', value: total }]
    .concat(TILE_STATUSES.filter((s) => data?.statusTotals?.[s] !== undefined).map((s) => ({ key: s, label: s, value: data.statusTotals[s] })));

  return (
    <Box>
      <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary">
          Plot inventory, live from the Taj ERP
          {data?.fetchedAt ? ` · updated ${new Date(data.fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}
        </Typography>
        <Button size="small" startIcon={loading ? <CircularProgress size={14} /> : <RefreshIcon />} disabled={loading} onClick={() => load(true)}>
          Refresh
        </Button>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}

      {data ? (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            {tiles.map((t) => {
              const active = status === t.key;
              return (
                <Grid item xs={6} sm={4} md={2} key={t.label}>
                  <Card variant="outlined" sx={{ borderColor: active ? 'primary.main' : 'divider', borderWidth: active ? 2 : 1, height: '100%' }}>
                    <CardActionArea sx={{ height: '100%' }} onClick={() => setStatus(t.key)}>
                      <CardContent sx={{ py: 1.5 }}>
                        <Typography variant="caption" color="text.secondary">{t.label}</Typography>
                        <Typography variant="h5" fontWeight={700}>{fmt(t.value)}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t.key ? `${pct(t.value, total)} of all plots` : `${data.types.length} plot types`}
                        </Typography>
                      </CardContent>
                    </CardActionArea>
                  </Card>
                </Grid>
              );
            })}
          </Grid>

          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Stack direction="row" alignItems="baseline" justifyContent="space-between" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
              <Typography fontWeight={600}>{status ? `${status} plots by type` : 'Plots by type'}</Typography>
              {status ? (
                <Button size="small" onClick={() => setStatus(null)}>Show all plots</Button>
              ) : (
                <Typography variant="caption" color="text.secondary">Pick a tile above to see one status</Typography>
              )}
            </Stack>
            {chartRows.length ? (
              <ResponsiveContainer width="100%" height={Math.max(160, chartRows.length * 36 + 30)}>
                <BarChart data={chartRows} layout="vertical" margin={{ top: 4, right: 56, bottom: 4, left: 8 }} barCategoryGap={8}>
                  <CartesianGrid horizontal={false} stroke={theme.palette.divider} />
                  <XAxis type="number" tickFormatter={fmt} tick={{ fill: theme.palette.text.secondary, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis
                    type="category"
                    dataKey="type"
                    width={210}
                    tick={{ fill: theme.palette.text.primary, fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: theme.palette.action.hover }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const r = payload[0].payload;
                      return (
                        <Paper elevation={3} sx={{ p: 1.25, minWidth: 200 }}>
                          <Typography variant="body2" fontWeight={700} sx={{ mb: 0.5 }}>{r.type}</Typography>
                          {(data.statuses || []).filter((s) => r.statuses[s]).map((s) => (
                            <Stack key={s} direction="row" justifyContent="space-between" spacing={2}>
                              <Typography variant="caption" fontWeight={s === status ? 700 : 400}>{s}</Typography>
                              <Typography variant="caption" fontWeight={s === status ? 700 : 400}>{fmt(r.statuses[s])}</Typography>
                            </Stack>
                          ))}
                          <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ mt: 0.5, pt: 0.5, borderTop: 1, borderColor: 'divider' }}>
                            <Typography variant="caption" fontWeight={700}>Total</Typography>
                            <Typography variant="caption" fontWeight={700}>{fmt(r.total)}</Typography>
                          </Stack>
                        </Paper>
                      );
                    }}
                  />
                  <Bar dataKey="value" fill={barColor} radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
                    <LabelList dataKey="value" position="right" formatter={fmt} style={{ fill: theme.palette.text.primary, fontSize: 12 }} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <Typography variant="body2" color="text.secondary">No plots with this status.</Typography>
            )}
          </Paper>

          <Paper variant="outlined">
            <Typography fontWeight={600} sx={{ p: 2, pb: 1 }}>Plots by type and status</Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Type</TableCell>
                    {data.statuses.map((s) => (
                      <TableCell key={s} align="right" sx={{ fontWeight: s === status ? 700 : undefined }}>{s}</TableCell>
                    ))}
                    <TableCell align="right">Total</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.types.map((t) => (
                    <TableRow key={t.type} hover>
                      <TableCell>{t.type}</TableCell>
                      {data.statuses.map((s) => (
                        <TableCell key={s} align="right" sx={{ color: t.statuses[s] ? 'text.primary' : 'text.disabled' }}>
                          {t.statuses[s] ? fmt(t.statuses[s]) : '—'}
                        </TableCell>
                      ))}
                      <TableCell align="right"><b>{fmt(t.total)}</b></TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell><b>Total</b></TableCell>
                    {data.statuses.map((s) => (
                      <TableCell key={s} align="right"><b>{fmt(data.statusTotals[s])}</b></TableCell>
                    ))}
                    <TableCell align="right"><b>{fmt(total)}</b></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            Source: {data.source}. Statuses are as the Taj ERP names them.
          </Typography>
        </>
      ) : null}
    </Box>
  );
}
