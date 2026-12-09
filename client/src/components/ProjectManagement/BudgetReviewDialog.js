import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Dialog, Skeleton, Stack, Typography } from '@mui/material';
import { Print as PrintIcon } from '@mui/icons-material';
import { getBudgetRequest } from '../../services/projectManagementService';
import { BudgetDocumentFrame } from './ProjectBudgetPanel';
import { budgetDocFromView, printBudgetDocument } from './budgetApprovalDocument';
import { fmt } from './mainProjectUi';

const LINE = 'var(--sgc-line, #e2e8f0)';
const MUTED = 'var(--sgc-muted, #64748b)';

/**
 * Read-only Main Project budget document, opened from Pre-Audit. Audit approves, forwards or returns it
 * with the queue's own buttons.
 */
export default function BudgetReviewDialog({ projectId, onClose }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setView(null);
    setError('');
    if (!projectId) return;
    getBudgetRequest(projectId)
      .then((res) => setView(res.data?.data || null))
      .catch((e) => setError(e.response?.data?.message || 'Could not open the budget'));
  }, [projectId]);

  return (
    <Dialog open={Boolean(projectId)} onClose={onClose} maxWidth="md" fullWidth PaperProps={{ sx: { height: '94vh' } }}>
      <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap" sx={{ px: 2.5, py: 1.5, borderBottom: `1px solid ${LINE}` }}>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography fontWeight={800} noWrap>{view?.project?.name || 'Project budget'}</Typography>
          {view && (
            <Typography variant="caption" sx={{ color: MUTED }}>
              {view.documentNo} · {fmt((Number(view.amount) || 0) + (Number(view.utilizedAmount) || 0))}
              {view.currentApprover ? ` · with ${view.currentApprover.role}` : ''}
            </Typography>
          )}
        </Box>
        {view && <Button size="small" startIcon={<PrintIcon />} onClick={() => printBudgetDocument(budgetDocFromView(view))}>Print</Button>}
        <Button size="small" onClick={onClose}>Close</Button>
      </Stack>
      <Box sx={{ flex: 1, overflowY: 'auto', bgcolor: '#eceef1' }}>
        {error && <Alert severity="error" sx={{ m: 2 }}>{error}</Alert>}
        {view ? <BudgetDocumentFrame doc={budgetDocFromView(view)} /> : !error && <Box sx={{ p: 4 }}><Skeleton height={400} /></Box>}
      </Box>
    </Dialog>
  );
}
