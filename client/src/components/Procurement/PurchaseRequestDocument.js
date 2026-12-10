import React from 'react';
import { Box, Chip, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import dayjs from 'dayjs';
import { DigitalSignatureImage } from '../common/DigitalSignatureImage';
import LightDocument from '../../theme/LightDocument';

/**
 * The Purchase Request Form (indent) as one shared document — used by every screen that shows the
 * indent behind a PO, bill, payment, cash approval or audit file, so it looks and prints the same
 * everywhere and a change here shows up in all of them.
 *
 *   <PurchaseRequestDocument indent={po.indent} approvals="progress" />
 *
 * approvals:
 *   'progress'   — every indent approver with status, time and signature (default)
 *   'approved'   — only authorities who have approved (comparative authorities + indent approvers)
 *   'authorities'— requester + the five comparative authorities, approved or pending
 *   'none'       — no approval section
 */

const fmtDate = (d) => (d && dayjs(d).isValid() ? dayjs(d).format('D-MMM-YYYY') : '');
const fmtDateTime = (d) => (d && dayjs(d).isValid() ? dayjs(d).format('DD-MMM-YYYY hh:mm A') : '—');

const personName = (u, fallback = '') =>
  [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim() || u?.name || u?.email || fallback;

const cellBorder = { border: '1px solid', borderColor: 'divider' };
const printCell = { '@media print': { py: 0.4, px: 0.6, fontSize: '0.72rem' } };

const Field = ({ label, children }) => (
  <Box>
    <Typography component="span" fontWeight={600} sx={{ fontSize: 'inherit' }}>{label}</Typography>
    <Typography component="span" sx={{ ml: 1, fontSize: 'inherit' }}>{children}</Typography>
  </Box>
);

const SignatureCell = ({ user, approved, alt }) => {
  if (approved && user?.digitalSignature) {
    return <DigitalSignatureImage userOrPath={user} alt={alt} sx={{ maxHeight: 36, maxWidth: 120, '@media print': { maxHeight: 32, maxWidth: 100 } }} />;
  }
  return (
    <Typography variant="caption" color="text.secondary">
      {approved ? 'No signature on file' : '—'}
    </Typography>
  );
};

/** Every step of the indent approval chain, approved or not. Also used on its own. */
export const IndentApprovalProgress = ({ indent, title = 'Indent approval progress', sx = {} }) => {
  if (!indent) return null;
  const steps = Array.isArray(indent.approvalChain) ? indent.approvalChain : [];
  return (
    <Box sx={{ mt: 3, '@media print': { mt: 1.5, breakInside: 'avoid', pageBreakInside: 'avoid' }, ...sx }}>
      <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1.5, '@media print': { mb: 0.5, fontSize: '0.8rem' } }}>
        {title}
      </Typography>
      {steps.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No indent approval chain is recorded for this requisition.
        </Typography>
      ) : (
        <TableContainer component={Box} sx={{ border: '1px solid', borderColor: 'divider', maxWidth: 760 }}>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <TableCell sx={{ fontWeight: 700, ...printCell }}>Approver</TableCell>
                <TableCell sx={{ fontWeight: 700, ...printCell }}>Status</TableCell>
                <TableCell sx={{ fontWeight: 700, ...printCell }}>Date &amp; time</TableCell>
                <TableCell sx={{ fontWeight: 700, ...printCell }} align="center">Digital signature</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {steps.map((step, idx) => {
                const approver = step.approver;
                const aid = approver?._id || approver;
                const name = personName(approver, aid ? `User ${String(aid).slice(-6)}` : `Approver ${idx + 1}`);
                const status = step.status || 'pending';
                const chipColor = status === 'approved' ? 'success' : status === 'rejected' ? 'error' : 'warning';
                const chipLabel = status === 'approved' ? 'Approved' : status === 'rejected' ? 'Rejected' : 'Pending approval';
                return (
                  <TableRow key={`${String(aid || '')}-${idx}`}>
                    <TableCell sx={printCell}>{name}</TableCell>
                    <TableCell sx={printCell}>
                      <Chip size="small" label={chipLabel} color={chipColor} variant={status === 'pending' ? 'outlined' : 'filled'} sx={{ '@media print': { height: 20, fontSize: '0.65rem' } }} />
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap', ...printCell }}>{step?.actedAt ? fmtDateTime(step.actedAt) : '—'}</TableCell>
                    <TableCell align="center" sx={printCell}>
                      <SignatureCell user={approver} approved={status === 'approved'} alt={`Signature ${name}`} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Box>
  );
};

const AUTHORITY_SLOTS = [
  { key: 'preparedBy', label: 'Prepared By', at: 'preparedAt' },
  { key: 'verifiedBy', label: 'Verified By', at: 'verifiedAt' },
  { key: 'authorisedRep', label: 'Authorised Rep', at: 'authorisedRepAt' },
  { key: 'financeRep', label: 'Finance Rep', at: 'financeRepAt' },
  { key: 'managerProcurement', label: 'Manager Procurement', at: 'managerProcurementAt' }
];

const AuthorityTable = ({ title, rows, emptyText }) => (
  <Box sx={{ mt: 3, '@media print': { mt: 1.5, breakInside: 'avoid', pageBreakInside: 'avoid' } }}>
    <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1.5, '@media print': { mb: 0.5, fontSize: '0.8rem' } }}>{title}</Typography>
    {rows.length === 0 ? (
      <Typography variant="body2" color="text.secondary">{emptyText}</Typography>
    ) : (
      <TableContainer component={Box} sx={{ border: '1px solid', borderColor: 'divider' }}>
        <Table size="small">
          <TableHead>
            <TableRow sx={{ bgcolor: 'grey.100' }}>
              <TableCell sx={{ fontWeight: 700, ...printCell }}>Authority</TableCell>
              <TableCell sx={{ fontWeight: 700, ...printCell }}>Name</TableCell>
              <TableCell sx={{ fontWeight: 700, ...printCell }}>Status</TableCell>
              <TableCell sx={{ fontWeight: 700, ...printCell }}>Date &amp; Time</TableCell>
              <TableCell sx={{ fontWeight: 700, ...printCell }} align="center">Digital Signature</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell sx={{ fontWeight: 600, ...printCell }}>{r.label}</TableCell>
                <TableCell sx={printCell}>{r.name || '—'}</TableCell>
                <TableCell sx={printCell}>
                  <Chip
                    size="small"
                    label={r.status}
                    color={r.status === 'Pending' ? 'default' : 'success'}
                    variant={r.status === 'Pending' ? 'outlined' : 'filled'}
                    sx={{ '@media print': { height: 20, fontSize: '0.65rem' } }}
                  />
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', ...printCell }}>{r.at ? fmtDateTime(r.at) : '—'}</TableCell>
                <TableCell align="center" sx={printCell}>
                  <SignatureCell user={r.user} approved={r.status !== 'Pending'} alt={`${r.label} signature`} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    )}
  </Box>
);

/** Requester plus the five comparative authorities, approved or pending (Payables view). */
const indentAuthorityRows = (indent) => {
  const csa = indent.comparativeStatementApprovals || {};
  const requester = indent.requestedBy && typeof indent.requestedBy === 'object' ? indent.requestedBy : null;
  return [
    { key: 'requester', label: 'Requester / Originator', name: personName(requester), status: 'Submitted', at: indent.requestedDate || indent.createdAt, user: requester },
    ...AUTHORITY_SLOTS.map((s) => {
      const u = csa[`${s.key}User`];
      const user = u && typeof u === 'object' ? u : null;
      return { key: s.key, label: s.label, name: personName(user, csa[s.key] || ''), status: u ? 'Approved' : 'Pending', at: csa[s.at], user };
    })
  ];
};

/** Only authorities who have approved: comparative authorities whose step is approved + indent approvers. */
const approvedAuthorityRows = (indent) => {
  const csa = indent.comparativeStatementApprovals || {};
  const cmpSteps = Array.isArray(indent.comparativeApproval?.approvers) ? indent.comparativeApproval.approvers : [];
  const stepByUser = new Map(cmpSteps.map((s) => [String(s?.approver?._id || s?.approver || ''), s]));
  const isApproved = (step) => Boolean(step?.actedAt && String(step.status || '').toLowerCase() === 'approved');
  const labels = { verifiedBy: 'Verified By (Procurement Committee)', authorisedRep: 'Authorised Rep.', financeRep: 'Finance Rep.' };
  const fromComparative = AUTHORITY_SLOTS.map((s) => {
    const u = csa[`${s.key}User`];
    const step = stepByUser.get(String(u?._id || u || '')) || null;
    const user = (u && typeof u === 'object' ? u : null) || (typeof step?.approver === 'object' ? step.approver : null);
    return { key: s.key, label: labels[s.key] || s.label, name: personName(user, csa[s.key] || ''), status: 'Approved', at: step?.actedAt, user, step };
  }).filter((r) => r.step && isApproved(r.step));
  const fromChain = (Array.isArray(indent.approvalChain) ? indent.approvalChain : [])
    .map((c, idx) => {
      const user = typeof c.approver === 'object' && c.approver ? c.approver : null;
      return { key: `indent-chain-${idx}`, label: 'Indent approver', name: personName(user), status: 'Approved', at: c.actedAt, user, step: c };
    })
    .filter((r) => isApproved(r.step));
  return [...fromComparative, ...fromChain];
};

const PurchaseRequestDocument = ({
  indent,
  approvals = 'progress',
  approvalsTitle,
  emptyText = 'No indent linked with this Purchase Order.',
  paperSx = {}
}) => {
  if (!indent) {
    return (
      <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
        {emptyText}
      </Typography>
    );
  }
  const requester = indent.requestedBy;
  const originator = requester?.firstName && requester?.lastName
    ? `${requester.firstName} ${requester.lastName}`
    : requester?.name || '—';
  const headCell = { fontWeight: 'bold', ...cellBorder, ...printCell };
  const bodyCell = { ...cellBorder, ...printCell };

  return (
    <LightDocument>
      <Paper
        className="purchase-request-document"
        data-print-doc="Purchase Request Form"
        data-print-ref={indent.indentNumber || ''}
        data-print-strip=".prf-doc-title"
        sx={{
          p: { xs: 3, sm: 3.5, md: 4 },
          maxWidth: '210mm',
          mx: 'auto',
          backgroundColor: 'background.paper',
          boxShadow: 'none',
          border: '1px solid',
          borderColor: 'divider',
          fontFamily: 'Arial, sans-serif',
          '@media print': { p: 0, border: 'none', maxWidth: '100%', mx: 0 },
          ...paperSx
        }}
      >
        <Typography className="prf-doc-title" variant="h5" fontWeight={700} align="center" sx={{ textTransform: 'uppercase', mb: 1, '@media print': { fontSize: '1.2rem', mb: 0.5 } }}>
          Purchase Request Form
        </Typography>
        {indent.title && (
          <Typography variant="h6" fontWeight={600} align="center" sx={{ mb: 2, '@media print': { fontSize: '0.95rem', mb: 1 } }}>
            {indent.title}
          </Typography>
        )}
        <Box sx={{ mb: 1.5, fontSize: '0.9rem', display: 'flex', justifyContent: 'center', '@media print': { fontSize: '0.8rem', mb: 0.75 } }}>
          <Field label="ERP Ref:">{indent.erpRef || `PR #${indent.indentNumber?.split('-').pop() || ''}`}</Field>
        </Box>
        <Box sx={{ mb: 1.5, fontSize: '0.9rem', display: 'flex', flexWrap: 'wrap', gap: 4, '@media print': { fontSize: '0.78rem', mb: 0.75, gap: 2 } }}>
          <Field label="Date:">{fmtDate(indent.requestedDate)}</Field>
          <Field label="Required Date:">{fmtDate(indent.requiredDate) || '—'}</Field>
          <Field label="Indent No.:">{indent.indentNumber || '—'}</Field>
        </Box>
        <Box sx={{ mb: 3, fontSize: '0.9rem', display: 'flex', flexWrap: 'wrap', gap: 4, '@media print': { fontSize: '0.78rem', mb: 1.5, gap: 2 } }}>
          <Field label="Department:">{indent.department?.name || (typeof indent.department === 'string' ? indent.department : '') || '—'}</Field>
          <Field label="Originator:">{originator}</Field>
        </Box>
        <Box sx={{ mb: 3, overflowX: 'auto', '@media print': { mb: 1.5, overflow: 'visible' } }}>
          <Table size="small" sx={{ ...cellBorder }}>
            <TableHead>
              <TableRow sx={{ bgcolor: 'grey.100' }}>
                <TableCell sx={headCell}>S#</TableCell>
                <TableCell sx={headCell}>Item Name</TableCell>
                <TableCell sx={headCell}>Description</TableCell>
                <TableCell sx={headCell}>Brand</TableCell>
                <TableCell sx={headCell}>Unit</TableCell>
                <TableCell sx={headCell} align="center">Qty</TableCell>
                <TableCell sx={headCell}>Purpose</TableCell>
                <TableCell sx={headCell} align="right">Est. Cost</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(indent.items || []).map((item, idx) => (
                <TableRow key={item._id || idx}>
                  <TableCell sx={bodyCell} align="center">{idx + 1}</TableCell>
                  <TableCell sx={bodyCell}>{item.itemName || '—'}</TableCell>
                  <TableCell sx={bodyCell}>{item.description || '—'}</TableCell>
                  <TableCell sx={bodyCell}>{item.brand || '—'}</TableCell>
                  <TableCell sx={bodyCell}>{item.unit || '—'}</TableCell>
                  <TableCell sx={bodyCell} align="center">{item.quantity ?? '—'}</TableCell>
                  <TableCell sx={bodyCell}>{item.purpose || '—'}</TableCell>
                  <TableCell sx={bodyCell} align="right">{item.estimatedCost != null ? Number(item.estimatedCost).toFixed(2) : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
        {indent.justification && (
          <Box sx={{ mb: 2, '@media print': { mb: 1 } }}>
            <Typography variant="subtitle2" fontWeight={600} sx={{ mb: 1, '@media print': { mb: 0.5, fontSize: '0.78rem' } }}>Justification:</Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1, '@media print': { p: 0.75, fontSize: '0.72rem' } }}>
              {indent.justification}
            </Typography>
          </Box>
        )}
        {approvals === 'progress' && <IndentApprovalProgress indent={indent} title={approvalsTitle || 'Indent approval progress'} />}
        {approvals === 'approved' && (
          <AuthorityTable
            title={approvalsTitle || 'Approval Authority'}
            rows={approvedAuthorityRows(indent)}
            emptyText="No recorded indent approvals yet (only authorities who have approved are listed)."
          />
        )}
        {approvals === 'authorities' && (
          <AuthorityTable title={approvalsTitle || 'Approval Authorities (Indent)'} rows={indentAuthorityRows(indent)} emptyText="—" />
        )}
      </Paper>
    </LightDocument>
  );
};

export default PurchaseRequestDocument;
