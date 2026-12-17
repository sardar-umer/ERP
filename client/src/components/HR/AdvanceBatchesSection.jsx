import React, { useCallback, useEffect, useState } from 'react';
import { Box, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import api from '../../services/authService';
import MonthlyPayrollApprovalSection from './MonthlyPayrollApprovalSection';

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');

/**
 * Advance salary batches of one month (ADV-2026-12-01, -02, …). Each batch has its own approval
 * (Deputy Manager Payroll HR → GM HR) that moves only its own payrolls; the month's approval above never touches them.
 */
// batchId: show only that batch (its own row on the payroll page)
const AdvanceBatchesSection = ({ month, year, batchId = null, onChanged }) => {
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/payroll/advance-batches', { params: { month, year } });
      const list = res.data?.data || [];
      setBatches(batchId ? list.filter((b) => String(b._id) === String(batchId)) : list);
    } catch {
      setBatches([]);
    } finally {
      setLoading(false);
    }
  }, [month, year, batchId]);

  useEffect(() => { load(); }, [load]);

  if (loading && !batches.length) {
    return <Box sx={{ py: 1 }}><CircularProgress size={20} /></Box>;
  }
  if (!batches.length) return null;

  return (
    <Box sx={{ mb: 2 }}>
      {!batchId && (
        <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>
          Advance salary batches ({batches.length})
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
        {batchId
          ? 'This advance batch is approved on its own and goes to Finance separately from the month payroll and other batches.'
          : 'Each batch is approved on its own and goes to Finance separately. The month approval above does not include them.'}
      </Typography>
      {batches.map((b) => (
        <Box key={b._id} sx={{ mb: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.5 }}>
            <Chip size="small" color="secondary" label={b.batchNumber} />
            <Typography variant="body2">
              {b.payrollCount} employee(s) · Advance Rs {fmt(b.advanceTotal)} · Held Rs {fmt(b.heldTotal)}
              {b.reason ? ` · ${b.reason}` : ''}
            </Typography>
            {Object.entries(b.statusCounts || {}).map(([status, count]) => (
              <Chip key={status} size="small" variant="outlined" label={`${status}: ${count}`} />
            ))}
          </Stack>
          <MonthlyPayrollApprovalSection
            month={month}
            year={year}
            periodLabel={`${b.batchNumber} (advance salary)`}
            draftCount={b.draftCount}
            approvalDoc={b}
            apiBase={`/payroll/advance-batches/${b._id}`}
            scopeLabel={`advance batch ${b.batchNumber}`}
            onUpdated={(doc) => {
              if (doc) setBatches((prev) => prev.map((x) => (String(x._id) === String(doc._id) ? doc : x)));
            }}
            onRefresh={async () => {
              await load();
              onChanged?.();
            }}
          />
        </Box>
      ))}
    </Box>
  );
};

export default AdvanceBatchesSection;
