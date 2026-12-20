import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, CircularProgress, Grid, IconButton, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography
} from '@mui/material';
import { keyframes } from '@mui/system';
import {
  LayersOutlined as LayersIcon, LightbulbOutlined as BulbIcon, Refresh as RefreshIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import SocietyPlotPie from './SocietyPlotPie';

const fmt = (n) => (Number(n) || 0).toLocaleString('en-PK');
const TEAL = '#36c6d3';

const dropIn = keyframes`
  from { opacity: 0; transform: translateY(-56px); }
  to { opacity: 1; transform: none; }
`;

// When the page opens, each part comes down from above, one after the other (delay in ms)
const comeDown = (delay) => ({
  animation: `${dropIn} 650ms cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms backwards`,
  '@media (prefers-reduced-motion: reduce)': { animation: 'none' }
});

// The two plot types with their own half of the page, as in the Taj ERP
const MAIN_TYPES = ['Residential', 'Commercial'];

// Cards in the Taj ERP's order. status = the name the API uses; it leaves out a status that has no plots
const CARDS = [
  { status: 'Sold', label: 'Sold', color: TEAL, Icon: BulbIcon },
  { status: 'Active', label: 'Active', color: TEAL, Icon: BulbIcon },
  { status: 'Reserve', label: 'Reserved', color: '#e7505a', Icon: LayersIcon },
  { status: 'Hold', label: 'Hold', color: '#3598dc', Icon: LayersIcon },
  { status: 'Alloted', label: 'Alloted', color: '#c49f47', Icon: LayersIcon },
  { status: 'InActive', label: 'Inactive', color: '#c49f47', Icon: LayersIcon }
];

// One colour per status, the same in both pies
const PIE_COLORS = {
  Active: '#fdd503',
  Alloted: '#67b7dc',
  Generated: '#84b761',
  Hold: '#cc4748',
  InActive: '#cd82ad',
  Reserve: '#2f4074',
  Sold: '#448e4d'
};

// Every other type goes in one pie, a slice per type + status, coloured in this order
const OTHER_COLORS = [
  '#67b7dc', '#fdd400', '#84b761', '#cc4748', '#cd82ad', '#2f4074', '#448e4d', '#b7b83f',
  '#b9783f', '#b93e3d', '#913167', '#9be884', '#26a69a', '#c12e0c'
];

const otherSlices = (types) => types
  .filter((t) => !MAIN_TYPES.includes(t.type))
  .sort((a, b) => a.type.localeCompare(b.type))
  .flatMap((t) => Object.keys(t.statuses)
    .filter((s) => t.statuses[s] > 0)
    .sort((a, b) => a.localeCompare(b))
    .map((s) => ({ label: `${t.type} ${s}`, value: t.statuses[s] })))
  .map((slice, i) => ({ ...slice, color: OTHER_COLORS[i % OTHER_COLORS.length] }));

function PieCard({ title, ...pie }) {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography fontWeight={700} sx={{ textTransform: 'uppercase', pb: 1.5, mb: 1.5, borderBottom: 1, borderColor: 'divider' }}>{title}</Typography>
      <SocietyPlotPie title={title} {...pie} />
    </Paper>
  );
}

function TypeHalf({ type, total, statuses }) {
  const slices = Object.keys(statuses)
    .sort((a, b) => a.localeCompare(b))
    .map((s) => ({ label: s, value: statuses[s], color: PIE_COLORS[s] || '#8e9bae' }));
  return (
    <>
      <Stack direction="row" alignItems="center" justifyContent="center" spacing={1} sx={{ mb: 1, ...comeDown(0) }}>
        <Typography component="h2" sx={{ color: TEAL, fontWeight: 600, fontSize: { xs: 24, lg: 32 }, lineHeight: 1.2 }}>
          {type} Total:
        </Typography>
        <Box sx={{ bgcolor: TEAL, color: '#fff', borderRadius: 2, px: 1, fontSize: { xs: 22, lg: 28 }, lineHeight: 1.25 }}>{fmt(total)}</Box>
      </Stack>

      <Grid container spacing={1.5} sx={{ mb: 1.5 }}>
        {CARDS.map(({ status, label, color, Icon }, i) => (
          <Grid item xs={6} sm={4} key={status} sx={comeDown(100 + i * 70)}>
            <Paper variant="outlined" sx={{ p: { xs: 1.25, lg: 2 }, height: '100%' }}>
              <Typography variant="body2" color="text.secondary" fontWeight={700} sx={{ textTransform: 'uppercase', mb: 1.25 }}>{label}</Typography>
              <Stack direction="row" spacing={1.5}>
                <Box sx={{ width: { xs: 40, lg: 56 }, height: { xs: 40, lg: 56 }, flexShrink: 0, bgcolor: color, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon fontSize="small" />
                </Box>
                <Typography sx={{ fontWeight: 700, fontSize: { xs: 20, lg: 26 }, lineHeight: 1.4 }}>{fmt(statuses[status])}</Typography>
              </Stack>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Box sx={comeDown(560)}>
        <PieCard title={type} slices={slices} />
      </Box>
    </>
  );
}

/** Society Management → Dashboard: plot inventory laid out like the Taj ERP dashboard, live from its API */
export default function SocietyDashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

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

  if (!data && loading) {
    return <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box>;
  }

  return (
    <Box sx={{ position: 'relative' }}>
      {/* Beside the headings on a wide screen, so it does not take a row of its own */}
      <Box sx={{ textAlign: 'right', ...(data && !error ? { position: { md: 'absolute' }, top: 0, right: 0 } : {}) }}>
        <Tooltip title={`Refresh from the Taj ERP${data?.fetchedAt ? ` (updated ${new Date(data.fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })})` : ''}`}>
          <span>
            <IconButton size="small" aria-label="Refresh" disabled={loading} onClick={() => load(true)}>
              {loading ? <CircularProgress size={18} /> : <RefreshIcon fontSize="small" />}
            </IconButton>
          </span>
        </Tooltip>
      </Box>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}

      {data ? (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            {MAIN_TYPES.map((type) => {
              const found = data.types.find((t) => t.type === type);
              return (
                <Grid item xs={12} md={6} key={type}>
                  <TypeHalf type={type} total={found?.total || 0} statuses={found?.statuses || {}} />
                </Grid>
              );
            })}
          </Grid>

          <Box sx={{ mb: 2, ...comeDown(700) }}>
            <PieCard title="Others" slices={otherSlices(data.types)} labelRoom={200} />
          </Box>

          <Paper variant="outlined" sx={comeDown(820)}>
            <Typography fontWeight={600} sx={{ p: 2, pb: 1 }}>All plot types</Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Type</TableCell>
                    {data.statuses.map((s) => (
                      <TableCell key={s} align="right">{s}</TableCell>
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
                    <TableCell align="right"><b>{fmt(data.total)}</b></TableCell>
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
