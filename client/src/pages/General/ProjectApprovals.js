import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, IconButton, Paper, Skeleton, Stack, Tab, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Tabs, Tooltip, Typography
} from '@mui/material';
import {
  AssignmentTurnedIn as InspectionIcon,
  AccountBalanceWallet as BudgetIcon,
  HowToReg as MineIcon,
  FactCheck as CheckRequestIcon,
  Handshake as SubletIcon,
  OpenInNew as OpenIcon,
  Payments as PayIcon,
  Receipt as InvoiceIcon,
  Timer as TimerIcon,
  Refresh as RefreshIcon
} from '@mui/icons-material';
import dayjs from 'dayjs';
import { getApprovalsInbox, getInspectionReports } from '../../services/projectManagementService';
import api from '../../services/api';
import BudgetApprovalDialog from '../../components/ProjectManagement/BudgetApprovalDialog';
import IpcReviewDialog from '../../components/ProjectManagement/IpcReviewDialog';
import IpcApproverActions from '../../components/ProjectManagement/IpcApproverActions';
import InspectionReportDialog from '../../components/ProjectManagement/InspectionReportDialog';

const fmt = (v) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(v || 0);
const fmtDate = (d) => (d ? dayjs(d).format('DD MMM YYYY') : '—');

/** Each queue = one kind of decision; `tab` is the project tab where the action is taken. */
const QUEUES = [
  {
    key: 'contractsToActivate',
    label: 'Contracts to activate',
    icon: <SubletIcon fontSize="small" />,
    tab: 'sublet-contracts',
    action: 'Review & activate',
    empty: 'No draft sublet contracts waiting.',
    columns: [
      ['Contract', (r) => <><strong>{r.contractNumber}</strong><Typography variant="caption" display="block" color="text.secondary">{r.title}</Typography></>],
      ['Type', (r) => <Chip size="small" variant="outlined" label={r.contractType === 'Slab' ? 'Slab wise' : 'BOQ wise'} />],
      ['Value', (r) => fmt(r.totalAmount), 'right'],
      ['Last updated', (r) => fmtDate(r.updatedAt)]
    ]
  },
  {
    key: 'checkRequestsToVerify',
    label: 'Awaiting inspection',
    icon: <CheckRequestIcon fontSize="small" />,
    tab: 'check-requests',
    action: 'Create inspection report',
    empty: 'Every submitted check request has an inspection report.',
    columns: [
      ['Check request', (r) => <><strong>{r.checkRequestNumber}</strong><Typography variant="caption" display="block" color="text.secondary">{r.title}</Typography></>],
      ['Claimed', (r) => fmt(r.claimedTotal), 'right'],
      ['Submitted', (r) => fmtDate(r.submittedAt || r.updatedAt)]
    ]
  },
  {
    key: 'checkRequestsReadyForIpc',
    label: 'Ready for IPC',
    icon: <InvoiceIcon fontSize="small" />,
    tab: 'invoices',
    action: 'Raise IPC',
    empty: 'No verified work waiting to be billed.',
    columns: [
      ['Check request', (r) => <><strong>{r.checkRequestNumber}</strong><Typography variant="caption" display="block" color="text.secondary">{r.title}</Typography></>],
      ['Billable', (r) => fmt(r.billableAmount), 'right'],
      ['Verified', (r) => fmtDate(r.verifiedAt || r.updatedAt)]
    ]
  },
  {
    key: 'ipcsToSubmit',
    label: 'IPCs to submit / revise',
    icon: <PayIcon fontSize="small" />,
    tab: 'invoices',
    action: 'Open IPC',
    empty: 'No draft or rejected IPCs waiting on the project team.',
    columns: [
      ['IPC', (r) => <><strong>{r.invoiceNumber || `IPC #${r.ipcNumber}`}</strong><Typography variant="caption" display="block" color="text.secondary">IPC #{r.ipcNumber}</Typography></>],
      ['Stage', (r) => (r.approvalStatus === 'Rejected'
        ? <Chip size="small" color="error" label="Rejected — revise & resubmit" />
        : <Chip size="small" label="Draft — submit" />)],
      ['Net payable', (r) => fmt(r.netPayableAmount || r.invoiceAmount), 'right'],
      ['Reason', (r) => (
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 260 }} noWrap title={r.rejection?.comments}>
          {r.rejection?.comments || '—'}
        </Typography>
      )]
    ]
  }
];

const projectLabel = (p) => {
  if (!p) return '—';
  const main = p.parentProject?.name;
  return (
    <>
      <Typography variant="body2" fontWeight={600}>{p.name}</Typography>
      {main && <Typography variant="caption" color="text.secondary">{main}</Typography>}
    </>
  );
};

/** "Waiting for me" table: one row per document the signed-in user has to decide */
const MineTable = ({ title, icon, rows, columns, action, onOpen }) => (
  <Box sx={{ mb: 2.5 }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 1 }}>
      {icon}
      <Typography variant="subtitle2" fontWeight={700}>{title} · {rows.length}</Typography>
    </Stack>
    <TableContainer component={Paper} variant="outlined">
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Project</TableCell>
            {columns.map(([label, , align]) => <TableCell key={label} align={align || 'left'}>{label}</TableCell>)}
            <TableCell align="right" />
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row._id} hover sx={{ cursor: 'pointer' }} onClick={() => onOpen(row)}>
              <TableCell>{projectLabel(row.project)}</TableCell>
              {columns.map(([label, render, align]) => <TableCell key={label} align={align || 'left'}>{render(row)}</TableCell>)}
              <TableCell align="right">
                <Button
                  size="small" variant="contained" disableElevation
                  onClick={(e) => { e.stopPropagation(); onOpen(row); }}
                  sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}
                >
                  {action}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  </Box>
);

const mineCount = (d) => (d?.budgetsToApprove || []).length + (d?.ipcsToApprove || []).length + (d?.inspectionsToSign || []).length;

/**
 * Project Management approvals.
 * "Waiting for me": budgets, IPCs and inspection reports the signed-in user approves / signs, acted on right here.
 * The other tabs: the team pipeline across all projects, opened in their project.
 */
export default function ProjectApprovals() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState('mine');
  const [budgetId, setBudgetId] = useState(null);
  const [ipcId, setIpcId] = useState(null);
  const [inspection, setInspection] = useState(null); // { projectId, report, context }
  const [openingInspection, setOpeningInspection] = useState(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const res = await getApprovalsInbox();
      const next = res.data?.data || {};
      setData(next);
      // Nothing waiting for me: land on the first team queue that has something in it
      setTab((cur) => {
        if (cur !== 'mine' || mineCount(next)) return cur;
        const firstBusy = QUEUES.find((q) => (next[q.key] || []).length);
        return firstBusy ? firstBusy.key : cur;
      });
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load approvals');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const mineView = tab === 'mine';
  const deskView = tab === 'desk';
  const queue = QUEUES.find((q) => q.key === tab) || QUEUES[0];
  const rows = data?.[queue.key] || [];
  const myBudgets = data?.budgetsToApprove || [];
  const myIpcs = data?.ipcsToApprove || [];
  const myInspections = data?.inspectionsToSign || [];

  // Desk time: average days IPCs spend at each desk + what is waiting now
  const [desk, setDesk] = useState(null);
  useEffect(() => {
    if (!deskView || desk) return;
    api.get('/project-management/ipcs/desk-report').then((res) => setDesk(res.data?.data || null)).catch(() => setDesk({ desks: [], waiting: [] }));
  }, [deskView, desk]);
  const openRow = (row) => {
    const pid = row.project?._id;
    if (!pid) return;
    navigate(queue.link ? queue.link(row) : `/general/project-management/${pid}?tab=${queue.tab}`);
  };

  const onBudgetError = useCallback((msg) => setError(msg), []);

  /** Loads the full inspection report (items, inspectors, evidence) and opens it for signing */
  const openInspection = async (row) => {
    const pid = row.project?._id;
    if (!pid) return;
    try {
      setOpeningInspection(row._id);
      const res = await getInspectionReports(pid);
      const report = (res.data?.data || []).find((r) => String(r._id) === String(row._id));
      if (!report) { setError('This inspection report is no longer open'); load(); return; }
      const p = row.project;
      setInspection({
        projectId: pid,
        report,
        context: {
          mainProject: p.parentProject?.name || '—',
          subProject: p.name,
          sector: [p.sector, p.society || p.parentProject?.society].filter(Boolean).join(' · ') || p.parentProject?.sector || '—',
          contractLabel: row.contractLabel || ''
        }
      });
    } catch (err) {
      setError(err.response?.data?.message || 'Could not open the inspection report');
    } finally {
      setOpeningInspection(null);
    }
  };

  const tabLabel = (label, count, color = 'warning') => (
    <Stack direction="row" alignItems="center" gap={1.5}>
      <span>{label}</span>
      {!loading && count > 0 && <Chip size="small" color={color} label={count} sx={{ height: 20, fontWeight: 700 }} />}
    </Stack>
  );

  return (
    <Box sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={2} sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>Approvals</Typography>
          <Typography variant="body2" color="text.secondary">
            "Waiting for me" holds the budgets, IPCs and inspection reports you approve or sign. The other tabs show what is waiting on the project team across all projects.
          </Typography>
        </Box>
        <Tooltip title="Refresh">
          <span>
            <IconButton onClick={load} disabled={loading}><RefreshIcon /></IconButton>
          </span>
        </Tooltip>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setNotice('')}>{notice}</Alert>}

      <Paper variant="outlined" sx={{ borderRadius: 2 }}>
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          variant="scrollable"
          scrollButtons="auto"
          sx={{ borderBottom: 1, borderColor: 'divider', px: 1 }}
        >
          <Tab
            value="mine"
            icon={<MineIcon fontSize="small" />}
            iconPosition="start"
            sx={{ textTransform: 'none', minHeight: 52, fontWeight: 700 }}
            label={tabLabel('Waiting for me', mineCount(data), 'error')}
          />
          {QUEUES.map((q) => (
            <Tab
              key={q.key}
              value={q.key}
              icon={q.icon}
              iconPosition="start"
              sx={{ textTransform: 'none', minHeight: 52 }}
              label={tabLabel(q.label, (data?.[q.key] || []).length)}
            />
          ))}
          <Tab value="desk" icon={<TimerIcon fontSize="small" />} iconPosition="start" sx={{ textTransform: 'none', minHeight: 52 }} label="IPC desk time" />
        </Tabs>

        {mineView ? (
          loading && !data ? (
            <Box sx={{ p: 2 }}><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></Box>
          ) : !mineCount(data) ? (
            <Box sx={{ p: 5, textAlign: 'center' }}>
              <Typography color="text.secondary">Nothing is waiting for your approval or signature.</Typography>
            </Box>
          ) : (
            <Box sx={{ p: 2 }}>
              {myBudgets.length > 0 && (
                <MineTable
                  title="Budgets to approve"
                  icon={<BudgetIcon fontSize="small" color="action" />}
                  rows={myBudgets.map((b) => ({ ...b, project: { _id: b._id, name: b.name } }))}
                  action="Review & approve"
                  onOpen={(r) => setBudgetId(r._id)}
                  columns={[
                    ['Document', (r) => <><strong>{r.documentNo}</strong><Typography variant="caption" display="block" color="text.secondary">{[r.projectType, r.location].filter(Boolean).join(' · ')}</Typography></>],
                    ['Budget', (r) => (
                      <>
                        {fmt((Number(r.amount) || 0) + (Number(r.utilized) || 0))}
                        {Number(r.utilized) > 0 && <Typography variant="caption" display="block" color="text.secondary">{fmt(r.utilized)} utilized + {fmt(r.amount)} remaining</Typography>}
                      </>
                    ), 'right'],
                    ['Sent', (r) => fmtDate(r.submittedAt)]
                  ]}
                />
              )}
              {myIpcs.length > 0 && (
                <MineTable
                  title="IPCs to approve"
                  icon={<PayIcon fontSize="small" color="action" />}
                  rows={myIpcs}
                  action="Review & sign"
                  onOpen={(r) => setIpcId(r._id)}
                  columns={[
                    ['IPC', (r) => <><strong>{r.invoiceNumber}</strong><Typography variant="caption" display="block" color="text.secondary">IPC #{r.ipcNumber}{r.givenBeforeTovus ? ' · Advance given before Tovus' : r.ipcKind && r.ipcKind !== 'Work' ? ` · ${r.ipcKind}` : ''}</Typography></>],
                    ['Subcontractor', (r) => r.contractor?.name || '—'],
                    ['Initiator', (r) => [r.createdBy?.firstName, r.createdBy?.lastName].filter(Boolean).join(' ') || '—'],
                    ['Net payable', (r) => fmt(r.netPayableAmount || r.invoiceAmount), 'right'],
                    ['Sent', (r) => fmtDate(r.submittedAt)]
                  ]}
                />
              )}
              {myInspections.length > 0 && (
                <MineTable
                  title="Inspection reports to sign"
                  icon={<InspectionIcon fontSize="small" color="action" />}
                  rows={myInspections}
                  action="Review & sign"
                  onOpen={(r) => { if (!openingInspection) openInspection(r); }}
                  columns={[
                    ['Inspection', (r) => <><strong>{r.reportNumber}</strong><Typography variant="caption" display="block" color="text.secondary">{r.checkRequest?.checkRequestNumber} — {r.checkRequest?.title}</Typography></>],
                    ['Subcontractor', (r) => r.contractor?.name || '—'],
                    ['Signed', (r) => `${r.signed} of ${r.total}`],
                    ['Value', (r) => fmt(r.inspectedTotal), 'right'],
                    ['Inspection date', (r) => fmtDate(r.inspectionDate)]
                  ]}
                />
              )}
            </Box>
          )
        ) : deskView ? (
          !desk ? <Box sx={{ p: 2 }}><Skeleton height={160} /></Box> : (
            <Box sx={{ p: 2 }}>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Last {desk.sinceDays} days. Desks are reminded daily once an IPC waits more than {desk.reminderDays} days.
              </Typography>
              <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
                <Table size="small">
                  <TableHead><TableRow>
                    <TableCell>Desk</TableCell>
                    <TableCell align="right">Average days</TableCell>
                    <TableCell align="right">Longest</TableCell>
                    <TableCell align="right">Handled</TableCell>
                    <TableCell align="right">Waiting now</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {desk.desks.map((d) => (
                      <TableRow key={d.status}>
                        <TableCell>{d.label}</TableCell>
                        <TableCell align="right" sx={{ color: d.averageDays > desk.reminderDays ? 'error.main' : undefined, fontWeight: 600 }}>
                          {d.averageDays ?? '—'}
                        </TableCell>
                        <TableCell align="right">{d.maxDays ?? '—'}</TableCell>
                        <TableCell align="right">{d.completedVisits}</TableCell>
                        <TableCell align="right">{d.waitingNow || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1 }}>Waiting now</Typography>
              <TableContainer component={Paper} variant="outlined">
                <Table size="small">
                  <TableHead><TableRow>
                    <TableCell>IPC</TableCell><TableCell>Project</TableCell><TableCell>Subcontractor</TableCell>
                    <TableCell>With</TableCell><TableCell align="right">Days</TableCell><TableCell align="right">Net</TableCell>
                  </TableRow></TableHead>
                  <TableBody>
                    {desk.waiting.map((w) => (
                      <TableRow key={w._id} hover sx={{ cursor: 'pointer' }}
                        onClick={() => w.project?._id && navigate(`/general/project-management/${w.project._id}?tab=invoices`)}>
                        <TableCell>#{w.ipcNumber} {w.invoiceNumber}{w.ipcKind !== 'Work' ? ` · ${w.ipcKind}` : ''}</TableCell>
                        <TableCell>{[w.project?.parentProject?.name, w.project?.name].filter(Boolean).join(' / ')}</TableCell>
                        <TableCell>{w.contractor || '—'}</TableCell>
                        <TableCell>{w.desk}</TableCell>
                        <TableCell align="right">
                          <Chip size="small" label={w.daysWaiting} color={w.daysWaiting > desk.reminderDays ? 'error' : 'default'} />
                        </TableCell>
                        <TableCell align="right">{fmt(w.netPayableAmount)}</TableCell>
                      </TableRow>
                    ))}
                    {!desk.waiting.length && <TableRow><TableCell colSpan={6} align="center"><Typography color="text.secondary" py={2}>Nothing waiting</Typography></TableCell></TableRow>}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          )
        ) : loading ? (
          <Box sx={{ p: 2 }}><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></Box>
        ) : !rows.length ? (
          <Box sx={{ p: 5, textAlign: 'center' }}>
            <Typography color="text.secondary">{queue.empty}</Typography>
          </Box>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Project</TableCell>
                  <TableCell>Subcontractor</TableCell>
                  {queue.columns.map(([label, , align]) => (
                    <TableCell key={label} align={align || 'left'}>{label}</TableCell>
                  ))}
                  <TableCell align="right" />
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row._id} hover sx={{ cursor: 'pointer' }} onClick={() => openRow(row)}>
                    <TableCell>{projectLabel(row.project)}</TableCell>
                    <TableCell>{row.contractor?.name || '—'}</TableCell>
                    {queue.columns.map(([label, render, align]) => (
                      <TableCell key={label} align={align || 'left'}>{render(row)}</TableCell>
                    ))}
                    <TableCell align="right">
                      <Button
                        size="small"
                        variant="outlined"
                        endIcon={<OpenIcon fontSize="small" />}
                        onClick={(e) => { e.stopPropagation(); openRow(row); }}
                        sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}
                      >
                        {queue.action}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      <BudgetApprovalDialog
        projectId={budgetId}
        onClose={() => setBudgetId(null)}
        onDone={(msg) => { setBudgetId(null); if (msg) setNotice(msg); load(); }}
        onError={onBudgetError}
      />

      <IpcReviewDialog
        open={Boolean(ipcId)}
        ipcId={ipcId}
        onClose={() => setIpcId(null)}
        actions={(ipc) => (ipc.approvalStatus === 'Pending Approver'
          ? <IpcApproverActions ipc={ipc} onDone={(msg) => { setIpcId(null); if (msg) setNotice(msg); load(); }} />
          : null)}
      />

      <InspectionReportDialog
        open={Boolean(inspection)}
        onClose={() => setInspection(null)}
        projectId={inspection?.projectId}
        report={inspection?.report}
        context={inspection?.context}
        onChanged={async (message) => {
          setInspection(null);
          if (message) setNotice(message);
          await load();
        }}
      />
    </Box>
  );
}
