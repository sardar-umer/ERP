import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Chip, Divider, Paper, Skeleton, Stack, Tooltip, Typography
} from '@mui/material';
import {
  ArrowForward as GoIcon, CallMade as OutIcon, CallReceived as InIcon, CheckCircle as OkIcon,
  ErrorOutline as AlertIcon, ReportProblem as WarnIcon
} from '@mui/icons-material';
import api from '../../services/api';

// Theme tokens so text and lines follow light / dark mode
const INK = 'text.primary';
const MUTED = 'text.secondary';
const LINE = 'rgba(127,127,127,0.22)';

const full = (n) => `PKR ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`;
const compact = (n) => {
  const v = Number(n) || 0;
  const a = Math.abs(v);
  // International units (accountant's request): thousands / millions / billions, not Lac / Crore
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)} B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)} M`;
  if (a >= 1e5) return `${(v / 1e3).toFixed(1)} K`;
  return Math.round(v).toLocaleString('en-PK');
};
const dayLabel = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—');

/** Ageing buckets, oldest last; colours go from calm to alarming */
const BUCKETS = [
  { key: 'current', label: 'Not due', color: '#94a3b8' },
  { key: 'days1_30', label: '1–30', color: '#facc15' },
  { key: 'days31_60', label: '31–60', color: '#fb923c' },
  { key: 'days61_90', label: '61–90', color: '#f97316' },
  { key: 'over90', label: '90+', color: '#dc2626' }
];

/** Everything past its due date (1 day or more) */
export const overdueOf = (aging) => (aging?.totals
  ? Math.max(0, (aging.totals.balance || 0) - (aging.totals.current || 0))
  : 0);

const Panel = ({ title, subtitle, action, children, sx }) => (
  <Paper elevation={0} sx={{ p: 2.25, borderRadius: 3, border: `1px solid ${LINE}`, bgcolor: 'background.paper', height: '100%', ...sx }}>
    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1} sx={{ mb: 1.5 }}>
      <Box>
        <Typography sx={{ fontWeight: 800, color: INK, fontSize: 15.5 }}>{title}</Typography>
        {subtitle && <Typography sx={{ fontSize: 12.5, color: MUTED }}>{subtitle}</Typography>}
      </Box>
      {action}
    </Stack>
    {children}
  </Paper>
);

/** One stacked bar across the ageing buckets, with a legend underneath */
const AgingStrip = ({ totals }) => {
  const total = totals?.balance || 0;
  const bar = BUCKETS.reduce((t, b) => t + Math.max(0, totals?.[b.key] || 0), 0); // a credit has no width
  if (!total && !bar) return <Typography sx={{ fontSize: 13, color: MUTED, py: 1 }}>Nothing outstanding.</Typography>;
  return (
    <Box>
      <Stack direction="row" sx={{ height: 12, borderRadius: 6, overflow: 'hidden', bgcolor: 'grey.100' }}>
        {BUCKETS.map((b) => {
          const v = totals[b.key] || 0;
          if (v <= 0) return null;
          return (
            <Tooltip key={b.key} title={`${b.label === 'Not due' ? 'Not due yet' : `${b.label} days overdue`}: ${full(v)}`}>
              <Box sx={{ width: `${(v / bar) * 100}%`, bgcolor: b.color, transition: 'width .6s' }} />
            </Tooltip>
          );
        })}
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', mt: 1, gap: 0.5 }}>
        {BUCKETS.map((b) => (
          <Box key={b.key}>
            <Stack direction="row" alignItems="center" gap={0.5}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: b.color }} />
              <Typography sx={{ fontSize: 10.5, color: MUTED, fontWeight: 700 }}>{b.label}</Typography>
            </Stack>
            <Typography sx={{ fontSize: 12, fontWeight: 800, color: INK, fontVariantNumeric: 'tabular-nums' }}>{compact(totals[b.key])}</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
};

/** Ageing + the five parties with the most outstanding */
const PartyPanel = ({ title, subtitle, aging, color, emptyText, onOpen, onAll, extra }) => {
  const parties = (aging?.parties || []).slice(0, 5);
  const max = Math.max(1, ...parties.map((p) => p.balance));
  return (
    <Panel
      title={title}
      subtitle={aging ? `${full(aging.totals?.balance)} outstanding · ${full(overdueOf(aging))} overdue` : subtitle}
      action={<Chip size="small" label="Ageing" onClick={onAll} icon={<GoIcon sx={{ fontSize: '14px !important' }} />} sx={{ fontWeight: 700 }} />}
    >
      {!aging ? <Skeleton variant="rounded" height={220} /> : (
        <>
          {extra}
          <AgingStrip totals={aging.totals} />
          <Divider sx={{ my: 1.75 }} />
          <Typography sx={{ fontSize: 11.5, fontWeight: 800, color: MUTED, textTransform: 'uppercase', letterSpacing: 0.4, mb: 1 }}>
            Top {parties.length || ''} {subtitle}
          </Typography>
          {!parties.length ? <Typography sx={{ fontSize: 13, color: MUTED }}>{emptyText}</Typography> : (
            <Stack gap={1}>
              {parties.map((p) => {
                const overdue = p.balance - (p.current || 0);
                return (
                  <Box key={p.key} onClick={() => onOpen(p)} sx={{ cursor: 'pointer', borderRadius: 1.5, mx: -0.75, px: 0.75, py: 0.25, '&:hover': { bgcolor: 'grey.100' } }}>
                    <Stack direction="row" justifyContent="space-between" gap={1}>
                      <Typography noWrap sx={{ fontSize: 13, fontWeight: 700, color: INK }}>{p.name}</Typography>
                      <Tooltip title={full(p.balance)}>
                        <Typography sx={{ fontSize: 13, fontWeight: 800, color: INK, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{compact(p.balance)}</Typography>
                      </Tooltip>
                    </Stack>
                    <Box sx={{ mt: 0.5, height: 5, borderRadius: 3, bgcolor: 'grey.100', overflow: 'hidden' }}>
                      <Box sx={{ height: '100%', width: `${Math.max(0, p.balance / max) * 100}%`, bgcolor: color, borderRadius: 3 }} />
                    </Box>
                    <Typography sx={{ fontSize: 11, color: overdue > 0.5 ? 'accent.dc2626' : MUTED, mt: 0.25 }}>
                      {p.items?.length || 0} document{p.items?.length === 1 ? '' : 's'}{overdue > 0.5 ? ` · ${compact(overdue)} overdue` : ' · nothing overdue'}
                    </Typography>
                  </Box>
                );
              })}
            </Stack>
          )}
        </>
      )}
    </Panel>
  );
};

/** Money coming in and going out over the next 7 days (plus anything already overdue) */
const DueThisWeek = ({ ar, ap, onOpen }) => {
  const rows = useMemo(() => {
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    end.setDate(end.getDate() + 7);
    const pick = (aging, dir) => (aging?.parties || []).flatMap((p) => (p.items || [])
      .filter((i) => i.dueDate && new Date(i.dueDate) <= end)
      // A bill with a payment waiting for signatures needs no new payment
      .map((i) => ({ ...i, balance: i.balance - (i.awaitingSignature || 0), party: p.name, dir }))
      .filter((i) => Math.abs(i.balance) > 0.009));
    return [...pick(ar, 'in'), ...pick(ap, 'out')].sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
  }, [ar, ap]);
  const sum = (dir, overdue) => rows.filter((r) => r.dir === dir && Boolean(r.overdue) === overdue).reduce((t, r) => t + r.balance, 0);

  return (
    <Panel title="Due this week" subtitle="Next 7 days, and anything already overdue">
      {!ar || !ap ? <Skeleton variant="rounded" height={220} /> : (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mb: 1.5 }}>
            {[['in', 'To collect', 'accent.15803d'], ['out', 'To pay', 'accent.b45309']].map(([dir, label, color]) => (
              <Box key={dir} sx={{ p: 1.25, borderRadius: 2, bgcolor: dir === 'in' ? 'tint.green' : 'tint.amber' }}>
                <Typography sx={{ fontSize: 11.5, fontWeight: 800, color, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</Typography>
                <Typography sx={{ fontSize: 18, fontWeight: 900, color: INK, fontVariantNumeric: 'tabular-nums' }}>{compact(sum(dir, false) + sum(dir, true))}</Typography>
                <Typography sx={{ fontSize: 11, color: sum(dir, true) > 0.5 ? 'accent.dc2626' : MUTED }}>
                  {sum(dir, true) > 0.5 ? `${compact(sum(dir, true))} already overdue` : 'None overdue'}
                </Typography>
              </Box>
            ))}
          </Box>
          {!rows.length ? <Typography sx={{ fontSize: 13, color: MUTED }}>Nothing falls due this week.</Typography> : (
            <Stack gap={0.25} sx={{ maxHeight: 230, overflowY: 'auto', pr: 0.5 }}>
              {rows.slice(0, 30).map((r) => (
                <Stack
                  key={`${r.dir}-${r._id}-${r.number}`} direction="row" alignItems="center" gap={1}
                  onClick={() => onOpen(r)}
                  sx={{ py: 0.6, px: 0.5, borderRadius: 1.5, cursor: 'pointer', '&:hover': { bgcolor: 'grey.100' } }}
                >
                  {r.dir === 'in' ? <InIcon sx={{ fontSize: 16, color: 'accent.15803d' }} /> : <OutIcon sx={{ fontSize: 16, color: 'accent.b45309' }} />}
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography noWrap sx={{ fontSize: 12.5, fontWeight: 700, color: INK }}>{r.party}</Typography>
                    <Typography noWrap sx={{ fontSize: 11, color: r.overdue ? 'accent.dc2626' : MUTED }}>
                      {r.number || 'Document'} · {r.overdue ? `${r.daysOverdue} day${r.daysOverdue === 1 ? '' : 's'} overdue` : `due ${dayLabel(r.dueDate)}`}
                    </Typography>
                  </Box>
                  <Typography sx={{ fontSize: 12.5, fontWeight: 800, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{compact(r.balance)}</Typography>
                </Stack>
              ))}
            </Stack>
          )}
        </>
      )}
    </Panel>
  );
};

const SEVERITY = {
  high: { color: 'accent.dc2626', bg: 'tint.red', Icon: AlertIcon },
  medium: { color: 'accent.b45309', bg: 'tint.amber', Icon: WarnIcon },
  ok: { color: 'accent.15803d', bg: 'tint.green', Icon: OkIcon }
};

/** Everything waiting on Finance, most urgent first; each row links to where it is fixed */
const NeedsAction = ({ actions, ar, ap, onGo }) => {
  const items = [];
  // Every posted voucher line of the company (or of each company, for All companies)
  const books = actions?.books;
  if (books && books.isBalanced === false) {
    const parts = [
      ...(books.companiesOutOfBalance || []).map((c) => `${c.companyName} off by ${full(c.difference)}`),
      (books.unbalancedEntries || []).length ? `${books.unbalancedEntries.length} voucher(s) with debits ≠ credits (${books.unbalancedEntries.slice(0, 3).map((e) => e.entryNumber).join(', ')})` : ''
    ].filter(Boolean);
    items.push({ sev: 'high', title: 'Books are out of balance', text: parts.join(' · ') || 'Debits and credits differ', path: '/finance/trial-balance' });
  }
  const pe = actions?.postingExceptions;
  if (pe?.count) {
    items.push({
      sev: 'high', title: `${pe.count} approved document${pe.count === 1 ? '' : 's'} not posted to Finance`,
      text: [pe.projectDocuments && `${pe.projectDocuments} IPC / client invoice${pe.projectDocuments === 1 ? '' : 's'}`, pe.storeIssues && `${pe.storeIssues} store issue${pe.storeIssues === 1 ? '' : 's'}`].filter(Boolean).join(' · ') + (pe.amount ? ` · ${full(pe.amount)}` : ''),
      path: '/finance/payables-hub'
    });
  }
  const arOver = ar?.totals?.over90 || 0;
  if (arOver > 0.5) items.push({ sev: 'high', title: 'Receivables over 90 days', text: `${full(arOver)} — chase or provide for it`, path: '/finance/aged-receivables' });
  const ba = actions?.billsAwaitingApproval;
  if (ba?.count) {
    items.push({ sev: ba.oldestDays > 7 ? 'high' : 'medium', title: `${ba.count} bill${ba.count === 1 ? '' : 's'} waiting for approval`, text: `${full(ba.amount)}${ba.oldestDays ? ` · oldest ${ba.oldestDays} day${ba.oldestDays === 1 ? '' : 's'}` : ''}`, path: '/finance/accounts-payable' });
  }
  const apOver = overdueOf(ap);
  if (apOver > 0.5) items.push({ sev: 'medium', title: 'Payables past due date', text: `${full(apOver)} across ${(ap.parties || []).filter((p) => p.balance - (p.current || 0) > 0.5).length} vendor(s)`, path: '/finance/aged-payables' });
  const arDue = overdueOf(ar) - arOver;
  if (arDue > 0.5) items.push({ sev: 'medium', title: 'Receivables past due date', text: `${full(arDue)} overdue up to 90 days`, path: '/finance/aged-receivables' });
  const dj = actions?.draftJournals;
  if (dj?.count) {
    items.push({ sev: 'medium', title: `${dj.count} journal${dj.count === 1 ? '' : 's'} / voucher${dj.count === 1 ? '' : 's'} still in draft`, text: `${full(dj.amount)} not yet in the ledger${dj.oldestDays ? ` · oldest ${dj.oldestDays} day${dj.oldestDays === 1 ? '' : 's'}` : ''}`, path: '/finance/journal-entries' });
  }
  // Each bank account in use needs a signed reconciliation up to last month-end
  const br = actions?.bankReconciliation;
  if (br?.notReconciled?.length) {
    const monthEnd = new Date(br.lastMonthEnd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const names = br.notReconciled.slice(0, 3).map((a) => a.name).join(', ');
    items.push({
      sev: 'medium',
      title: `${br.notReconciled.length} of ${br.bankAccounts} bank account${br.bankAccounts === 1 ? '' : 's'} not reconciled to ${monthEnd}`,
      text: `${names}${br.notReconciled.length > 3 ? ` and ${br.notReconciled.length - 3} more` : ''} · ${br.unclearedLines} line(s) up to month-end not cleared${br.neverReconciled ? ` · ${br.neverReconciled} never reconciled` : ''}${br.unmatchedLines ? ` · ${br.unmatchedLines} imported bank line(s) unmatched` : ''}`,
      path: '/finance/bank-reconciliation'
    });
  }

  const loading = !actions || !ar || !ap;
  return (
    <Panel
      title="Needs action"
      subtitle={loading ? 'Checking…' : items.length ? `${items.length} item${items.length === 1 ? '' : 's'}, most urgent first` : 'All clear'}
    >
      {loading ? <Skeleton variant="rounded" height={220} /> : !items.length ? (
        <Stack direction="row" alignItems="center" gap={1.25} sx={{ p: 2, borderRadius: 2, bgcolor: SEVERITY.ok.bg }}>
          <OkIcon sx={{ color: SEVERITY.ok.color }} />
          <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: SEVERITY.ok.color }}>Nothing is waiting on Finance right now.</Typography>
        </Stack>
      ) : (
        <Stack gap={1}>
          {items.map((it) => {
            const s = SEVERITY[it.sev];
            return (
              <Stack
                key={it.title} direction="row" alignItems="center" gap={1.25} onClick={() => onGo(it.path)}
                sx={{ p: 1.25, borderRadius: 2, bgcolor: s.bg, cursor: 'pointer', border: '1px solid transparent', transition: 'all .15s', '&:hover': { borderColor: s.color } }}
              >
                <s.Icon sx={{ color: s.color, fontSize: 20 }} />
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 800, color: INK }}>{it.title}</Typography>
                  <Typography sx={{ fontSize: 12, color: MUTED }}>{it.text}</Typography>
                </Box>
                <GoIcon sx={{ fontSize: 16, color: s.color }} />
              </Stack>
            );
          })}
        </Stack>
      )}
    </Panel>
  );
};

/** Fees owed in the school or college system that are not in the books yet. */
const OutsideFees = ({ label, fees, onOpen }) => (fees?.total > 0 ? (
  <Box
    onClick={onOpen}
    sx={{ cursor: 'pointer', border: `1px solid ${LINE}`, borderRadius: 2, px: 1.25, py: 1, mb: 1.5, '&:hover': { bgcolor: 'grey.100' } }}
  >
    <Stack direction="row" justifyContent="space-between" gap={1}>
      <Typography sx={{ fontSize: 13, fontWeight: 700, color: INK }}>{label}</Typography>
      <Typography sx={{ fontSize: 13, fontWeight: 800, color: INK, whiteSpace: 'nowrap' }}>{full(fees.total)}</Typography>
    </Stack>
    <Typography sx={{ fontSize: 11, color: MUTED }}>
      {fees.students} student{fees.students === 1 ? '' : 's'} · not in the books yet, so not in the figures below
    </Typography>
  </Box>
) : null);

/**
 * Collections & payments (ageing, top customers / vendors, due this week) and the Needs action
 * list. ar / ap are the ageing reports the dashboard already loads; onActions gets the actions (books balance,
 * bank reconciliation, …) for the dashboard header.
 */
export default function FinanceWorkQueue({ ar, ap, schoolFees, collegeFees, reloadKey, onActions }) {
  const navigate = useNavigate();
  const [actions, setActions] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/finance/dashboard/actions');
      setActions(res.data?.data || {});
      onActions?.(res.data?.data || null);
    } catch {
      setActions({});
      onActions?.(null);
    }
  }, [onActions]);
  useEffect(() => { load(); }, [load, reloadKey]);

  return (
    <Box sx={{ mb: 3 }}>
      <Typography sx={{ fontWeight: 800, color: INK, fontSize: 17 }}>Collections & payments</Typography>
      <Typography sx={{ fontSize: 12.5, color: MUTED, mb: 2 }}>Who owes us, who we owe, and what needs doing</Typography>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)', xl: 'repeat(4, 1fr)' } }}>
        <PartyPanel
          title="Receivables" subtitle="customers owing" aging={ar} color="#15803d" emptyText="No customer owes anything."
          onOpen={() => navigate('/finance/aged-receivables')} onAll={() => navigate('/finance/aged-receivables')}
          extra={(
            <>
              <OutsideFees label="School fees" fees={schoolFees} onOpen={() => navigate('/finance/school-receivables')} />
              <OutsideFees label="College fees" fees={collegeFees} onOpen={() => navigate('/finance/college-receivables')} />
            </>
          )}
        />
        <PartyPanel
          title="Payables" subtitle="vendors to pay" aging={ap} color="#b45309" emptyText="Nothing owed to vendors."
          onOpen={() => navigate('/finance/aged-payables')} onAll={() => navigate('/finance/aged-payables')}
        />
        <DueThisWeek ar={ar} ap={ap} onOpen={(r) => navigate(r.dir === 'in' ? '/finance/aged-receivables' : '/finance/aged-payables')} />
        <NeedsAction actions={actions} ar={ar} ap={ap} onGo={(p) => navigate(p)} />
      </Box>
    </Box>
  );
}
