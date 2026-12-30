import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Dialog, Grid, Link, Skeleton, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, Typography
} from '@mui/material';
import dayjs from 'dayjs';
import { getIpcDossier } from '../../services/projectManagementService';
import { getImageUrl } from '../../utils/imageService';
import { DigitalSignatureImage } from '../common/DigitalSignatureImage';
import IpcApprovalTrail, { ipcStageText } from './IpcApprovalTrail';
import { BudgetDocumentFrame } from './ProjectBudgetPanel';
import { printBudgetDocument } from './budgetApprovalDocument';
import BillAttachmentPages from '../Finance/BillAttachmentPages';
import { TovusDocDetails, TovusDocFooter, TovusDocHeader } from '../common/TovusDocumentBrand';
import { printTovusDocumentsIn } from '../../utils/tovusPrintBrand';
import LightDocument from '../../theme/LightDocument';
import { CheckRequestAttachmentsList } from './CheckRequestAttachments';
import { certificateTitle, day, ipcCertificateHtml, money, person, pkr, printIpcCertificate } from './ipcCertificateDocument';
import { AuditActionAttachmentsPanel } from '../Audit/AuditActionAttachments';
import CeoAuditFeedbackPanel from '../Audit/CeoAuditFeedbackPanel';

// Standard document look: Tovus header and footer, "Label: value" details, bordered tables with grey headings
const INK = '#18181b';
const MUTED = '#71717a';
const RULE = '#e4e4e7';
const label = { fontSize: 10, fontWeight: 600, letterSpacing: '0.09em', textTransform: 'uppercase', color: MUTED };
const docTable = {
  '& th, & td': { border: '1px solid', borderColor: 'divider', py: 0.75, px: 1.1, fontSize: 13, verticalAlign: 'top' },
  '& th': { fontWeight: 700, bgcolor: 'grey.100' },
  '& .MuiTableCell-alignRight': { whiteSpace: 'nowrap' }
};

/** Company document for the header and footer of every page */
const CompanyContext = createContext(null);

/** One A4 document page; marked so Print puts each one on its own Tovus page */
const Sheet = ({ kicker, docNo, title, children }) => {
  const company = useContext(CompanyContext);
  return (
    <LightDocument>
      <Box
        data-print-doc={kicker} data-print-ref={docNo || ''} data-print-strip=".tv-doc-header, .tv-doc-footer"
        sx={{
          bgcolor: 'background.paper', color: 'text.primary', border: '1px solid', borderColor: 'divider', maxWidth: '210mm', mx: 'auto', mb: 3,
          p: { xs: 2, sm: 4 }, fontFamily: 'Arial, sans-serif', '& .MuiTypography-root, & .MuiTableCell-root': { fontFamily: 'inherit' },
          '@media print': { p: 0, border: 0, maxWidth: '100%' }
        }}
      >
        <TovusDocHeader title={kicker} docNumber={docNo} companyName={company?.name} />
        {title && <Typography sx={{ fontSize: 16, fontWeight: 700 }}>{title}</Typography>}
        {children}
        <TovusDocFooter company={company} />
      </Box>
    </LightDocument>
  );
};

const Heading = ({ children }) => (
  <Typography variant="subtitle2" fontWeight={700} sx={{ mt: 2.5, mb: 1 }}>{children}</Typography>
);

/** "Label: value" pairs in two columns, as on every other document */
const Facts = ({ rows }) => (
  <TovusDocDetails columns={2} blank="—" sx={{ mt: 1.5, mb: 2 }} fields={rows.filter(Boolean).map(([k, v]) => ({ label: k, value: v }))} />
);

const Evidence = ({ attachments }) => {
  const images = attachments.filter((a) => a.kind === 'image');
  const videos = attachments.filter((a) => a.kind === 'video');
  if (!images.length && !videos.length) return <Typography sx={{ fontSize: 13, color: MUTED }}>No site evidence attached.</Typography>;
  return (
    <Grid container spacing={1}>
      {images.map((a, i) => (
        <Grid item xs={4} sm={3} key={a.url}>
          <Link href={getImageUrl(a.url)} target="_blank" rel="noopener">
            <Box component="img" src={getImageUrl(a.url)} alt={a.originalName || `Photograph ${i + 1}`}
              sx={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', display: 'block', border: `1px solid ${RULE}` }} />
          </Link>
        </Grid>
      ))}
      {videos.map((a) => (
        <Grid item xs={12} sm={6} key={a.url}>
          <Box component="video" src={getImageUrl(a.url)} controls preload="metadata" sx={{ width: '100%', display: 'block', border: `1px solid ${RULE}` }} />
        </Grid>
      ))}
    </Grid>
  );
};

/** The certificate page itself, in an iframe so it is exactly what prints */
const CertificateFrame = ({ dossier }) => {
  const ref = useRef(null);
  const html = useMemo(() => ipcCertificateHtml(dossier), [dossier]);
  const fit = () => {
    const doc = ref.current?.contentDocument;
    if (doc?.documentElement) ref.current.style.height = `${doc.documentElement.scrollHeight}px`;
  };
  return (
    <Box component="iframe" ref={ref} title="Certificate" srcDoc={html} onLoad={() => { fit(); setTimeout(fit, 400); }}
      sx={{ width: '100%', border: 0, display: 'block', minHeight: 900, bgcolor: '#eceef1' }} />
  );
};

const position = (p) => p && [
  ['Contract value', money(p.contractValue)],
  ['Certified previously (approved)', money(p.certifiedApproved)],
  ['Certified previously (in approval)', money(p.certifiedInApproval)],
  ['This certificate', money(p.thisIpc)],
  [`Certified to date${p.percent != null ? ` (${p.percent}%)` : ''}`, money(p.certifiedToDate)],
  ['Balance of contract', money(p.remaining)]
];

/**
 * Review file of an IPC for every desk in the chain (Pre-Audit, Audit Director, CEO Secretariat, CEO, Finance):
 * the certificate plus the contract, check request, inspections with site evidence, payment history and project
 * documents. Each page keeps its own Approve / Reject buttons; `actions` renders them here.
 */
/** showAuditFeedback: CEO desk shows Audit's notes and observations (read-only) above the tabs */
export default function IpcReviewDialog({ ipcId, open, onClose, actions = null, showAuditFeedback = false }) {
  const [dossier, setDossier] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('certificate');
  const [filesReady, setFilesReady] = useState(false);
  const markFilesReady = useCallback(() => setFilesReady(true), []);
  const pages = useRef(null);

  useEffect(() => {
    if (!open || !ipcId) return;
    setDossier(null);
    setError('');
    setTab('certificate');
    setFilesReady(false);
    getIpcDossier(ipcId)
      .then((res) => setDossier(res.data?.data || null))
      .catch((err) => setError(err.response?.data?.message || 'Could not load the IPC'));
  }, [open, ipcId]);

  const ipc = dossier?.ipc;
  const evidenceCount = useMemo(
    () => (dossier?.inspections || []).reduce((t, r) => t + r.inspectors.reduce((u, i) => u + i.attachments.length, 0), 0),
    [dossier]
  );
  const documents = dossier ? [
    ...(dossier.mainProject?.documents || []).map((d) => ({ ...d, owner: dossier.mainProject.name })),
    ...(dossier.subProject?.documents || []).map((d) => ({ ...d, owner: dossier.subProject.name }))
  ] : [];
  const tabs = dossier ? [
    { key: 'certificate', label: 'Certificate' },
    { key: 'attachments', label: `Attachments · ${ipc.attachments?.length || 0}`, hide: !ipc.attachments?.length },
    { key: 'contract', label: 'Contract', hide: !dossier.contract },
    { key: 'check', label: 'Check Request', hide: !dossier.checkRequest },
    { key: 'inspection', label: `Inspection${evidenceCount ? ` · ${evidenceCount} files` : ''}`, hide: !dossier.inspections.length },
    { key: 'history', label: `Payment history · ${dossier.previousIpcs.length}` },
    { key: 'budget', label: `Project budget${dossier.budget?.status === 'Approved' ? '' : ' · not approved'}`, hide: !dossier.budget },
    { key: 'project', label: `Project & documents${documents.length ? ` · ${documents.length}` : ''}` },
    { key: 'approvals', label: 'Approvals' }
  ].filter((t) => !t.hide) : [];

  /** Prints the document(s) of the open tab */
  const print = () => {
    if (tab !== 'certificate' && tab !== 'budget') {
      printTovusDocumentsIn(pages.current, { company: dossier.company, extraSelector: '.bill-attachment-page' });
      return;
    }
    const opened = tab === 'budget' ? printBudgetDocument({ ...dossier.budget, company: dossier.company }) : printIpcCertificate(dossier);
    if (!opened) setError('Allow pop-ups for this site to print the document');
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth PaperProps={{ sx: { height: '94vh', borderRadius: 1 } }}>
      {/* Top bar */}
      <Stack direction="row" alignItems="center" columnGap={2} rowGap={1} flexWrap="wrap" sx={{ px: { xs: 2, sm: 3 }, py: 1.75, borderBottom: `1px solid ${RULE}` }}>
        <Box sx={{ flex: '1 1 260px', minWidth: 0 }}>
          <Typography sx={{ fontSize: 16, fontWeight: 600, color: INK }} noWrap>
            {ipc ? `${certificateTitle(ipc)}${ipc.invoiceType === 'Client_Invoice' ? '' : ` No. ${String(ipc.ipcNumber || 1).padStart(2, '0')}`}` : 'Loading'}
          </Typography>
          {ipc && (
            <Typography sx={{ fontSize: 12.5, color: MUTED }} noWrap>
              {[dossier.company?.name, ipc.invoiceNumber, [dossier.mainProject?.name, dossier.subProject?.name].filter(Boolean).join(' / '), ipcStageText(ipc)].filter(Boolean).join(' · ')}
            </Typography>
          )}
        </Box>
        {ipc && (
          <Box sx={{ textAlign: 'right', pr: 1, display: { xs: 'none', sm: 'block' } }}>
            <Typography sx={label}>{ipc.givenBeforeTovus ? 'Already given' : ipc.invoiceType === 'Client_Invoice' ? 'Receivable' : Number(ipc.propertySettlementAmount) > 0 ? 'Net cash payable' : 'Net payable'}</Typography>
            <Typography noWrap sx={{ fontSize: 18, fontWeight: 600, color: INK, fontVariantNumeric: 'tabular-nums' }}>{pkr(ipc.netPayableAmount || ipc.invoiceAmount)}</Typography>
            {Number(ipc.propertySettlementAmount) > 0 && (
              <Typography sx={{ fontSize: 12, color: MUTED }} noWrap>+ {pkr(ipc.propertySettlementAmount)} in property</Typography>
            )}
          </Box>
        )}
        {dossier && (
          <Button variant="outlined" color="inherit" size="small" onClick={print} disabled={tab === 'attachments' && !filesReady}>
            Print
          </Button>
        )}
        <Button color="inherit" size="small" onClick={onClose}>Close</Button>
      </Stack>

      {showAuditFeedback && dossier?.ipc && <CeoAuditFeedbackPanel doc={dossier.ipc} />}
      {dossier && (
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto"
          TabIndicatorProps={{ sx: { bgcolor: INK, height: 2 } }}
          sx={{ px: 2, minHeight: 42, borderBottom: `1px solid ${RULE}`,
            '& .MuiTab-root': { minHeight: 42, textTransform: 'none', fontSize: 13.5, color: MUTED, px: 1.5, minWidth: 0 },
            '& .Mui-selected': { color: `${INK} !important`, fontWeight: 600 } }}>
          {tabs.map((t) => <Tab key={t.key} value={t.key} label={t.label} disableRipple />)}
        </Tabs>
      )}

      {/* Grey canvas with the document pages */}
      <CompanyContext.Provider value={dossier?.company || null}>
      <Box ref={pages} sx={{ flex: 1, overflowY: 'auto', bgcolor: '#eceef1', p: tab === 'certificate' || tab === 'budget' ? 0 : { xs: 1.5, sm: 3.5 } }}>
        {error && <Alert severity="error" sx={{ m: 2 }}>{error}</Alert>}
        {open && ipcId && (
          <AuditActionAttachmentsPanel
            documentId={ipcId}
            title="Attachments from Audit"
            sx={{ maxWidth: '210mm', mx: 'auto', mt: 2, bgcolor: 'background.paper' }}
          />
        )}
        {!dossier && !error && (
          <Box sx={{ maxWidth: '210mm', mx: 'auto', mt: 4, bgcolor: 'background.paper', p: 6 }}><Skeleton height={40} /><Skeleton height={160} /><Skeleton height={220} /></Box>
        )}

        {dossier && tab === 'certificate' && <CertificateFrame dossier={dossier} />}
        {/* The Main Project budget this IPC is paid from, as approved by COO / AVP / CEO */}
        {dossier && tab === 'budget' && dossier.budget && (
          <>
            {dossier.subProject && (dossier.subProject.allocatedBudget > 0 || dossier.subProject.utilizedBudget > 0) && (
              <Box sx={{ maxWidth: '210mm', mx: 'auto', mt: 2, px: 2.5, py: 1.5, bgcolor: 'background.paper', border: '1px solid #e4e4e7', borderRadius: 1 }}>
                <Typography sx={{ fontSize: 11, fontWeight: 800, color: '#71717a', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                  This IPC&apos;s sub project · {dossier.subProject.name}
                </Typography>
                <Typography sx={{ fontSize: 14, fontWeight: 800, color: '#18181b' }}>
                  Total budget {pkr(dossier.subProject.allocatedBudget + dossier.subProject.utilizedBudget)}
                  {dossier.subProject.utilizedBudget > 0 && (
                    <Box component="span" sx={{ fontWeight: 600, color: 'accent.6d28d9' }}>
                      {' '}= {pkr(dossier.subProject.utilizedBudget)} already utilized before the ERP + {pkr(dossier.subProject.allocatedBudget)} remaining for contracts
                    </Box>
                  )}
                </Typography>
              </Box>
            )}
            <BudgetDocumentFrame doc={{ ...dossier.budget, company: dossier.company }} />
          </>
        )}

        {dossier && tab === 'attachments' && (
          <>
            <Sheet kicker="Attachments" docNo={ipc.invoiceNumber} title={`Files added by ${person(ipc.createdBy) || 'the initiator'}`}>
              <Table size="small" sx={{ ...docTable, mt: 2 }}>
                <TableHead><TableRow><TableCell>S#</TableCell><TableCell>File</TableCell><TableCell>Uploaded</TableCell></TableRow></TableHead>
                <TableBody>
                  {(ipc.attachments || []).map((a, idx) => (
                    <TableRow key={a.url}>
                      <TableCell>{idx + 1}</TableCell>
                      <TableCell><Link href={getImageUrl(a.url)} target="_blank" rel="noopener">{a.originalName || 'Attachment'}</Link></TableCell>
                      <TableCell>{day(a.uploadedAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Sheet>
            {/* Every photo and PDF page shown in full, as in the Voucher Center */}
            <BillAttachmentPages attachments={ipc.attachments || []} onReady={markFilesReady} />
          </>
        )}

        {dossier && tab === 'contract' && dossier.contract && (
          <Sheet kicker="Sublet Contract" docNo={dossier.contract.contractNumber} title={dossier.contract.title}>
            <Facts rows={[
              ['Subcontractor', dossier.contractor?.name],
              ['Contract type', `${dossier.contract.contractType}-wise`],
              ['Contract value', pkr(dossier.contract.totalAmount)],
              ['Status', dossier.contract.status],
              ['Period', `${day(dossier.contract.startDate)} to ${day(dossier.contract.endDate)}`],
              ['Prepared by', dossier.contract.createdBy]
            ]} />
            {dossier.contract.notes && (<><Heading>Terms and notes</Heading><Typography sx={{ fontSize: 13.5, color: INK, whiteSpace: 'pre-wrap' }}>{dossier.contract.notes}</Typography></>)}
            {dossier.contractProgress && (
              <>
                <Heading>Contract position (PKR)</Heading>
                <Table size="small" sx={docTable}><TableBody>
                  {position(dossier.contractProgress).map(([k, v]) => <TableRow key={k}><TableCell>{k}</TableCell><TableCell align="right">{v}</TableCell></TableRow>)}
                </TableBody></Table>
              </>
            )}
            <Heading>{dossier.contract.contractType === 'Slab' ? 'Payment stages' : 'Bill of quantities'}</Heading>
            {dossier.contract.contractType === 'Slab' ? (
              <Table size="small" sx={docTable}>
                <TableHead><TableRow><TableCell>Stage</TableCell><TableCell>Activities covered</TableCell><TableCell align="right">Share</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                <TableBody>
                  {dossier.contract.slabs.map((s) => {
                    const current = s.name === ipc.checkRequest?.slab?.name;
                    return (
                      <TableRow key={s.name} sx={current ? { '& td': { fontWeight: 600 } } : undefined}>
                        <TableCell>{s.name}{current ? ' (this certificate)' : ''}</TableCell>
                        <TableCell>{s.activities.join(', ') || '—'}</TableCell>
                        <TableCell align="right">{s.percentage}%</TableCell>
                        <TableCell align="right">{money(s.amount)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            ) : (
              <Table size="small" sx={docTable}>
                <TableHead><TableRow><TableCell>Item</TableCell><TableCell>Unit</TableCell><TableCell align="right">Quantity</TableCell><TableCell align="right">Rate</TableCell><TableCell align="right">Amount</TableCell></TableRow></TableHead>
                <TableBody>
                  {dossier.contract.items.map((i, idx) => (
                    <TableRow key={idx}><TableCell>{i.title}</TableCell><TableCell>{i.unit}</TableCell><TableCell align="right">{money(i.quantity)}</TableCell><TableCell align="right">{money(i.unitPrice)}</TableCell><TableCell align="right">{money(i.amount)}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Sheet>
        )}

        {dossier && tab === 'check' && dossier.checkRequest && (() => {
          const cr = dossier.checkRequest;
          return (
            <Sheet kicker="Check Request" docNo={cr.checkRequestNumber} title={cr.title}>
              <Facts rows={[
                ['Claim', cr.claimType === 'Slab' ? `Payment stage “${cr.slab?.name || ''}”, ${cr.slab?.percentage || 0}%` : 'BOQ quantities'],
                ['Status', cr.status],
                cr.activity && ['Activity', cr.activity],
                ['Submitted', `${day(cr.submittedAt)}${cr.submittedBy ? `, ${cr.submittedBy}` : ''}`],
                ['Verified', `${day(cr.verifiedAt)}${cr.verifiedBy ? `, ${cr.verifiedBy}` : ''}`],
                ['Amount claimed', pkr(cr.claimedTotal)],
                ['Amount verified', pkr(cr.verifiedTotal)]
              ]} />
              {cr.verificationNotes && (<><Heading>Verification notes</Heading><Typography sx={{ fontSize: 13.5, color: INK }}>{cr.verificationNotes}</Typography></>)}
              <Heading>Supporting documents</Heading>
              <CheckRequestAttachmentsList attachments={cr.attachments || []} emptyText="None attached (raised before documents were required)" />
              {cr.items.length > 0 && (
                <>
                  <Heading>Quantities</Heading>
                  <Table size="small" sx={docTable}>
                    <TableHead><TableRow><TableCell>Item</TableCell><TableCell>Unit</TableCell><TableCell align="right">Claimed</TableCell><TableCell align="right">Verified</TableCell><TableCell align="right">Rate</TableCell><TableCell align="right">Verified amount</TableCell></TableRow></TableHead>
                    <TableBody>
                      {cr.items.map((i, idx) => (
                        <TableRow key={idx}>
                          <TableCell>{i.title}</TableCell><TableCell>{i.unit}</TableCell>
                          <TableCell align="right">{money(i.claimedQuantity)}</TableCell><TableCell align="right">{money(i.verifiedQuantity)}</TableCell>
                          <TableCell align="right">{money(i.unitPrice)}</TableCell><TableCell align="right">{money(i.verifiedAmount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </>
              )}
              {cr.verificationPhotoUrl && (
                <>
                  <Heading>Verification photograph</Heading>
                  <Link href={getImageUrl(cr.verificationPhotoUrl)} target="_blank" rel="noopener">
                    <Box component="img" src={getImageUrl(cr.verificationPhotoUrl)} alt="Verification" sx={{ maxWidth: '100%', maxHeight: 260, border: `1px solid ${RULE}` }} />
                  </Link>
                </>
              )}
            </Sheet>
          );
        })()}

        {dossier && tab === 'inspection' && dossier.inspections.map((r) => (
          <Sheet key={r._id} kicker="Inspection Report" docNo={r.reportNumber}>
            <Facts rows={[
              ['Status', r.status],
              ['Date of inspection', day(r.inspectionDate)],
              ['Location', r.location],
              r.claimType === 'Slab' && ['Stage inspected', `${r.slab?.name}, ${r.slab?.percentage}% (${pkr(r.slab?.amount)})`],
              r.claimType !== 'Slab' && ['Value inspected', pkr(r.inspectedTotal)]
            ]} />
            {r.remarks && (<><Heading>Remarks</Heading><Typography sx={{ fontSize: 13.5, color: INK }}>{r.remarks}</Typography></>)}
            {r.claimType !== 'Slab' && r.items.length > 0 && (
              <>
                <Heading>Measured quantities</Heading>
                <Table size="small" sx={docTable}>
                  <TableHead><TableRow><TableCell>Item</TableCell><TableCell align="right">Claimed</TableCell><TableCell align="right">Inspected</TableCell><TableCell align="right">Rate</TableCell></TableRow></TableHead>
                  <TableBody>
                    {r.items.map((i, idx) => (
                      <TableRow key={idx}><TableCell>{i.title}</TableCell><TableCell align="right">{money(i.claimedQuantity)} {i.unit}</TableCell><TableCell align="right">{money(i.inspectedQuantity)}</TableCell><TableCell align="right">{money(i.unitPrice)}</TableCell></TableRow>
                    ))}
                  </TableBody>
                </Table>
              </>
            )}
            <Heading>Inspectors</Heading>
            <Table size="small" sx={docTable}>
              <TableHead><TableRow><TableCell>Inspector</TableCell><TableCell>Observations</TableCell><TableCell>Status</TableCell><TableCell>Date &amp; Time</TableCell><TableCell align="center">Digital Signature</TableCell></TableRow></TableHead>
              <TableBody>
                {r.inspectors.map((i, idx) => (
                  <TableRow key={idx}>
                    <TableCell><strong>{i.name}</strong>{i.designation && <Typography component="div" sx={{ fontSize: 12, color: MUTED }}>{i.designation}</Typography>}</TableCell>
                    <TableCell sx={{ whiteSpace: 'pre-wrap' }}>{i.observations || '—'}</TableCell>
                    <TableCell>{i.status}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{i.actedAt ? dayjs(i.actedAt).format('DD-MMM-YYYY hh:mm A') : '—'}</TableCell>
                    <TableCell align="center">{i.signature ? <DigitalSignatureImage userOrPath={i.signature} alt={`${i.name} signature`} sx={{ maxHeight: 46, maxWidth: 140 }} /> : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Heading>Site photos and videos</Heading>
            {r.inspectors.some((i) => i.attachments.length > 0)
              ? r.inspectors.filter((i) => i.attachments.length > 0).map((i, idx) => (
                <Box key={idx} sx={{ mb: 2 }}>
                  <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }}>{i.name}</Typography>
                  <Evidence attachments={i.attachments} />
                </Box>
              ))
              : <Typography sx={{ fontSize: 13, color: MUTED }}>None attached.</Typography>}
          </Sheet>
        ))}

        {dossier && tab === 'history' && (
          <Sheet kicker="Payment History" docNo={ipc.invoiceNumber} title={`${dossier.contractor?.name || 'Subcontractor'} · ${dossier.subProject?.name || ''}`}>
            {dossier.previousIpcs.length ? (
              <Table size="small" sx={{ ...docTable, mt: 2 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Certificate</TableCell><TableCell>Type</TableCell><TableCell>Date</TableCell>
                    <TableCell align="right">Gross</TableCell><TableCell align="right">Retention</TableCell><TableCell align="right">Net</TableCell>
                    <TableCell>Status</TableCell><TableCell align="right">Paid</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {dossier.previousIpcs.map((h) => (
                    <TableRow key={h._id} sx={h.status === 'Cancelled' ? { '& td': { color: `${MUTED} !important`, textDecoration: 'line-through' } } : undefined}>
                      <TableCell>No. {String(h.ipcNumber || 1).padStart(2, '0')}<Typography component="div" sx={{ fontSize: 11.5, color: MUTED }}>{h.invoiceNumber}{h.sameContract ? ' · same contract' : ''}</Typography></TableCell>
                      <TableCell>{h.givenBeforeTovus ? 'Advance given before Tovus' : h.ipcKind || 'Work'}</TableCell>
                      <TableCell>{day(h.issueDate)}</TableCell>
                      <TableCell align="right">{money(h.grossAmount)}</TableCell>
                      <TableCell align="right">{money(h.retentionAmount)}</TableCell>
                      <TableCell align="right">{money(h.netPayableAmount)}</TableCell>
                      <TableCell>{h.status === 'Cancelled' ? 'Cancelled' : (h.approvalStatus || 'Draft')}</TableCell>
                      <TableCell align="right">{money(h.paidAmount)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow sx={{ '& td': { fontWeight: 600, borderTop: `2px solid ${INK}`, borderBottom: 0 } }}>
                    <TableCell colSpan={3}>Total, excluding cancelled</TableCell>
                    {['grossAmount', 'retentionAmount', 'netPayableAmount'].map((k) => (
                      <TableCell key={k} align="right">{money(dossier.previousIpcs.filter((h) => h.status !== 'Cancelled').reduce((t, h) => t + (h[k] || 0), 0))}</TableCell>
                    ))}
                    <TableCell />
                    <TableCell align="right">{money(dossier.previousIpcs.reduce((t, h) => t + (h.paidAmount || 0), 0))}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            ) : <Typography sx={{ fontSize: 13.5, color: MUTED, mt: 2 }}>This is the first certificate to this subcontractor on {dossier.subProject?.name}.</Typography>}
            {dossier.balances && (
              <>
                <Heading>Subcontractor account (PKR)</Heading>
                <Table size="small" sx={docTable}><TableBody>
                  {[
                    ['Retention held on approved certificates', dossier.balances.retentionHeld],
                    ['Retention released', dossier.balances.retentionReleased],
                    ['Advance paid', dossier.balances.advancePaid],
                    ...(dossier.balances.advanceBeforeTovus > 0 ? [['of which given before Tovus', dossier.balances.advanceBeforeTovus]] : []),
                    ['Advance outstanding', dossier.balances.advanceOutstanding]
                  ].map(([k, v]) => <TableRow key={k}><TableCell>{k}</TableCell><TableCell align="right">{money(v)}</TableCell></TableRow>)}
                  {dossier.finance && <TableRow><TableCell>Finance bill {dossier.finance.billNumber}, paid</TableCell><TableCell align="right">{money(dossier.finance.paid)}</TableCell></TableRow>}
                </TableBody></Table>
              </>
            )}
          </Sheet>
        )}

        {dossier && tab === 'project' && (
          <>
            {[['Main Project', dossier.mainProject], ['Sub Project', dossier.subProject]].filter(([, p]) => p).map(([k, p]) => (
              <Sheet key={k} kicker={k} docNo={p.projectNumber} title={p.name}>
                <Facts rows={[
                  ['Status', p.status],
                  p.projectType && ['Type', p.projectType],
                  ['Location', [p.street && (/^\d/.test(String(p.street)) ? `Street ${p.street}` : p.street), p.sector, p.society].filter(Boolean).join(', ')],
                  ['Schedule', `${day(p.startDate)} to ${day(p.expectedEndDate)}`],
                  p.overallProgress != null && ['Progress', `${p.overallProgress}%`],
                  p.contractValue > 0 && ['Contract value', pkr(p.contractValue)],
                  p.clientName && ['Client', p.clientName]
                ]} />
              </Sheet>
            ))}
            <Sheet kicker="Project Documents" title={documents.length ? `${documents.length} document(s)` : 'No documents'}>
              {documents.length ? (
                <Table size="small" sx={{ ...docTable, mt: 2 }}>
                  <TableHead><TableRow><TableCell>Document</TableCell><TableCell>Category</TableCell><TableCell>Project</TableCell><TableCell>Uploaded</TableCell></TableRow></TableHead>
                  <TableBody>
                    {documents.map((doc) => (
                      <TableRow key={doc._id}>
                        <TableCell><Link href={getImageUrl(doc.url)} target="_blank" rel="noopener" color="inherit" underline="always">{doc.name}</Link></TableCell>
                        <TableCell>{doc.category}</TableCell><TableCell>{doc.owner}</TableCell>
                        <TableCell>{day(doc.uploadedAt)}{doc.uploadedBy ? `, ${doc.uploadedBy}` : ''}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : <Typography sx={{ fontSize: 13.5, color: MUTED, mt: 2 }}>Nothing has been uploaded on the Main or Sub Project yet.</Typography>}
            </Sheet>
          </>
        )}

        {dossier && tab === 'approvals' && (
          <Sheet kicker="Approvals" docNo={ipc.invoiceNumber} title={ipcStageText(ipc)}>
            <Box sx={{ mt: 3 }}><IpcApprovalTrail ipc={ipc} /></Box>
          </Sheet>
        )}
      </Box>
      </CompanyContext.Provider>

      {ipc && actions && (
        <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ px: 3, py: 1.5, borderTop: `1px solid ${RULE}` }}>
          {actions(ipc)}
        </Stack>
      )}
    </Dialog>
  );
}
