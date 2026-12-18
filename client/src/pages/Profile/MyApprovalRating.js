import React, { useMemo, useState } from 'react';
import { useNavigate, useParams, Link as RouterLink } from 'react-router-dom';
import {
  Box, Card, CardContent, Grid, Typography, Chip, Tabs, Tab, Table, TableHead, TableRow, TableCell,
  TableBody, Link, Alert, Skeleton, IconButton, Tooltip
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  ArrowBack, Lightbulb, CheckCircle, Cancel, Undo, AccessTime, TaskAlt, HourglassTop,
  Insights, Rule, WarningAmber
} from '@mui/icons-material';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip, ResponsiveContainer, ReferenceLine
} from 'recharts';
import moment from 'moment';
import useApprovalRating, { isApprover } from '../../components/ApprovalRating/useApprovalRating';
import { RatingHero, FactorBar } from '../../components/ApprovalRating/ApprovalRatingCard';
import RatingStars from '../../components/ApprovalRating/RatingStars';
import { FACTORS, GOLD, formatHours, improvementTips, scoreColor } from '../../components/ApprovalRating/ratingUtils';

const monthName = (ym) => {
  const [y, m] = String(ym).split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en', { month: 'short', year: '2-digit' });
};

const KIND = {
  approve: { label: 'Approved', icon: CheckCircle, color: 'success' },
  reject: { label: 'Rejected', icon: Cancel, color: 'error' },
  return: { label: 'Returned', icon: Undo, color: 'warning' }
};

function StatTile({ icon: Icon, label, value, color }) {
  const theme = useTheme();
  return (
    <Box sx={{
      p: 2,
      borderRadius: 3,
      height: '100%',
      bgcolor: alpha(color, theme.palette.mode === 'dark' ? 0.16 : 0.08),
      border: `1px solid ${alpha(color, 0.25)}`
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color, mb: 0.5 }}>
        <Icon sx={{ fontSize: 20 }} />
        <Typography variant="caption" sx={{ fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase' }}>{label}</Typography>
      </Box>
      <Typography sx={{ fontSize: 26, fontWeight: 800, lineHeight: 1.2 }}>{value}</Typography>
    </Box>
  );
}

function SectionCard({ title, icon: Icon, children, action, sx }) {
  const theme = useTheme();
  return (
    <Card sx={{
      borderRadius: 4,
      height: '100%',
      border: `1px solid ${alpha(theme.palette.text.primary, 0.08)}`,
      boxShadow: theme.palette.mode === 'dark' ? '0 6px 24px rgba(0,0,0,0.35)' : '0 6px 24px rgba(40,53,147,0.08)',
      ...sx
    }}>
      <CardContent sx={{ p: 2.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
          {Icon && <Icon sx={{ color: 'primary.main' }} />}
          <Typography variant="h6" sx={{ fontWeight: 700, flex: 1, fontSize: 17 }}>{title}</Typography>
          {action}
        </Box>
        {children}
      </CardContent>
    </Card>
  );
}

const DocLink = ({ row }) => (row.path ? (
  <Link component={RouterLink} to={row.path} underline="hover" sx={{ fontWeight: 600 }}>{row.number}</Link>
) : <span>{row.number}</span>);

function ActionsTable({ rows, empty }) {
  if (!rows?.length) return <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{empty}</Typography>;
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Document</TableCell>
            <TableCell>Type</TableCell>
            <TableCell>Action</TableCell>
            <TableCell>Reached you</TableCell>
            <TableCell>Acted</TableCell>
            <TableCell align="right">Time taken</TableCell>
            <TableCell align="center">Stars</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r, i) => {
            const k = KIND[r.kind] || KIND.approve;
            return (
              <TableRow key={`${r.number}-${i}`} hover>
                <TableCell><DocLink row={r} /></TableCell>
                <TableCell>{r.typeLabel}</TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={k.color} icon={<k.icon />} label={k.label} />
                  {r.overturned && (
                    <Tooltip title="Later returned or rejected by Audit, CEO Office or Finance">
                      <Chip size="small" color="error" label="Overturned" sx={{ ml: 0.5 }} />
                    </Tooltip>
                  )}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{moment(r.arrivedAt).format('DD MMM, h:mm a')}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{moment(r.actedAt).format('DD MMM, h:mm a')}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700, color: scoreColor(r.stars), whiteSpace: 'nowrap' }}>{formatHours(r.hours)}</TableCell>
                <TableCell align="center"><RatingStars value={r.stars} size={15} animate={false} /></TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Box>
  );
}

function WaitingTable({ rows, empty, showOverdue = true }) {
  if (!rows?.length) return <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{empty}</Typography>;
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Document</TableCell>
            <TableCell>Type</TableCell>
            <TableCell>Reached you</TableCell>
            <TableCell align="right">Waiting</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={`${r.number}-${i}`} hover>
              <TableCell><DocLink row={r} /></TableCell>
              <TableCell>{r.typeLabel}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{moment(r.arrivedAt).format('DD MMM YYYY, h:mm a')}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                {showOverdue && r.overdue && <Chip size="small" color="error" label="Overdue" sx={{ mr: 1 }} />}
                <b>{formatHours(r.waitedHours)}</b>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}

function TrendChart({ trend }) {
  const theme = useTheme();
  const points = (trend || []).map((t) => ({ month: monthName(t.month), rating: t.rating, actions: t.actions }));
  if (!points.some((p) => p.rating != null)) {
    return <Typography variant="body2" color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>The trend appears once you have been rated for a month.</Typography>;
  }
  return (
    <ResponsiveContainer width="100%" height={240}>
      <AreaChart data={points} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id="arTrend" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={GOLD} stopOpacity={0.5} />
            <stop offset="100%" stopColor={GOLD} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={alpha(theme.palette.text.primary, 0.08)} vertical={false} />
        <XAxis dataKey="month" tick={{ fontSize: 12, fill: theme.palette.text.secondary }} axisLine={false} tickLine={false} />
        <YAxis domain={[0, 5]} ticks={[0, 1, 2, 3, 4, 5]} tick={{ fontSize: 12, fill: theme.palette.text.secondary }} axisLine={false} tickLine={false} />
        <ReferenceLine y={4} stroke={alpha('#43A047', 0.5)} strokeDasharray="4 4" />
        <RTooltip
          formatter={(v, n, p) => [v == null ? 'Not rated' : `${v} ★ (${p.payload.actions} actions)`, 'Rating']}
          contentStyle={{ background: theme.palette.background.paper, border: `1px solid ${theme.palette.divider}`, borderRadius: 10 }}
        />
        <Area type="monotone" dataKey="rating" stroke={GOLD} strokeWidth={3} fill="url(#arTrend)" connectNulls dot={{ r: 4, fill: GOLD, strokeWidth: 0 }} activeDot={{ r: 6 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/**
 * Full approval rating page. /profile/approval-rating → own rating;
 * /approval-ratings/:userId → one person's rating (CEO dashboard).
 */
export default function MyApprovalRating() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { userId } = useParams();
  const { loading, data, error } = useApprovalRating(userId);
  const [tab, setTab] = useState(0);

  const tips = useMemo(() => improvementTips(data?.rating, { self: !userId }), [data, userId]);
  const r = data?.rating;
  const name = r?.name;

  if (loading) {
    return (
      <Box sx={{ p: 3 }}>
        <Skeleton variant="rounded" height={230} sx={{ borderRadius: 4, mb: 3 }} />
        <Grid container spacing={3}>
          <Grid item xs={12} md={6}><Skeleton variant="rounded" height={320} sx={{ borderRadius: 4 }} /></Grid>
          <Grid item xs={12} md={6}><Skeleton variant="rounded" height={320} sx={{ borderRadius: 4 }} /></Grid>
        </Grid>
      </Box>
    );
  }

  if (error) return <Box sx={{ p: 3 }}><Alert severity="error">{error}</Alert></Box>;

  const header = (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2.5 }}>
      <IconButton onClick={() => navigate(-1)}><ArrowBack /></IconButton>
      <Box>
        <Typography variant="h4" sx={{ fontWeight: 800, fontSize: { xs: 24, md: 30 } }}>
          {userId ? `${name || 'Approver'} — Approval Rating` : 'My Approval Rating'}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {userId && r ? `${r.position || ''}${r.position && r.department ? ' · ' : ''}${r.department || ''} · ` : ''}
          Updated {moment(data?.asOf).format('DD MMM YYYY, h:mm a')} · last {data?.windowDays || 90} days
        </Typography>
      </Box>
    </Box>
  );

  if (!isApprover(data)) {
    return (
      <Box sx={{ p: 3 }}>
        {header}
        <Alert severity="info" sx={{ borderRadius: 3 }}>
          {data?.eligible === false
            ? 'Approval ratings are for Manager-level designations and above (Manager, Sr Manager, HOD, GM, Director, AVP, COO, CEO).'
            : `No approvals in the last ${data?.windowDays || 90} days. The rating is for people who approve documents (indents, purchase orders, cash approvals, bills, payments and payroll).`}
        </Alert>
      </Box>
    );
  }

  const f = r?.factors;
  const tabs = [
    { label: `Waiting on ${userId ? 'them' : 'you'} (${data.waiting.length})`, el: <WaitingTable rows={data.waiting} empty="Nothing is waiting. Great job!" /> },
    { label: 'Slowest', el: <ActionsTable rows={data.slowest} empty="No actions yet." /> },
    { label: `Overturned (${data.overturned.length})`, el: <ActionsTable rows={data.overturned} empty="None of the approvals were overturned." /> },
    { label: 'Recent actions', el: <ActionsTable rows={data.recent} empty="No actions yet." /> }
  ];
  if (data.oldItems?.length) {
    tabs.push({
      label: `Old items (${data.oldItems.length})`,
      el: (
        <>
          <Alert severity="warning" icon={<WarningAmber />} sx={{ mb: 1.5, borderRadius: 2 }}>
            These reached {userId ? 'them' : 'you'} more than {data.windowDays} days ago. They do not lower the rating, but should be
            approved, rejected or cancelled so they stop showing up.
          </Alert>
          <WaitingTable rows={data.oldItems} empty="" showOverdue={false} />
        </>
      )
    });
  }

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      {header}

      {/* Hero + quick stats */}
      <Card sx={{
        borderRadius: 4,
        overflow: 'hidden',
        mb: 3,
        boxShadow: theme.palette.mode === 'dark' ? '0 10px 34px rgba(0,0,0,0.5)' : '0 12px 34px rgba(40,53,147,0.16)'
      }}>
        <Grid container>
          <Grid item xs={12} lg={7}><RatingHero data={data} big /></Grid>
          <Grid item xs={12} lg={5}>
            <Box sx={{ p: 2.5, height: '100%' }}>
              <Grid container spacing={1.5} sx={{ height: '100%' }}>
                <Grid item xs={6}><StatTile icon={TaskAlt} label="Actions" value={r?.actions ?? 0} color="#5C6BC0" /></Grid>
                <Grid item xs={6}><StatTile icon={AccessTime} label="Avg time" value={formatHours(f?.speed.avgHours)} color="#7C4DFF" /></Grid>
                <Grid item xs={6}><StatTile icon={CheckCircle} label="Approved" value={r?.approvals ?? 0} color="#2E7D32" /></Grid>
                <Grid item xs={6}><StatTile icon={Cancel} label="Rejected / returned" value={r?.rejections ?? 0} color="#E65100" /></Grid>
                <Grid item xs={12}>
                  <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
                    {(r?.byType || []).map((t) => (
                      <Chip key={t.type} size="small" label={`${t.label} · ${t.count}`} sx={{ fontWeight: 600 }} />
                    ))}
                  </Box>
                </Grid>
              </Grid>
            </Box>
          </Grid>
        </Grid>
      </Card>

      <Grid container spacing={3}>
        <Grid item xs={12} md={6}>
          <SectionCard title="Rating breakdown" icon={Insights}>
            {f ? FACTORS.map((fac) => <FactorBar key={fac.key} factor={fac} data={f[fac.key]} />) : (
              <Typography variant="body2" color="text.secondary">No actions in the last {data.windowDays} days yet.</Typography>
            )}
          </SectionCard>
        </Grid>
        <Grid item xs={12} md={6}>
          <SectionCard title="Last 6 months" icon={HourglassTop}>
            <TrendChart trend={data.trend} />
          </SectionCard>
        </Grid>

        <Grid item xs={12} md={7}>
          <SectionCard title={userId ? 'Where they can improve' : 'How to improve'} icon={Lightbulb}>
            {tips.length ? tips.map((t) => {
              const fac = FACTORS.find((x) => x.key === t.key);
              return (
                <Box key={t.key} sx={{
                  display: 'flex', gap: 1.5, p: 1.5, mb: 1, borderRadius: 3,
                  bgcolor: alpha(fac.color, theme.palette.mode === 'dark' ? 0.14 : 0.07),
                  borderLeft: `4px solid ${fac.color}`
                }}>
                  <fac.icon sx={{ color: fac.color, mt: 0.25 }} />
                  <Typography variant="body2">{t.text}</Typography>
                </Box>
              );
            }) : (
              <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', p: 2, borderRadius: 3, bgcolor: alpha('#2E7D32', 0.1) }}>
                <CheckCircle sx={{ color: '#2E7D32' }} />
                <Typography variant="body2">Excellent: nothing to improve right now. Keep acting on documents quickly.</Typography>
              </Box>
            )}
          </SectionCard>
        </Grid>
        <Grid item xs={12} md={5}>
          <SectionCard title="How the rating works" icon={Rule}>
            <Typography variant="body2" sx={{ fontWeight: 700, mb: 1 }}>Approval speed (per document)</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.5, mb: 2 }}>
              {[['Within 5 hours', 5], ['Within 1 working day', 4], ['Within 2 working days', 3], ['Within 3 working days', 2], ['Within 4 working days', 1], ['Slower than that', 0]].map(([t, s]) => (
                <React.Fragment key={t}>
                  <Typography variant="body2" color="text.secondary">{t}</Typography>
                  <RatingStars value={s} size={15} animate={false} />
                </React.Fragment>
              ))}
            </Box>
            <Typography variant="body2" color="text.secondary">
              The clock runs only in office hours (Mon–Sat, 9 am–6 pm; Sundays and public holidays excluded), and only from when a
              document reaches you. Signing your own submission does not count. Attendance and leaves are never part of the rating.
              You are rated once you have {data.minActions} actions in the last {data.windowDays} days.
            </Typography>
          </SectionCard>
        </Grid>

        <Grid item xs={12}>
          <SectionCard title="Documents" icon={TaskAlt}>
            <Tabs value={tab} onChange={(e, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ mb: 1.5, borderBottom: 1, borderColor: 'divider' }}>
              {tabs.map((t) => <Tab key={t.label} label={t.label} sx={{ textTransform: 'none', fontWeight: 600 }} />)}
            </Tabs>
            {tabs[tab]?.el}
          </SectionCard>
        </Grid>
      </Grid>
    </Box>
  );
}
