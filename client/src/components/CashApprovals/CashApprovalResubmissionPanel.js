import React from 'react';
import { Box, Chip, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { formatDateTime, formatDecimalPk, userDisplayName } from './cashApprovalGeneralDocumentUtils';

const STAGE_LABELS = { CEO: 'the CEO', 'CEO Secretariat': 'the CEO Secretariat', 'Pre-Audit': 'Audit', General: 'the department approver', Procurement: 'the approval authority' };
const money = (n) => `Rs ${formatDecimalPk(Number(n) || 0)}`;
const plain = (v) => (v === '' || v == null ? '—' : v);

/** What the initiator changed and wrote after the request was returned or rejected, latest first. */
const CashApprovalResubmissionPanel = ({ ca }) => {
  const rounds = [...(ca?.resubmissions || [])].reverse();
  if (!rounds.length) return null;

  return (
    <Stack spacing={2} sx={{ mb: 2 }} className="app-print-hide">
      {rounds.map((r, idx) => {
        const changes = r.changes || [];
        const diff = (Number(r.totalTo) || 0) - (Number(r.totalFrom) || 0);
        const stage = STAGE_LABELS[r.returnedStage] || r.returnedStage || 'the approver';
        return (
          <Box
            key={r._id || idx}
            sx={{ p: 2, borderRadius: 1.5, border: '1px solid', borderColor: 'info.main', bgcolor: (t) => alpha(t.palette.info.main, 0.07) }}
          >
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.5 }}>
              <Typography variant="subtitle1" fontWeight={700}>Changes made before resubmitting</Typography>
              {idx === 0 && rounds.length > 1 && <Chip size="small" color="info" label="Latest" />}
            </Stack>
            <Typography variant="body2" color="text.secondary">
              Resubmitted by <strong>{userDisplayName(r.resubmittedBy) || '—'}</strong> on {formatDateTime(r.resubmittedAt)},
              after it was returned by {stage}{userDisplayName(r.returnedBy) ? ` (${userDisplayName(r.returnedBy)})` : ''}
              {r.returnedAt ? ` on ${formatDateTime(r.returnedAt)}` : ''}
              {r.reason ? <>: “{r.reason}”</> : ''}
            </Typography>

            <Box sx={{ my: 1.25, p: 1.25, borderRadius: 1, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>Reply from the initiator</Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', fontStyle: r.note ? 'normal' : 'italic' }}>
                {r.note || 'No reply was written.'}
              </Typography>
            </Box>

            {r.compared !== false && (
              <Typography variant="body2" sx={{ mb: changes.length ? 1 : 0 }}>
                {Math.abs(diff) > 0.01 ? (
                  <>
                    Total changed from {money(r.totalFrom)} to <strong>{money(r.totalTo)}</strong>{' '}
                    <Box component="span" sx={{ fontWeight: 700, color: diff < 0 ? 'success.main' : 'error.main' }}>
                      ({diff < 0 ? 'reduced' : 'increased'} by {money(Math.abs(diff))})
                    </Box>
                  </>
                ) : changes.length ? <>Total not changed: {money(r.totalTo)}</> : 'Nothing was changed in the request.'}
              </Typography>
            )}
            {r.compared === false && (
              <Typography variant="body2">The earlier version was not kept, so the changes cannot be listed.</Typography>
            )}

            {changes.length > 0 && (
              <TableContainer sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: 1, maxHeight: 420 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Item</TableCell>
                      <TableCell>What changed</TableCell>
                      <TableCell align="right">Before</TableCell>
                      <TableCell align="right">Now</TableCell>
                      <TableCell align="right">Amount before</TableCell>
                      <TableCell align="right">Amount now</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {changes.map((c, i) => (
                      <TableRow key={i}>
                        <TableCell>{c.item || 'Request'}</TableCell>
                        <TableCell>{c.field}</TableCell>
                        <TableCell align="right" sx={{ color: 'text.secondary', wordBreak: 'break-word' }}>{plain(c.from)}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700, wordBreak: 'break-word' }}>{plain(c.to)}</TableCell>
                        <TableCell align="right" sx={{ color: 'text.secondary' }}>{c.amountFrom == null ? '' : formatDecimalPk(c.amountFrom)}</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>{c.amountTo == null ? '' : formatDecimalPk(c.amountTo)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            {r.systemRemark && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>{r.systemRemark}</Typography>
            )}
          </Box>
        );
      })}
    </Stack>
  );
};

export default CashApprovalResubmissionPanel;
