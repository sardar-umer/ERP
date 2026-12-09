import React from 'react';
import { Box, Chip, Link, Stack, Typography } from '@mui/material';
import { Reply as ReplyIcon, AttachFile as AttachFileIcon } from '@mui/icons-material';
import { attachmentHref } from './PurchaseOrderAttachments';

const personName = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');
const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/**
 * Each time the CEO returned the PO: his remarks, procurement's response under them, what changed and
 * the files added after the return. Shown to the CEO, CEO Secretariat and procurement; hidden when printing.
 * Renders nothing when the PO was never answered after a CEO return.
 */
export default function CeoReturnHistory({ po, sx }) {
  const rounds = (Array.isArray(po?.ceoReturnRounds) ? po.ceoReturnRounds : []).filter((r) => r.respondedAt || r.response);
  if (!rounds.length) return null;
  const attachments = Array.isArray(po?.attachments) ? po.attachments : [];
  const fileFor = (name) => attachments.find((a) => (a.originalName || a.filename) === name);
  const awaitingCeo = po?.status === 'Forwarded to CEO' && po?.ceoResubmittedAt && !po?.ceoApprovedAt;

  return (
    <Box className="no-print" sx={{ mb: 2, p: 1.5, borderRadius: 1, border: '1px solid #f0b37e', bgcolor: 'tint.orange', '@media print': { display: 'none' }, ...sx }}>
      <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 1 }} flexWrap="wrap">
        <ReplyIcon fontSize="small" sx={{ color: '#c2410c' }} />
        <Typography variant="subtitle2" fontWeight={800} sx={{ color: 'accent.9a3412' }}>
          CEO returns &amp; procurement's justification
        </Typography>
        {awaitingCeo && <Chip size="small" color="warning" label="Re-submitted after your return" />}
      </Stack>
      {rounds.map((r, i) => (
        <Box key={r._id || i} sx={{ pt: i ? 1.25 : 0, mt: i ? 1.25 : 0, borderTop: i ? '1px dashed #f0b37e' : 'none' }}>
          {rounds.length > 1 && <Typography variant="caption" fontWeight={700} sx={{ color: 'accent.9a3412' }}>Return {i + 1}</Typography>}
          <Typography variant="caption" display="block" sx={{ color: 'text.secondary' }}>
            CEO's remarks{personName(r.returnedBy) ? ` — ${personName(r.returnedBy)}` : ''}{r.returnedAt ? `, ${fmtDate(r.returnedAt)}` : ''}
          </Typography>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 0.75 }}>{r.comments || '—'}</Typography>
          <Box sx={{ pl: 1.25, borderLeft: '3px solid #16a34a' }}>
            <Typography variant="caption" display="block" sx={{ color: 'text.secondary' }}>
              Procurement's justification{personName(r.respondedBy) ? ` — ${personName(r.respondedBy)}` : ''}{r.respondedAt ? `, ${fmtDate(r.respondedAt)}` : ''}
            </Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{r.response}</Typography>
            {r.changeSummary && (
              <Box sx={{ mt: 0.75 }}>
                <Typography variant="caption" fontWeight={700} display="block">PO changed (went through Pre-Audit again):</Typography>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{r.changeSummary}</Typography>
              </Box>
            )}
            {Array.isArray(r.attachmentsAdded) && r.attachmentsAdded.length > 0 && (
              <Stack direction="row" gap={0.75} flexWrap="wrap" alignItems="center" sx={{ mt: 0.75 }}>
                <AttachFileIcon sx={{ fontSize: 16 }} />
                <Typography variant="caption" fontWeight={700}>New files:</Typography>
                {r.attachmentsAdded.map((name, j) => {
                  const a = fileFor(name);
                  const href = a ? attachmentHref(a) : '';
                  return href
                    ? <Link key={j} href={href} target="_blank" rel="noopener noreferrer" variant="caption">{name}</Link>
                    : <Typography key={j} variant="caption">{name}</Typography>;
                })}
              </Stack>
            )}
          </Box>
        </Box>
      ))}
    </Box>
  );
}
