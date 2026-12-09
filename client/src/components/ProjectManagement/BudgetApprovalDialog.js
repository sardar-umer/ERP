import React, { useEffect, useState } from 'react';
import { Box, Button, Dialog, Skeleton, Stack, Typography } from '@mui/material';
import { Print as PrintIcon } from '@mui/icons-material';
import { getBudgetRequest } from '../../services/projectManagementService';
import { BudgetApprovalActions, BudgetDocumentFrame } from './ProjectBudgetPanel';
import { budgetDocFromView, printBudgetDocument } from './budgetApprovalDocument';
import { fmt } from './mainProjectUi';

const MUTED = 'var(--sgc-muted, #64748b)';
const LINE = 'var(--sgc-line, #e2e8f0)';

/**
 * A Main Project's budget document with Approve / Return for the signed-in approver.
 * Used on Budget Approvals and on the Project Management Approvals inbox.
 * `onDone(message)` runs after an approve / return; `onError(message)` on any failure.
 */
export default function BudgetApprovalDialog({ projectId, onClose, onDone, onError }) {
  const [view, setView] = useState(null);

  useEffect(() => {
    setView(null);
    if (!projectId) return;
    getBudgetRequest(projectId)
      .then((res) => setView(res.data?.data || null))
      .catch((e) => onError?.(e.response?.data?.message || 'Could not open the budget'));
  }, [projectId, onError]);

  return (
    <Dialog open={Boolean(projectId)} onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { height: '94vh' } }}>
      <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap" sx={{ px: 2.5, py: 1.5, borderBottom: `1px solid ${LINE}` }}>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography fontWeight={800} noWrap>{view?.project?.name || 'Loading…'}</Typography>
          {view && <Typography variant="caption" sx={{ color: MUTED }}>{view.documentNo} · {fmt((Number(view.amount) || 0) + (Number(view.utilizedAmount) || 0))}{view.currentApprover ? ` · waiting for ${view.currentApprover.name}` : ''}</Typography>}
        </Box>
        {view && (
          <BudgetApprovalActions
            projectId={projectId} view={view}
            onDone={(msg, next) => { if (next) setView(next); onDone?.(msg); }}
            onError={onError}
          />
        )}
        {view && <Button size="small" startIcon={<PrintIcon />} onClick={() => printBudgetDocument(budgetDocFromView(view))}>Print</Button>}
        <Button size="small" onClick={onClose}>Close</Button>
      </Stack>
      <Box sx={{ flex: 1, overflowY: 'auto', bgcolor: '#eceef1' }}>
        {view ? <BudgetDocumentFrame doc={budgetDocFromView(view)} /> : <Box sx={{ p: 4 }}><Skeleton height={400} /></Box>}
      </Box>
    </Dialog>
  );
}
