import React from 'react';
import { Alert, Box, Chip, Paper, Stack, Step, StepLabel, Stepper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import dayjs from 'dayjs';
import { AUDIT_RED_TEXT_SX } from '../Audit/auditRedBoxStyles';

/** Desks an IPC passes through, in order (same chain as Cash Approvals) */
export const IPC_STAGES = [
  { status: 'Draft', label: 'Project team' },
  { status: 'Pending Approver', label: 'Approver' },
  { status: 'Pending Audit', label: 'Pre-Audit' },
  { status: 'Forwarded to Audit Director', label: 'Audit Director' },
  { status: 'Send to CEO Office', label: 'CEO Secretariat (PS)' },
  { status: 'Forwarded to CEO', label: 'CEO' },
  { status: 'Approved', label: 'Finance' }
];

/** An advance given before Tovus is only a record: its approver signs and it is done */
const RECORD_STAGES = [...IPC_STAGES.slice(0, 2), { status: 'Approved', label: 'Recorded' }];

/** Client invoices, and IPCs submitted before the approver step existed, have no Approver desk */
export const ipcStagesFor = (inv) => (inv?.givenBeforeTovus ? RECORD_STAGES : inv?.approver || (inv?.invoiceType !== 'Client_Invoice' && (inv?.approvalStatus || 'Draft') === 'Draft')
  ? IPC_STAGES
  : IPC_STAGES.filter((s) => s.status !== 'Pending Approver'));

export const IPC_APPROVAL_COLOR = {
  Draft: 'default',
  'Pending Approver': 'warning',
  'Pending Audit': 'warning',
  'Forwarded to Audit Director': 'warning',
  'Send to CEO Office': 'info',
  'Forwarded to CEO': 'info',
  Rejected: 'error',
  Approved: 'success'
};

const person = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');

/** Short human label for where the IPC is now */
export const ipcStageText = (inv) => {
  const st = inv?.approvalStatus || 'Draft';
  if (st === 'Rejected') {
    const from = IPC_STAGES.find((s) => s.status === inv.returnedFromStatus)?.label;
    return `Rejected${from ? ` by ${from}` : ''}`;
  }
  if (st === 'Approved' && inv.givenBeforeTovus) return 'Approved · given before Tovus, no payment';
  if (st === 'Approved') {
    const ref = inv.invoiceType === 'Client_Invoice' ? inv.financeArNumber : inv.financeBillNumber;
    return ref ? `Approved · in Finance (${ref})` : 'Approved · Finance posting pending';
  }
  if (st === 'Pending Audit' && inv.preAuditInitialApprovedAt) return 'Pre-Audit approved · to forward';
  if (st === 'Pending Approver' && person(inv.approver)) return `With Approver · ${person(inv.approver)}`;
  return IPC_STAGES.find((s) => s.status === st)?.label ? `With ${IPC_STAGES.find((s) => s.status === st).label}` : st;
};

/** Stage stepper + history + observations + Finance hand-off for one IPC. */
export default function IpcApprovalTrail({ ipc }) {
  if (!ipc) return null;
  const st = ipc.approvalStatus || 'Draft';
  const stages = ipcStagesFor(ipc);
  const rejectedAt = st === 'Rejected' ? stages.findIndex((s) => s.status === ipc.returnedFromStatus) : -1;
  const activeIdx = st === 'Rejected' ? rejectedAt : stages.findIndex((s) => s.status === st);
  const history = [...(ipc.workflowHistory || [])].reverse();

  return (
    <Box>
      <Stepper activeStep={st === 'Approved' ? stages.length : Math.max(0, activeIdx)} alternativeLabel sx={{ mb: 2 }}>
        {stages.map((s, idx) => (
          <Step key={s.status} completed={st === 'Approved' || (activeIdx > idx && st !== 'Rejected') || (st === 'Rejected' && idx < rejectedAt)}>
            <StepLabel error={st === 'Rejected' && idx === rejectedAt}>
              {s.label}
              {s.status === 'Pending Approver' && person(ipc.approver) && (
                <Typography variant="caption" color="text.secondary" display="block">{person(ipc.approver)}</Typography>
              )}
            </StepLabel>
          </Step>
        ))}
      </Stepper>

      {st === 'Rejected' && ipc.rejection?.comments && (
        <Alert severity="error" sx={{ mb: 1.5 }}>
          <strong>Rejected by {IPC_STAGES.find((s) => s.status === ipc.returnedFromStatus)?.label || 'approver'}</strong>
          {person(ipc.rejection.by) ? ` (${person(ipc.rejection.by)})` : ''}
          {ipc.rejection.at ? ` on ${dayjs(ipc.rejection.at).format('DD MMM YYYY')}` : ''}: {ipc.rejection.comments}
          <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
            Revise the IPC if needed, then resubmit with your response — it goes straight back to that desk.
          </Typography>
        </Alert>
      )}

      {st === 'Approved' && ipc.givenBeforeTovus && (
        <Alert severity="success" sx={{ mb: 1.5 }}>
          This advance was given before Tovus. It is recorded so that IPCs can deduct it; Finance does not pay it.
        </Alert>
      )}
      {st === 'Approved' && !ipc.givenBeforeTovus && (() => {
        const isClient = ipc.invoiceType === 'Client_Invoice';
        const posted = isClient ? ipc.financeArId : ipc.financeApBillId;
        return (
          <Alert severity={posted ? 'success' : 'warning'} sx={{ mb: 1.5 }}>
            {posted
              ? isClient
                ? <>Posted to Finance as Accounts Receivable invoice <strong>{ipc.financeArNumber}</strong>{ipc.financePostedAt ? ` on ${dayjs(ipc.financePostedAt).format('DD MMM YYYY')}` : ''}. Finance records the client's receipts against it.</>
                : <>Posted to Finance as Accounts Payable bill <strong>{ipc.financeBillNumber}</strong>{ipc.financePostedAt ? ` on ${dayjs(ipc.financePostedAt).format('DD MMM YYYY')}` : ''}. Finance pays it through its normal payment process.</>
              : <>CEO approved, but posting to Finance needs attention: {ipc.financePostingError || 'pending'}</>}
          </Alert>
        );
      })()}

      {(ipc.observations || []).length > 0 && (
        <Box sx={{ mb: 1.5 }}>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>Observations</Typography>
          <Stack spacing={0.75}>
            {ipc.observations.map((o, idx) => (
              <Paper key={idx} variant="outlined" sx={{ p: 1, borderRadius: 1.5 }}>
                <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
                  <Chip size="small" label={o.severity} color={{ critical: 'error', high: 'error', medium: 'warning', low: 'default' }[o.severity] || 'default'} />
                  <Typography variant="caption" color="text.secondary">{o.stage}{person(o.addedBy) ? ` · ${person(o.addedBy)}` : ''}</Typography>
                  {o.resolved && <Chip size="small" variant="outlined" color="success" label="Answered" />}
                </Stack>
                <Typography variant="body2" sx={{ mt: 0.5, ...AUDIT_RED_TEXT_SX }}>{o.observation}</Typography>
                {o.initiatorResponse && (
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                    Response: {o.initiatorResponse}
                  </Typography>
                )}
              </Paper>
            ))}
          </Stack>
        </Box>
      )}

      {history.length > 0 && (
        <Box>
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 0.5 }}>Approval history</Typography>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ '& th, & td': { border: '1px solid', borderColor: 'divider', verticalAlign: 'top' }, '& th': { fontWeight: 700, bgcolor: 'grey.100', whiteSpace: 'nowrap' } }}>
              <TableHead><TableRow><TableCell>Date &amp; Time</TableCell><TableCell>Desk</TableCell><TableCell>By</TableCell><TableCell>Action</TableCell><TableCell>Comments</TableCell></TableRow></TableHead>
              <TableBody>
                {history.map((h, idx) => (
                  <TableRow key={idx}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{dayjs(h.changedAt).format('DD MMM YYYY, hh:mm A')}</TableCell>
                    <TableCell>{h.module || '—'}</TableCell>
                    <TableCell>{person(h.changedBy) || '—'}</TableCell>
                    <TableCell>{h.fromStatus === h.toStatus ? h.toStatus : `${h.fromStatus} → ${h.toStatus}`}</TableCell>
                    <TableCell>{h.comments || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </Box>
      )}
    </Box>
  );
}
