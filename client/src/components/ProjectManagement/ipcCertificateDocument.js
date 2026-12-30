import dayjs from 'dayjs';
import { numberToWords } from '../../utils/numberToWords';
import { ipcStageText, ipcStagesFor } from './IpcApprovalTrail';
import { brandPrintHtml } from '../../utils/tovusPrintBrand';
import { approvalTableHtml, companyHtml, escHtml as esc, factsHtml, projectDocumentHtml } from './projectDocumentStyle';

/**
 * The payment certificate as one self-contained HTML document. The review dialog shows it in an iframe and
 * "Print certificate" prints the same page, so screen and paper always match.
 */

export const money = (v) => new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(v || 0));
export const pkr = (v) => `PKR ${money(v)}`;
export const day = (d) => (d ? dayjs(d).format('DD MMM YYYY') : '—');
export const person = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : (u || ''));

export const certificateTitle = (ipc) => {
  if (ipc?.invoiceType === 'Client_Invoice') return 'Client Invoice';
  if (ipc?.givenBeforeTovus) return 'Record of Advance Given Before Tovus';
  if (ipc?.ipcKind === 'Advance') return 'Advance Payment Certificate';
  if (ipc?.ipcKind === 'Retention Release') return 'Retention Release Certificate';
  return 'Interim Payment Certificate';
};

export const AFTER_DEDUCTIONS_LABEL = 'Amount after retention & advance';

/**
 * WHT is cut on what is left after retention and advance recovery. `after` is that amount, or null when there
 * is nothing to show apart from the gross. IPCs made before this rule had WHT on the gross: `note` says so.
 */
export const whtBasis = ({ gross, retention, advance, wht, percent }) => {
  const n = (v) => Number(v) || 0;
  if (!(n(wht) > 0) || !(n(retention) + n(advance) > 0)) return { after: null, note: '' };
  const after = Math.round((n(gross) - n(retention) - n(advance)) * 100) / 100;
  const off = (base) => Math.abs((base * n(percent)) / 100 - n(wht));
  return { after, note: off(n(gross)) < off(after) ? ' on gross' : '' };
};

export const ipcWhtBasis = (ipc) => whtBasis({
  gross: ipc.grossAmount || ipc.invoiceAmount, retention: ipc.retentionAmount, advance: ipc.advanceRecoveryAmount,
  wht: ipc.whtAmount, percent: ipc.whtPercentage
});

/** Deduction lines (only those that apply): [label, amount, is a deduction, is a subtotal] */
export const moneyLines = (ipc) => [
  ['Gross value certified', ipc.grossAmount, false],
  [`Retention @ ${ipc.retentionPercentage || 0}%`, ipc.retentionAmount, true],
  ['Advance recovery', ipc.advanceRecoveryAmount, true],
  ...(ipcWhtBasis(ipc).after !== null ? [[AFTER_DEDUCTIONS_LABEL, ipcWhtBasis(ipc).after, false, true]] : []),
  [`Withholding tax @ ${ipc.whtPercentage || 0}%${ipcWhtBasis(ipc).note} (at payment)`, ipc.whtAmount, true],
  [`Settled in property (barter ${ipc.propertyPercent || 0}%)`, ipc.propertySettlementAmount, true]
].filter(([, v, neg]) => !neg || Number(v) > 0);

export const signatories = (ipc) => [
  // The initiator's signature goes on once they submit it themselves
  {
    role: ipc.invoiceType === 'Client_Invoice' ? 'Prepared by' : 'Initiator',
    status: ipc.submittedAt ? 'Submitted' : 'Draft',
    user: ipc.createdBy,
    at: ipc.submittedAt || ipc.createdAt,
    signature: ipc.submittedAt && String(ipc.submittedBy?._id || ipc.submittedBy || '') === String(ipc.createdBy?._id || '')
      ? ipc.createdBy?.digitalSignature : ''
  },
  // Named as soon as they are picked, signed and dated once they approve
  ...(ipcStagesFor(ipc).some((s) => s.status === 'Pending Approver')
    ? [{ role: 'Approver', stage: 'Pending Approver', user: ipc.approver, at: ipc.approverApprovedAt, signature: ipc.approverApprovedAt ? ipc.approverSignature : '' }]
    : []),
  ...(ipc.givenBeforeTovus ? [] : [
    { role: 'Pre-Audit', stage: 'Pending Audit', user: ipc.preAuditInitialApprovedBy, at: ipc.preAuditInitialApprovedAt },
    { role: 'Audit Director', stage: 'Forwarded to Audit Director', user: ipc.auditApprovedBy, at: ipc.auditApprovedAt },
    { role: 'CEO', stage: 'Forwarded to CEO', user: ipc.ceoApprovedBy, at: ipc.ceoApprovedAt }
  ])
].map((s) => {
  const rejected = ipc.approvalStatus === 'Rejected' && s.stage && s.stage === ipc.returnedFromStatus;
  return {
    ...s,
    user: rejected ? (ipc.rejection?.by || s.user) : s.user,
    at: rejected ? ipc.rejection?.at : s.at,
    status: s.status || (rejected ? 'Rejected' : s.at ? 'Approved' : ipc.approvalStatus === s.stage ? 'Pending approval' : 'Pending'),
    signature: s.signature ?? s.user?.digitalSignature
  };
});

/** Supporting documents that travel with the certificate */
export const enclosures = (d) => [
  d.budget && `Project Budget Approval ${d.budget.documentNo}, ${pkr((Number(d.budget.amount) || 0) + (Number(d.budget.utilized) || 0))}${Number(d.budget.utilized) > 0 ? ` (${pkr(d.budget.utilized)} already utilized before the ERP + ${pkr(d.budget.amount)} remaining)` : ''}${d.budget.status === 'Approved' ? `, approved ${day(d.budget.approvedAt)}` : ' (not yet approved)'}`,
  d.contract && `Sublet Contract ${d.contract.contractNumber}, ${d.contract.title} (${d.contract.contractType}-wise, ${pkr(d.contract.totalAmount)})`,
  d.checkRequest && `Check Request ${d.checkRequest.checkRequestNumber}, verified ${day(d.checkRequest.verifiedAt)}${d.checkRequest.verifiedBy ? ` by ${d.checkRequest.verifiedBy}` : ''}${d.checkRequest.attachments?.length ? `, with ${d.checkRequest.attachments.length} supporting document(s)` : ''}`,
  ...d.inspections.map((r) => {
    const files = r.inspectors.reduce((t, i) => t + i.attachments.length, 0);
    return `Inspection Report ${r.reportNumber}, ${r.status.toLowerCase()} ${day(r.inspectionDate)}${files ? `, with ${files} site photographs / videos` : ''}`;
  }),
  ...(d.ipc?.attachments || []).map((a) => a.originalName || 'Attachment'),
  d.previousIpcs.length && `Statement of ${d.previousIpcs.length} earlier certificate(s) to this subcontractor`,
  ...[...(d.mainProject?.documents || []), ...(d.subProject?.documents || [])].map((doc) => `${doc.name} (${doc.category})`)
].filter(Boolean);

/**
 * @param {object} d dossier from GET /ipcs/:id/dossier
 * @param {{ print?: boolean }} opts print adds the auto-print script and drops the grey screen backdrop
 */
export const ipcCertificateHtml = (d, { print = false } = {}) => {
  const { ipc } = d;
  const isClient = ipc.invoiceType === 'Client_Invoice';
  const isAdvance = ipc.ipcKind === 'Advance';
  const isBefore = Boolean(ipc.givenBeforeTovus);
  const isRelease = ipc.ipcKind === 'Retention Release';
  // An advance given before Tovus is a record: nothing is payable, the words state the advance itself
  const net = ipc.givenBeforeTovus ? 0 : ipc.netPayableAmount || ipc.invoiceAmount;
  const oldAdvance = Number(ipc.advanceRecoveryAmount) > 0 ? Number(d.balances?.advanceBeforeTovus) || 0 : 0;
  const p = d.contractProgress;
  const co = d.company || {};
  const street = String(d.subProject?.street || '').trim();
  const location = [street && (/^\d/.test(street) ? `Street ${street}` : street), d.subProject?.sector, d.subProject?.society].filter(Boolean).join(', ');
  const contractName = d.contract ? `${d.contract.contractNumber}${d.contract.title ? `, ${d.contract.title}` : ''}` : '';

  const facts = factsHtml([
    ['Certificate No.', isClient ? ipc.invoiceNumber : `${String(ipc.ipcNumber || 1).padStart(2, '0')} (${ipc.invoiceNumber})`],
    ['Date', day(ipc.issueDate)],
    d.mainProject && ['Main Project', d.mainProject.name],
    [d.mainProject ? 'Sub Project' : 'Project', d.subProject?.name],
    ['Location', location],
    [isClient ? 'Client' : 'Subcontractor', isClient ? ipc.clientName : d.contractor?.name],
    !isClient && ['NTN / CNIC', d.contractor?.ntnCnic],
    !isClient && ['Phone', d.contractor?.phone],
    d.contract && ['Contract', contractName, true],
    d.checkRequest && ['Check Request', `${d.checkRequest.checkRequestNumber}, verified ${day(d.checkRequest.verifiedAt)}${d.checkRequest.verifiedBy ? ` by ${d.checkRequest.verifiedBy}` : ''}`, true],
    isBefore && ['Date given', ipc.givenOn ? day(ipc.givenOn) : 'Not known'],
    ['Status', ipcStageText(ipc), true],
    ipc.description && ['Remarks', ipc.description, true]
  ]);

  const lump = (rows, amountHead) => `<table><thead><tr>${rows.map(([h, , cls]) => `<th class="${cls || ''}">${esc(h)}</th>`).join('')}<th class="r">${esc(amountHead)}</th></tr></thead>
    <tbody><tr>${rows.map(([, v, cls]) => `<td class="${cls || ''}">${esc(v)}</td>`).join('')}<td class="r"><b>${money(ipc.grossAmount)}</b></td></tr></tbody></table>`;
  const work = (ipc.items || []).length
    ? `<table><thead><tr><th>S#</th><th>Description of work</th><th>Unit</th><th class="r">Previous</th><th class="r">This period</th><th class="r">To date</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>
      ${ipc.items.map((i, idx) => `<tr><td>${idx + 1}</td><td>${esc(i.title || i.description)}</td><td>${esc(i.unit)}</td>
        <td class="r">${money(i.previousQuantity)}</td><td class="r">${money(i.currentQuantity)}</td><td class="r">${money(i.cumulativeQuantity)}</td>
        <td class="r">${money(i.unitPrice)}</td><td class="r">${money(i.currentAmount)}</td></tr>`).join('')}
      <tr class="total"><td colspan="7">Total this period</td><td class="r">${money(ipc.grossAmount)}</td></tr>
      </tbody></table>`
    : isAdvance
      ? lump([
        ['Description', isBefore ? 'Mobilisation advance given before Tovus, still to be recovered' : 'Mobilisation advance against the sublet contract'],
        ['Contract value', money(d.contract?.totalAmount), 'r'],
        ['Recovery from each work certificate', `${ipc.advanceRecoveryPercent || 0}%`, 'r']
      ], 'Advance (PKR)')
      : isRelease
        ? lump([['Description', 'Release of retention held on earlier approved work certificates']], 'Amount (PKR)')
        : lump([
          ['Payment stage', ipc.checkRequest?.slab?.name || '—'],
          ['Share of contract', `${ipc.checkRequest?.slab?.percentage || 0}%`, 'r']
        ], 'Amount (PKR)');

  const position = p && (isAdvance || isRelease) ? [
    // An advance or a retention release is not certified work, so it has no line of its own here
    ['Contract value', p.contractValue],
    [`Work certified to date${p.percent != null ? ` (${p.percent}%)` : ''}`, p.certifiedToDate],
    ['Balance of contract', p.remaining, 'strong']
  ] : p ? [
    ['Contract value', p.contractValue],
    ['Certified previously', p.certifiedApproved + p.certifiedInApproval],
    ['This certificate', p.thisIpc],
    [`Certified to date${p.percent != null ? ` (${p.percent}%)` : ''}`, p.certifiedToDate, 'strong'],
    ['Balance of contract', p.remaining]
  ] : [];

  const statement = isClient
    ? 'Certified that the work billed above has been executed and verified, and that the amount stated is receivable from the client.'
    : isBefore
      ? `Confirmed that the advance stated above was given to the subcontractor before the contract was entered in Tovus. This is a record only and nothing is payable on it. It will be recovered at ${ipc.advanceRecoveryPercent || 0}% of each later work certificate, or as entered on the certificate.`
    : isAdvance
      ? `Certified that the advance stated above is payable to the subcontractor under the sublet contract, and will be recovered at ${ipc.advanceRecoveryPercent || 0}% of each later work certificate.`
      : isRelease
        ? 'Certified that the retention stated above was held on earlier approved certificates and is now due for release to the subcontractor.'
        : 'Certified that the work stated above has been measured and verified in accordance with the sublet contract, and that the net amount shown is due to the subcontractor after the deductions listed.';

  const heading = isAdvance ? 'Advance' : isRelease ? 'Retention release' : 'Valuation of work';
  const netLabel = isBefore ? 'Payable now' : isClient ? 'Amount receivable' : Number(ipc.propertySettlementAmount) > 0 ? 'Net cash payable' : 'Net amount payable';

  const body = `
    ${companyHtml(co)}
    ${facts}

    <h2>${heading}</h2>
    ${work}

    <div class="cols"${position.length ? '' : ' style="grid-template-columns:1fr"'}>
      ${position.length ? `<div>
        <h2>Contract position (PKR)</h2>
        <table><tbody>${position.map(([l, v, cls]) => `<tr class="${cls || ''}"><td>${esc(l)}</td><td class="r">${money(v)}</td></tr>`).join('')}</tbody></table>
      </div>` : ''}
      <div>
        <h2>Amount ${isBefore ? 'given' : isClient ? 'receivable' : 'payable'} (PKR)</h2>
        <table><tbody>
          ${moneyLines(ipc).map(([l, v, neg, sub]) => `<tr${sub ? ' style="font-weight:700"' : ''}><td>${esc(neg ? `Less: ${l}` : sub ? l : (isAdvance ? 'Advance amount' : isRelease ? 'Retention released' : l))}</td><td class="r">${neg ? `(${money(v)})` : money(v)}</td></tr>`).join('')}
          <tr class="total"><td>${netLabel}</td><td class="r">${money(net)}</td></tr>
        </tbody></table>
      </div>
    </div>
    <div class="words"><b>Amount in words:</b> ${esc(numberToWords(Math.round((ipc.givenBeforeTovus ? ipc.grossAmount : net) || 0)))}</div>

    ${oldAdvance ? `<p style="margin-top:10px"><b>Note:</b> the advance recovery includes an advance of ${pkr(oldAdvance)} given before Tovus. It was recorded and signed by its approver, and was not paid through Tovus.</p>` : ''}

    <h2>Certification</h2>
    <p>${statement}</p>

    <h2>Approval Authorities</h2>
    ${approvalTableHtml(signatories(ipc).map((s) => ({ ...s, name: person(s.user) })))}

    <h2>Enclosures</h2>
    <ol>${enclosures(d).map((e) => `<li>${esc(e)}</li>`).join('') || '<li>None</li>'}</ol>`;

  return projectDocumentHtml({ title: certificateTitle(ipc), docRef: ipc.invoiceNumber, company: co, body, print });
};

/** Opens the certificate in a print window; false when pop-ups are blocked */
export const printIpcCertificate = (d) => {
  const w = window.open('', '_blank', 'width=960,height=1100');
  if (!w) return false;
  w.document.open();
  w.document.write(brandPrintHtml(ipcCertificateHtml(d, { print: true }), { title: certificateTitle(d.ipc), docRef: d.ipc.invoiceNumber, company: d.company })); // Tovus ERP branded print
  w.document.close();
  return true;
};
