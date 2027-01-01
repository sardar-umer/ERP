/** Cards and number tiles shared by the President Dashboard and the finance section of the CEO dashboard */
import React from 'react';
import { Alert, Box, Button, CircularProgress, ListSubheader, MenuItem, Select, Stack, Tooltip, Typography } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import {
  AccountBalance as CashIcon, ArrowForward as ArrowIcon, Business as CompanyIcon, CallMade as UpIcon, CallReceived as DownIcon, TrendingUp as ProfitIcon
} from '@mui/icons-material';
import {
  Area, AreaChart, Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis
} from 'recharts';
import { useNavigate } from 'react-router-dom';
import { fmt, fmtShort } from '../ProjectManagement/mainProjectUi';
import { useCountUp } from '../ProjectManagement/portfolioUi';
import { readableAccent, softAccent } from '../../theme/readable';

export const INK = 'var(--sgc-ink, #0f172a)';
export const MUTED = 'var(--sgc-muted, #64748b)';
export const LINE = 'var(--sgc-line, #e2e8f0)';
/** Chart grid lines and recharts' own tooltip box */
export const GRID = 'var(--sgc-line, #f1f5f9)';
export const CHART_TOOLTIP = { contentStyle: { background: 'var(--sgc-tooltip, #fff)', border: `1px solid ${LINE}`, borderRadius: 8 }, labelStyle: { color: INK }, itemStyle: { color: INK } };

export const rise = keyframes`from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; }`;
export const grow = keyframes`from { transform: scaleX(0); } to { transform: scaleX(1); }`;
export const GLASS = { bgcolor: 'var(--sgc-glass, rgba(255,255,255,0.68))', border: '1px solid var(--sgc-glass-edge, rgba(255,255,255,0.9))', backdropFilter: 'blur(10px)', boxShadow: '0 4px 14px rgba(99,102,241,0.08)' };

/** Compact money for headline numbers, in the Finance dashboard's units: Rs 1.24 B / 45.20 M / 320.5 K, not Lac / Crore */
export const fmtCompact = (v) => {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1e9) return `Rs ${(n / 1e9).toFixed(2)} B`;
  if (Math.abs(n) >= 1e6) return `Rs ${(n / 1e6).toFixed(2)} M`;
  if (Math.abs(n) >= 1e5) return `Rs ${(n / 1e3).toFixed(1)} K`;
  return fmt(n);
};
export const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
/** % change from `before` to `now`; null when there is nothing to compare */
export const change = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);

/** White card with a heading */
export const Card = ({ title, subtitle, icon, tone = '#6366f1', action, children, sx, delay = 0 }) => (
  <Box
    sx={{
      p: { xs: 2, md: 2.5 }, bgcolor: 'background.paper', borderRadius: 4, border: `1px solid ${LINE}`,
      boxShadow: '0 1px 2px rgba(15,23,42,0.04), 0 8px 24px rgba(15,23,42,0.04)',
      animation: `${rise} .6s ${delay}s both`, minWidth: 0, height: '100%', ...sx
    }}
  >
    {(title || action) && (
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} sx={{ mb: 2 }}>
        <Stack direction="row" gap={1.25} alignItems="center" sx={{ minWidth: 0 }}>
          {icon && (
            <Box sx={{ width: 34, height: 34, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: softAccent(tone), color: (t) => readableAccent(t, tone), flexShrink: 0, '& svg': { fontSize: 19 } }}>
              {icon}
            </Box>
          )}
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 800, color: INK, fontSize: 16 }}>{title}</Typography>
            {subtitle && <Typography variant="caption" sx={{ color: MUTED }}>{subtitle}</Typography>}
          </Box>
        </Stack>
        {action}
      </Stack>
    )}
    {children}
  </Box>
);

export const OpenLink = ({ to, label = 'Open' }) => {
  const navigate = useNavigate();
  return (
    <Button size="small" endIcon={<ArrowIcon sx={{ fontSize: 16 }} />} onClick={() => navigate(to)} sx={{ textTransform: 'none', fontWeight: 700, color: MUTED, flexShrink: 0 }}>
      {label}
    </Button>
  );
};

/** Whose finance figures are shown: the whole group or one company */
export const CompanySelect = ({ companies, value, onChange, busy }) => (
  <Select
    value={value} onChange={(e) => onChange(e.target.value)} displayEmpty size="small" inputProps={{ 'aria-label': 'Company for the finance figures' }}
    startAdornment={busy ? <CircularProgress size={18} sx={{ mr: 1, flexShrink: 0 }} /> : <CompanyIcon sx={{ fontSize: 18, mr: 1, color: 'accent.0f766e' }} />}
    renderValue={(id) => companies.find((c) => c._id === id)?.name || 'All companies'}
    MenuProps={{ PaperProps: { sx: { maxHeight: 420, borderRadius: 3, mt: 0.5 } } }}
    sx={{ ...GLASS, borderRadius: 3, width: { xs: '100%', sm: 280 }, minWidth: 0, fontSize: 13.5, fontWeight: 700, color: INK, '& fieldset': { border: 'none' } }}
  >
    <ListSubheader sx={{ lineHeight: '32px', fontSize: 11.5 }}>Show finance figures of</ListSubheader>
    <MenuItem value="" sx={{ fontSize: 13.5, fontWeight: 800 }}>All companies</MenuItem>
    {companies.map((c) => <MenuItem key={c._id} value={c._id} sx={{ fontSize: 13.5, whiteSpace: 'normal' }}>{c.name}</MenuItem>)}
  </Select>
);

/** A panel the server could not load */
export const PanelError = ({ panel }) => (panel?.error ? <Alert severity="warning" sx={{ borderRadius: 3 }}>{panel.error}</Alert> : null);

/** Up / down badge comparing with last month; `goodWhenUp` false for costs */
export const Delta = ({ value, goodWhenUp = true, suffix = 'vs last month' }) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  if (value === 0) return <Typography sx={{ fontSize: 11, color: MUTED }} noWrap>No change {suffix}</Typography>;
  const up = value > 0;
  const good = up === goodWhenUp;
  return (
    <Stack direction="row" alignItems="center" gap={0.25} sx={{ color: good ? 'accent.15803d' : 'accent.b91c1c' }}>
      {up ? <UpIcon sx={{ fontSize: 13 }} /> : <DownIcon sx={{ fontSize: 13 }} />}
      <Typography sx={{ fontSize: 11.5, fontWeight: 800 }}>{Math.abs(value)}%</Typography>
      {suffix && <Typography sx={{ fontSize: 11, color: MUTED, ml: 0.25 }} noWrap>{suffix}</Typography>}
    </Stack>
  );
};

/** Headline number in the header; `large` for easy reading, with the card's place in the grid in `sx` */
export const HeroKpi = ({ label, value, tone, icon, note, delta, money = true, delay, hint, onClick, large = false, sx }) => {
  const n = useCountUp(Number(value) || 0);
  return (
    <Box
      onClick={onClick}
      sx={{
        ...GLASS, p: large ? { xs: 1.75, md: 2.5 } : 1.5, borderRadius: 3, minWidth: 0, cursor: onClick ? 'pointer' : 'default',
        animation: `${rise} .6s ${delay}s both`, transition: 'transform .2s, box-shadow .2s',
        '&:hover': { transform: 'translateY(-2px)', boxShadow: `0 8px 20px -8px ${tone}66` },
        // Large: the change or note under the number grows too
        ...(large && { '& .kpi-foot .MuiTypography-root': { fontSize: { xs: 13, md: 15 } } }),
        ...sx
      }}
    >
      <Stack direction="row" alignItems="center" gap={0.75}>
        <Box sx={{ width: large ? { xs: 26, md: 36 } : 24, height: large ? { xs: 26, md: 36 } : 24, flexShrink: 0, borderRadius: large ? 2 : 1.5, display: 'grid', placeItems: 'center', bgcolor: softAccent(tone, 0.12, 0.24), color: (t) => readableAccent(t, tone), '& svg': { fontSize: large ? { xs: 17, md: 22 } : 15 } }}>{icon}</Box>
        <Tooltip title={hint || ''} placement="top-start">
          <Typography sx={{ fontSize: large ? { xs: 12, md: 14 } : 10.5, fontWeight: 800, letterSpacing: large ? { xs: 0.4, md: 0.8 } : 0.8, textTransform: 'uppercase', color: MUTED, cursor: hint ? 'help' : 'inherit' }} noWrap>{label}</Typography>
        </Tooltip>
      </Stack>
      <Tooltip title={money ? fmt(value) : ''} placement="bottom-start">
        <Typography sx={{ mt: large ? 1.25 : 0.75, fontSize: large ? { xs: 20, sm: 24, md: 34 } : { xs: 18, md: 22 }, fontWeight: 900, color: INK, letterSpacing: -0.5, whiteSpace: 'nowrap', lineHeight: 1.15 }}>
          {money ? fmtCompact(n) : Math.round(n).toLocaleString('en-PK')}
        </Typography>
      </Tooltip>
      <Box className="kpi-foot" sx={{ mt: large ? 1 : 0.5, minHeight: 18 }}>
        {delta}
        {!delta && note && <Typography sx={{ fontSize: 11.5, color: MUTED }} noWrap title={note}>{note}</Typography>}
      </Box>
      {delta && note && <Typography sx={{ fontSize: 11.5, color: MUTED }} noWrap title={note}>{note}</Typography>}
    </Box>
  );
};

export const MoneyTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  return (
    <Box sx={{ p: 1.25, bgcolor: 'background.paper', border: `1px solid ${LINE}`, borderRadius: 2, boxShadow: '0 8px 24px rgba(15,23,42,0.12)' }}>
      <Typography sx={{ fontSize: 12, fontWeight: 800, color: INK, mb: 0.5 }}>{label}</Typography>
      {payload.map((p) => (
        <Stack key={p.dataKey} direction="row" justifyContent="space-between" gap={2}>
          <Typography sx={{ fontSize: 12, color: (t) => readableAccent(t, p.color, 0.3) }}>{p.name}</Typography>
          <Typography sx={{ fontSize: 12, fontWeight: 700, color: INK }}>{fmt(p.value)}</Typography>
        </Stack>
      ))}
    </Box>
  );
};

/** 12 months of revenue vs expenses with net profit, and cash at each month end */
export const FinanceCard = ({ finance: f }) => (
  <Card
    title={f?.company ? 'Financial performance' : 'Group financial performance'} icon={<ProfitIcon />} tone="#6366f1" delay={0.2}
    subtitle={`Last 12 months, ${f?.company?.name || 'all companies'}, from posted journals. YTD = financial year from 1 July`}
    action={<OpenLink to="/finance" label="Finance" />}
  >
    <PanelError panel={f} />
    {f && !f.error && (
      <>
        <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(4, minmax(0,1fr))' }, mb: 2 }}>
          {[
            ['Revenue YTD', f.yearToDate.revenue, '#6366f1'],
            ['Expenses YTD', f.yearToDate.expenses, '#f59e0b'],
            ['Net profit YTD', f.yearToDate.netProfit, f.yearToDate.netProfit < 0 ? '#ef4444' : '#22c55e'],
            ['Margin YTD', null, '#0ea5e9']
          ].map(([label, v, tone]) => (
            <Box key={label} sx={{ p: 1.25, borderRadius: 2.5, bgcolor: 'grey.100', borderLeft: `3px solid ${tone}` }}>
              <Typography sx={{ fontSize: 11, color: MUTED, fontWeight: 700 }}>{label}</Typography>
              <Typography sx={{ fontSize: 16, fontWeight: 900, color: INK }}>
                {v === null ? (f.yearToDate.revenue > 0 ? `${Math.round((f.yearToDate.netProfit / f.yearToDate.revenue) * 1000) / 10}%` : '—') : fmtCompact(v)}
              </Typography>
            </Box>
          ))}
        </Box>
        <Box sx={{ height: 280 }}>
          <ResponsiveContainer>
            <ComposedChart data={f.trend} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: MUTED }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={fmtShort} tick={{ fontSize: 11, fill: MUTED }} axisLine={false} tickLine={false} width={48} />
              <ChartTooltip content={<MoneyTooltip />} cursor={{ fill: 'rgba(99,102,241,0.06)' }} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="revenue" name="Revenue" fill="#818cf8" radius={[6, 6, 0, 0]} maxBarSize={22} />
              <Bar dataKey="expenses" name="Expenses" fill="#fbbf24" radius={[6, 6, 0, 0]} maxBarSize={22} />
              <Line dataKey="netProfit" name="Net profit" stroke="#16a34a" strokeWidth={2.5} dot={{ r: 3 }} type="monotone" />
            </ComposedChart>
          </ResponsiveContainer>
        </Box>
      </>
    )}
  </Card>
);

export const COMPANY_TONES = ['#0f766e', '#6366f1', '#0ea5e9', '#f59e0b', '#ec4899', '#a855f7', '#22c55e', '#ef4444'];

/** Cash position: month-end trend, then where it sits: by company, or by account when one company is chosen */
export const CashCard = ({ finance: f }) => {
  const rows = f && !f.error ? (f.company ? f.cash.byAccount : f.cash.byCompany) : [];
  const total = rows.reduce((t, c) => t + Math.max(0, c.balance), 0);
  return (
    <Card title="Cash position" icon={<CashIcon />} tone="#0f766e" delay={0.25} subtitle={f?.company ? `${f.company.name}: bank and cash at each month end, then by account` : 'Bank and cash at each month end, then by company'} action={<OpenLink to="/finance/banking" label="Banking" />}>
      <PanelError panel={f} />
      {f && !f.error && (
        <>
          <Box sx={{ height: 120, mx: -1 }}>
            <ResponsiveContainer>
              <AreaChart data={f.trend} margin={{ top: 5, right: 8, left: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="presCash" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#14b8a6" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#14b8a6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="label" hide />
                <ChartTooltip content={<MoneyTooltip />} />
                <Area dataKey="cashBalance" name="Cash & bank" stroke="#0d9488" strokeWidth={2.5} fill="url(#presCash)" type="monotone" />
              </AreaChart>
            </ResponsiveContainer>
          </Box>
          <Stack direction="row" justifyContent="space-between" sx={{ mt: 1, mb: 1.5 }}>
            <Box>
              <Typography sx={{ fontSize: 11, color: MUTED, fontWeight: 700 }}>Cash in this month</Typography>
              <Typography sx={{ fontSize: 14, fontWeight: 800, color: 'accent.15803d' }}>{fmtCompact(f.thisMonth.cashIn)}</Typography>
            </Box>
            <Box sx={{ textAlign: 'right' }}>
              <Typography sx={{ fontSize: 11, color: MUTED, fontWeight: 700 }}>Cash out this month</Typography>
              <Typography sx={{ fontSize: 14, fontWeight: 800, color: 'accent.b91c1c' }}>{fmtCompact(f.thisMonth.cashOut)}</Typography>
            </Box>
          </Stack>
          <Stack gap={1.1}>
            {rows.map((c, i) => (
              <Box key={c.accountId || c.companyId || c.name}>
                <Stack direction="row" justifyContent="space-between" gap={1}>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: INK }} noWrap title={c.name}>{c.name}</Typography>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 800, color: c.balance < 0 ? 'accent.b91c1c' : INK, whiteSpace: 'nowrap' }}>{fmtCompact(c.balance)}</Typography>
                </Stack>
                <Box sx={{ mt: 0.5, height: 6, borderRadius: 3, bgcolor: 'grey.100', overflow: 'hidden' }}>
                  <Box sx={{ height: '100%', width: `${pct(Math.max(0, c.balance), total)}%`, bgcolor: COMPANY_TONES[i % COMPANY_TONES.length], borderRadius: 3, transformOrigin: 'left', animation: `${grow} 1s ${0.3 + i * 0.05}s cubic-bezier(.2,.8,.2,1) both` }} />
                </Box>
              </Box>
            ))}
            {rows.length === 0 && <Typography sx={{ fontSize: 13, color: MUTED }}>No bank or cash balances posted yet.</Typography>}
          </Stack>
        </>
      )}
    </Card>
  );
};
