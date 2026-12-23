import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, IconButton, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import {
  AccountBalance as CashIcon, Payments as PayIcon, Receipt as ReceivableIcon, Refresh as RefreshIcon,
  RequestQuote as PayableIcon, ShoppingCart as ExpenseIcon, TrendingUp as ProfitIcon
} from '@mui/icons-material';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import executiveApprovalsService from '../../services/executiveApprovalsService';
import { plural } from '../ProjectManagement/mainProjectUi';
import { CashCard, Delta, FinanceCard, HeroKpi, INK, MUTED, change, fmtCompact } from './groupFinanceCards';

const KPI_GRID = { display: 'grid', gap: 1.25, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(6, minmax(0,1fr))' } };
const CARD_GRID = { display: 'grid', gap: 2.5, gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1.6fr) minmax(0,1fr)' } };

/** Group finance at the end of the CEO dashboard: the President Dashboard's figures. Shown to the CEO only. */
const CeoFinanceSection = () => {
  const navigate = useNavigate();
  const [allowed, setAllowed] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await executiveApprovalsService.getFinanceOverview();
      setData(res.data?.data || null);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the finance figures');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    executiveApprovalsService.getMe()
      .then((res) => {
        if (!active || !res.data?.data?.isDesignatedCeo) return;
        setAllowed(true);
        load();
      })
      .catch(() => {});
    return () => { active = false; };
  }, [load]);

  if (!allowed) return null;
  const f = data?.finance;

  return (
    <Box sx={{ mb: { xs: 2, sm: 3, md: 4 } }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} sx={{ mb: 1.5 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 900, color: INK, fontSize: 20, letterSpacing: -0.4 }}>Group finance</Typography>
          <Typography sx={{ fontSize: 12.5, color: MUTED }}>
            All companies, from posted journals{data?.generatedAt ? ` · updated ${dayjs(data.generatedAt).format('h:mm A')}` : ''}
          </Typography>
        </Box>
        <Tooltip title="Refresh">
          <span><IconButton onClick={load} disabled={loading} aria-label="Refresh finance figures"><RefreshIcon /></IconButton></span>
        </Tooltip>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }} action={<Button color="inherit" size="small" onClick={load}>Retry</Button>}>{error}</Alert>}

      {!f ? (!error && (
        <Stack gap={2.5}>
          <Box sx={KPI_GRID}>{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} variant="rounded" height={96} sx={{ borderRadius: 3 }} />)}</Box>
          <Box sx={CARD_GRID}>{[0, 1].map((i) => <Skeleton key={i} variant="rounded" height={380} sx={{ borderRadius: 4 }} />)}</Box>
        </Stack>
      )) : (
        <Stack gap={2.5}>
          <Box sx={KPI_GRID}>
            <HeroKpi
              label="Cash & bank" value={f.cash.total} tone="#0f766e" icon={<CashIcon />} delay={0}
              delta={<Delta value={change(f.cash.total, f.cash.previousMonthEnd)} suffix="vs last month end" />}
              hint="Balance of every bank and cash account, all companies, from posted journals"
              onClick={() => navigate('/finance/banking')}
            />
            <HeroKpi
              label="Revenue MTD" value={f.thisMonth.revenue} tone="#6366f1" icon={<ProfitIcon />} delay={0.05}
              delta={<Delta value={change(f.thisMonth.revenue, f.previousPeriod.revenue)} suffix="vs previous period" />}
              hint="Posted revenue this month, all companies. Compared with the same number of days just before this month"
            />
            <HeroKpi
              label="Expenses MTD" value={f.thisMonth.expenses} tone="#ec4899" icon={<ExpenseIcon />} delay={0.1}
              delta={<Delta value={change(f.thisMonth.expenses, f.previousPeriod.expenses)} suffix="vs previous period" goodWhenUp={false} />}
              hint="Posted expenses this month, all companies. Compared with the same number of days just before this month"
            />
            <HeroKpi
              label="Profit MTD" value={f.thisMonth.netProfit} tone={f.thisMonth.netProfit < 0 ? '#ef4444' : '#22c55e'} icon={<PayIcon />} delay={0.15}
              note={`YTD ${fmtCompact(f.yearToDate.netProfit)}`}
              hint="Revenue minus expenses this month; financial year to date (from 1 July) below"
            />
            <HeroKpi
              label="Receivables" value={f.receivables.total} tone="#0ea5e9" icon={<ReceivableIcon />} delay={0.2}
              note={f.receivables.overdue ? `${fmtCompact(f.receivables.overdue)} overdue` : plural(f.receivables.count, 'open invoice')}
              hint="What customers owe all companies: the receivable accounts, as in the Trial Balance"
              onClick={() => navigate('/finance/aged-receivables')}
            />
            <HeroKpi
              label="Payables" value={f.payables.total} tone="#f59e0b" icon={<PayableIcon />} delay={0.25}
              note={f.payables.overdue ? `${fmtCompact(f.payables.overdue)} overdue` : plural(f.payables.count, 'open bill')}
              hint="What all companies owe vendors: the Accounts Payable accounts, as in the Trial Balance"
              onClick={() => navigate('/finance/aged-payables')}
            />
          </Box>
          <Box sx={CARD_GRID}>
            <FinanceCard finance={f} />
            <CashCard finance={f} />
          </Box>
        </Stack>
      )}
    </Box>
  );
};

export default CeoFinanceSection;
