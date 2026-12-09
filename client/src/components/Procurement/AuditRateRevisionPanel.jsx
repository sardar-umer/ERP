import React from 'react';
import { Box, Chip, Stack, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography } from '@mui/material';
import { TrendingDown as TrendingDownIcon } from '@mui/icons-material';

const money = (n) => Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const personName = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');
const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/** True when the Audit Director reduced this PO's rates. */
export const hasAuditRateRevision = (po) => Array.isArray(po?.auditRateRevision?.rounds) && po.auditRateRevision.rounds.length > 0;

/** Small "Reduced by Audit" tag for lists (tooltip shows original → reduced). */
export function AuditReducedChip({ po, sx }) {
  if (!hasAuditRateRevision(po)) return null;
  const rev = po.auditRateRevision;
  const saving = (Number(rev.originalTotal) || 0) - (Number(po.totalAmount ?? rev.revisedTotal) || 0);
  return (
    <Tooltip title={`Audit Director reduced the rates: ${money(rev.originalTotal)} → ${money(po.totalAmount ?? rev.revisedTotal)} (saving ${money(saving)})`}>
      <Chip
        size="small" color="success" variant="outlined" icon={<TrendingDownIcon />}
        label="Reduced by Audit"
        sx={{ fontWeight: 700, fontSize: '0.68rem', height: 22, ...sx }}
      />
    </Tooltip>
  );
}

/**
 * Original vs reduced amounts after the Audit Director lowered PO rates, with each reduction's reason.
 * The PO's own items / total are the reduced (payable) figures. Hidden when printing; renders nothing
 * when the PO was never reduced.
 */
export default function AuditRateRevisionPanel({ po, sx }) {
  if (!hasAuditRateRevision(po)) return null;
  const rev = po.auditRateRevision;
  const items = Array.isArray(po.items) ? po.items : [];
  const originalById = {};
  (rev.originalItems || []).forEach((o) => { originalById[String(o.itemId)] = o; });
  const changedItems = items.filter((it) => {
    const o = originalById[String(it._id)];
    return o && Math.abs((Number(o.unitPrice) || 0) - (Number(it.unitPrice) || 0)) >= 0.005;
  });
  const originalTotal = Number(rev.originalTotal) || 0;
  const reducedTotal = Number(po.totalAmount ?? rev.revisedTotal) || 0;

  return (
    <Box className="no-print" sx={{ mb: 2, p: 1.5, borderRadius: 1, border: '1px solid #86efac', bgcolor: 'tint.green', '@media print': { display: 'none' }, ...sx }}>
      <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap" sx={{ mb: 1 }}>
        <TrendingDownIcon fontSize="small" sx={{ color: '#15803d' }} />
        <Typography variant="subtitle2" fontWeight={800} sx={{ color: 'accent.166534' }}>
          Rates reduced by Audit Director
        </Typography>
        <Chip size="small" color="success" label={`Saving ${money(originalTotal - reducedTotal)}`} sx={{ fontWeight: 700 }} />
      </Stack>

      <Stack direction="row" gap={3} flexWrap="wrap" sx={{ mb: 1 }}>
        <Typography variant="body2">
          Original total: <Box component="span" sx={{ textDecoration: 'line-through', color: 'text.secondary' }}>{money(originalTotal)}</Box>
        </Typography>
        <Typography variant="body2" sx={{ color: 'accent.166534' }}>
          Reduced total (payable): <strong>{money(reducedTotal)}</strong>
        </Typography>
      </Stack>

      {changedItems.length > 0 && (
        <Box sx={{ overflowX: 'auto', mb: 1 }}>
          <Table size="small" sx={{ '& td, & th': { py: 0.5, fontSize: '0.8rem' } }}>
            <TableHead>
              <TableRow>
                <TableCell>Item</TableCell>
                <TableCell align="right">Qty</TableCell>
                <TableCell align="right">Original rate</TableCell>
                <TableCell align="right">Reduced rate</TableCell>
                <TableCell align="right">Original amount</TableCell>
                <TableCell align="right">Reduced amount</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {changedItems.map((it) => {
                const o = originalById[String(it._id)];
                return (
                  <TableRow key={it._id}>
                    <TableCell>{it.itemName || it.description || o.itemName || 'Item'}</TableCell>
                    <TableCell align="right">{it.quantity} {it.unit}</TableCell>
                    <TableCell align="right" sx={{ color: 'text.secondary' }}>{money(o.unitPrice)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, color: 'accent.166534' }}>{money(it.unitPrice)}</TableCell>
                    <TableCell align="right" sx={{ color: 'text.secondary' }}>{money(o.amount)}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, color: 'accent.166534' }}>{money(it.amount)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Box>
      )}

      {rev.rounds.map((r, i) => (
        <Box key={r._id || i} sx={{ pl: 1.25, borderLeft: '3px solid #16a34a', mt: i ? 1 : 0 }}>
          <Typography variant="caption" display="block" sx={{ color: 'text.secondary' }}>
            {rev.rounds.length > 1 ? `Reduction ${i + 1}: ` : ''}{money(r.fromTotal)} → {money(r.toTotal)}
            {personName(r.revisedBy) ? ` — ${personName(r.revisedBy)}` : ''}{r.revisedAt ? `, ${fmtDate(r.revisedAt)}` : ''}
          </Typography>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{r.reason || '—'}</Typography>
        </Box>
      ))}
    </Box>
  );
}
