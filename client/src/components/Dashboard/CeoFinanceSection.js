import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, IconButton, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import {
  AccountBalance as CashIcon, Payments as PayIcon, Receipt as ReceivableIcon, Refresh as RefreshIcon,
  RequestQuote as PayableIcon, ShoppingCart as ExpenseIcon, TrendingUp as ProfitIcon
} from '@mui/icons-material';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { useFinanceCompany } from '../../context/FinanceCompanyContext';
import executiveApprovalsService from '../../services/executiveApprovalsService';
import { plural } from '../ProjectManagement/mainProjectUi';
import { CashCard, CompanySelect, Delta, FinanceCard, HeroKpi, INK, MUTED, change, fmtCompact } from './groupFinanceCards';

const KPI_GRID = { display: 'grid', gap: 1.25, gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', sm: 'repeat(3, minmax(0,1fr))', lg: 'repeat(6, minmax(0,1fr))' } };
const CARD_GRID = { display: 'grid', gap: 2.5, gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1.6fr) minmax(0,1fr)' } };

/** Group finance at the end of the CEO dashboard: the President Dashboard's figures, for all companies or the chosen one. Shown to the CEO only. */
const CeoFinanceSection = () => {
  const navigate = useNavigate();
  const [allowed, setAllowed] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const { setSelectedCompanyId } = useFinanceCompany();
  const [companyId, setCompanyId] = useState(''); // '' = all companies
  const shownId = useRef(''); // the company whose figures are on screen
  const loadNo = useRef(0);

  const load = useCallback(async (id = '') => {
    loadNo.current += 1;
    const thisLoad = loadNo.current;
    setLoading(true);
    setError('');
    try {
      const res = await executiveApprovalsService.getFinanceOverview(id);
      if (thisLoad !== loadNo.current) return; // another company was chosen meanwhile
      setData(res.data?.data || null);
      shownId.current = id;
    } catch (err) {
      if (thisLoad !== loadNo.current) return;
      // The figures on screen stay, under the name of their own company
      setCompanyId(shownId.current);
      setError(err.response?.data?.message || 'Could not load the finance figures');
    }
    setLoading(false);
  }, []);

  const chooseCompany = (id) => {
    setCompanyId(id);
    setSelectedCompanyId(id || 'all'); // the Finance pages opened from here show the same company
    load(id);
  };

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
  const scope = f?.company?.name || 'all companies';
  const dimmed = { opacity: loading ? 0.5 : 1, transition: 'opacity .2s' };

  return (
    <Box sx={{ mb: { xs: 2, sm: 3, md: 4 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} sx={{ mb: 1.5 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 900, color: INK, fontSize: 20, letterSpacing: -0.4 }}>{f?.company ? 'Company finance' : 'Group finance'}</Typography>
          <Typography sx={{ fontSize: 12.5, color: MUTED }}>
            {f?.company?.name || 'All companies'}, from posted journals{data?.generatedAt ? ` · updated ${dayjs(data.generatedAt).format('h:mm A')}` : ''}
          </Typography>
        </Box>
        <Stack direction="row" alignItems="center" gap={1} sx={{ flexShrink: 0 }}>
          {data?.companies?.length > 0 && <CompanySelect companies={data.companies} value={companyId} onChange={chooseCompany} busy={loading} />}
          <Tooltip title="Refresh">
            <span><IconButton onClick={() => load(companyId)} disabled={loading} aria-label="Refresh finance figures"><RefreshIcon /></IconButton></span>
          </Tooltip>
        </Stack>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 3 }} action={<Button color="inherit" size="small" onClick={() => load(companyId)}>Retry</Button>}>{error}</Alert>}

      {!f ? (!error && (
        <Stack gap={2.5}>
          <Box sx={KPI_GRID}>{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} variant="rounded" height={96} sx={{ borderRadius: 3 }} />)}</Box>
          <Box sx={CARD_GRID}>{[0, 1].map((i) => <Skeleton key={i} variant="rounded" height={380} sx={{ borderRadius: 4 }} />)}</Box>
        </Stack>
      )) : (
        <Stack gap={2.5}>
          <Box sx={{ ...KPI_GRID, ...dimmed }}>
            <HeroKpi
              label="Cash & bank" value={f.cash.total} tone="#0f766e" icon={<CashIcon />} delay={0}
              delta={<Delta value={change(f.cash.total, f.cash.previousMonthEnd)} suffix="vs last month end" />}
              hint={`Balance of every bank and cash account, ${scope}, from posted journals`}
              onClick={() => navigate('/finance/banking')}
            />
            <HeroKpi
              label="Revenue MTD" value={f.thisMonth.revenue} tone="#6366f1" icon={<ProfitIcon />} delay={0.05}
              delta={<Delta value={change(f.thisMonth.revenue, f.previousPeriod.revenue)} suffix="vs previous period" />}
              hint={`Posted revenue this month, ${scope}. Compared with the same number of days just before this month`}
            />
            <HeroKpi
              label="Expenses MTD" value={f.thisMonth.expenses} tone="#ec4899" icon={<ExpenseIcon />} delay={0.1}
              delta={<Delta value={change(f.thisMonth.expenses, f.previousPeriod.expenses)} suffix="vs previous period" goodWhenUp={false} />}
              hint={`Posted expenses this month, ${scope}. Compared with the same number of days just before this month`}
            />
            <HeroKpi
              label="Profit MTD" value={f.thisMonth.netProfit} tone={f.thisMonth.netProfit < 0 ? '#ef4444' : '#22c55e'} icon={<PayIcon />} delay={0.15}
              note={`YTD ${fmtCompact(f.yearToDate.netProfit)}`}
              hint="Revenue minus expenses this month; financial year to date (from 1 July) below"
            />
            <HeroKpi
              label="Receivables" value={f.receivables.total} tone="#0ea5e9" icon={<ReceivableIcon />} delay={0.2}
              note={f.receivables.overdue ? `${fmtCompact(f.receivables.overdue)} overdue` : f.receivables.total > 0 ? plural(f.receivables.count, 'open invoice') : 'Nothing owed in the books'}
              hint={`What customers owe ${scope}: the receivable accounts, as in the Trial Balance`}
              onClick={() => navigate('/finance/aged-receivables')}
            />
            <HeroKpi
              label="Payables" value={f.payables.total} tone="#f59e0b" icon={<PayableIcon />} delay={0.25}
              note={f.payables.overdue ? `${fmtCompact(f.payables.overdue)} overdue` : plural(f.payables.count, 'open bill')}
              hint={`What ${scope} ${f.company ? 'owes' : 'owe'} vendors: the Accounts Payable accounts, as in the Trial Balance${f.payables.notPostedCount ? `. ${plural(f.payables.notPostedCount, 'more bill')} of ${fmtCompact(f.payables.notPosted)} not posted to the books yet` : ''}`}
              onClick={() => navigate('/finance/aged-payables')}
            />
          </Box>
          <Box sx={{ ...CARD_GRID, ...dimmed }}>
            <FinanceCard finance={f} />
            <CashCard finance={f} />
          </Box>
        </Stack>
      )}
    </Box>
  );
};

export default CeoFinanceSection;
