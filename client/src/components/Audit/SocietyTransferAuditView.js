import React from 'react';
import { Stack, Typography } from '@mui/material';
import { formatDateTime } from '../../utils/dateUtils';
import { AuditActionAttachmentsPanel } from './AuditActionAttachments';
import { ClosingFacts } from '../../pages/TajResidencia/SocietyManagement/SocietyClosingParts';
import { Stages, TransferFacts } from '../../pages/TajResidencia/SocietyManagement/SocietyApprovalDocuments';

/** Plot transfer, buyback, cancellation or merger of Society Management in the Pre-Audit review dialog (read only) */
export default function SocietyTransferAuditView({ doc: d }) {
  const a = d.audit;
  return (
    <Stack spacing={1.5}>
      <Typography variant="h6" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{d.name}</Typography>
      {d.request ? <ClosingFacts request={d.request} /> : <TransferFacts transfer={d.transfer} />}
      {a?.initialAt ? <Typography variant="body2">Initial audit approval by <b>{a.initialByName}</b>, {formatDateTime(a.initialAt)}{a.initialComments ? `: ${a.initialComments}` : ''}</Typography> : null}
      {a?.forwardedAt ? <Typography variant="body2">Forwarded to the Audit Director by <b>{a.forwardedByName}</b>, {formatDateTime(a.forwardedAt)}{a.forwardComments ? `: ${a.forwardComments}` : ''}</Typography> : null}
      <Stages doc={d} />
      <AuditActionAttachmentsPanel documentId={d._id} title="Audit attachments" />
    </Stack>
  );
}
