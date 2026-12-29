import dayjs from 'dayjs';
import { numberToWords } from '../../utils/numberToWords';
import { brandPrintHtml } from '../../utils/tovusPrintBrand';
import { approvalTableHtml, companyHtml, escHtml as esc, factsHtml, projectDocumentHtml } from './projectDocumentStyle';

/**
 * The Main Project budget as one self-contained HTML document (same style as the IPC certificate).
 * Shown in an iframe on the budget page, the approvers' page and in every IPC review file; "Print" prints the same page.
 *
 * Input shape (from the IPC dossier's `budget`, or `budgetDocFromView` for the budget request API):
 * { documentNo, status, amount, purpose, notes, revision, preparedByName, submittedAt, approvedAt,
 *   lines: [{ name, scope, utilized, amount }],   (utilized = spent before the ERP; total = utilized + amount) approvers: [{ role, name, designation, status, remarks, signature, actedAt }],
 *   project: { name, projectNumber, projectType, contractBasis, society, sector, address, startDate, expectedEndDate, clientName } }
 */

const money = (v) => new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(v || 0));
const day = (d) => (d ? dayjs(d).format('DD MMM YYYY') : '—');
const para = (text) => esc(text).replace(/\n/g, '<br>');

export const BUDGET_STATUS_TEXT = {
  Draft: 'Draft — not submitted',
  Submitted: 'In approval',
  Approved: 'Approved'
};

/** Budget request API view → document shape */
export const budgetDocFromView = (view) => {
  const r = view?.request || {};
  // A revision of an approved budget: show what each line was approved at before
  const before = view?.approved && view?.status !== 'Approved'
    ? new Map((view.approved.lines || []).map((l) => [String(l.subProject), Number(l.amount) || 0]))
    : null;
  // What the project team asked for, before approvers cut or added
  const requested = new Map((r.submittedLines || []).map((l) => [String(l.subProject), Number(l.amount) || 0]));
  const lines = (r.lines || [])
    .filter((l) => Number(l.amount) > 0 || Number(l.utilized) > 0 || l.scope || before?.get(String(l.subProject)) || requested.get(String(l.subProject)))
    .map((l) => ({
      ...l,
      ...(before ? { previous: before.get(String(l.subProject)) || 0 } : {}),
      ...(requested.has(String(l.subProject)) ? { requested: requested.get(String(l.subProject)) } : {})
    }));
  return {
    documentNo: view?.documentNo,
    status: view?.status,
    amount: view?.status === 'Approved' || view?.status === 'Submitted'
      ? view.amount
      : lines.reduce((t, l) => t + (Number(l.amount) || 0), 0),
    purpose: r.purpose,
    notes: r.notes,
    revision: r.revision || 0,
    preparedByName: r.preparedByName,
    submittedAt: r.submittedAt,
    approvedAt: view?.approvedAt,
    lines,
    approvers: r.approvers || [],
    returned: r.returned?.at ? r.returned : null,
    previousTotal: before ? Number(view.approved.amount) || 0 : null,
    previousNo: before ? view.approvedDocumentNo : null,
    project: view?.project || {},
    company: view?.company || null
  };
};

/** @param {object} b budget document (see top) @param {{ print?: boolean, company?: object }} opts */
export const budgetDocumentHtml = (b, { print = false, company = null } = {}) => {
  const co = company || b.company || {};
  const p = b.project || {};
  const total = (b.lines || []).reduce((t, l) => t + (Number(l.amount) || 0), 0) || b.amount;
  // Ongoing projects: what was already utilized before the ERP, shown next to the remaining budget
  const utilizedTotal = (b.lines || []).reduce((t, l) => t + (Number(l.utilized) || 0), 0);
  const hasUtilized = utilizedTotal > 0;
  const grandTotal = total + utilizedTotal;
  const firstWaiting = b.status === 'Submitted' ? (b.approvers || []).findIndex((a) => a.status === 'Pending') : -1;

  // Revisions show the approved amount before and the change on every line
  const isRevision = b.previousTotal != null;
  const change = (now, was) => {
    const d = (Number(now) || 0) - (Number(was) || 0);
    if (!d) return '<span class="muted">—</span>';
    return `<span style="font-weight:600;color:${d > 0 ? '#b45309' : '#15803d'}">${d > 0 ? '+' : '−'}${money(Math.abs(d))}</span>`;
  };
  // Approvers cut or added: show what was asked for next to the amount now
  const adjusted = (b.lines || []).some((l) => l.requested != null && Math.abs((Number(l.requested) || 0) - (Number(l.amount) || 0)) >= 0.005);
  const requestedTotal = (b.lines || []).reduce((t, l) => t + (Number(l.requested ?? l.amount) || 0), 0);
  const amountHead = hasUtilized
    ? (b.status === 'Approved' ? 'Remaining approved (PKR)' : adjusted ? 'Remaining after changes (PKR)' : isRevision ? 'Revised remaining (PKR)' : 'Remaining budget (PKR)')
    : (b.status === 'Approved' ? 'Approved (PKR)' : adjusted ? 'After changes (PKR)' : isRevision ? 'Revised (PKR)' : 'Budget (PKR)');
  const showShare = !(isRevision || adjusted);
  const lines = (b.lines || []).length
    ? `<table><thead><tr><th style="width:28px">#</th><th>Sub project</th><th>Scope of work covered</th>
        ${hasUtilized ? '<th class="r">Already utilized</th>' : ''}
        ${isRevision ? '<th class="r">Approved before</th>' : ''}
        ${adjusted ? '<th class="r">Requested</th>' : ''}
        ${isRevision ? '<th class="r">Change</th>' : ''}
        <th class="r">${amountHead}</th>${hasUtilized ? '<th class="r">Total budget</th>' : ''}${showShare ? '<th class="r">Share</th>' : ''}</tr></thead><tbody>
      ${b.lines.map((l, i) => `<tr><td class="muted">${i + 1}</td>
        <td style="font-weight:600">${esc(l.name)}${isRevision && !l.previous ? ' <span class="chip wait">NEW</span>' : ''}</td>
        <td>${para(l.scope) || '<span class="muted">—</span>'}</td>
        ${hasUtilized ? `<td class="r muted">${Number(l.utilized) ? money(l.utilized) : '—'}</td>` : ''}
        ${isRevision ? `<td class="r muted">${l.previous ? money(l.previous) : '—'}</td>` : ''}
        ${adjusted ? `<td class="r muted">${money(l.requested ?? l.amount)}</td>` : ''}
        ${isRevision ? `<td class="r">${change(l.amount, l.previous)}</td>` : ''}
        <td class="r"${adjusted && Math.abs((Number(l.requested ?? l.amount) || 0) - (Number(l.amount) || 0)) >= 0.005 ? ' style="font-weight:700"' : ''}>${money(l.amount)}</td>
        ${hasUtilized ? `<td class="r" style="font-weight:600">${money((Number(l.utilized) || 0) + (Number(l.amount) || 0))}</td>` : ''}
        ${showShare ? `<td class="r muted">${grandTotal ? Math.round((((Number(l.utilized) || 0) + (Number(l.amount) || 0)) / grandTotal) * 100) : 0}%</td>` : ''}</tr>`).join('')}
      <tr class="total"><td colspan="3">${isRevision || adjusted || b.status === 'Approved' ? 'Total' : 'Total budget requested'}</td>
        ${hasUtilized ? `<td class="r">${money(utilizedTotal)}</td>` : ''}
        ${isRevision ? `<td class="r">${money(b.previousTotal)}</td>` : ''}
        ${adjusted ? `<td class="r muted">${money(requestedTotal)}</td>` : ''}
        ${isRevision ? `<td class="r">${change(total, b.previousTotal)}</td>` : ''}
        <td class="r">${money(total)}</td>${hasUtilized ? `<td class="r">${money(grandTotal)}</td>` : ''}${showShare ? '<td></td>' : ''}</tr>
      </tbody></table>`
    : '<p class="text muted">No sub project lines yet.</p>';

  const approvals = (b.approvers || []).map((a, i) => ({
    role: a.role,
    name: a.name,
    sub: a.designation && a.designation !== a.role ? a.designation : '',
    status: a.status === 'Approved' ? 'Approved' : a.status === 'Rejected' ? 'Returned' : i === firstWaiting ? 'Pending approval' : 'Pending',
    at: a.status !== 'Pending' ? a.actedAt : null,
    signature: a.signature,
    noteHtml: `${(a.changes || []).length ? `<div class="rem"><b>Changed:</b> ${a.changes.map((c) => `${esc(c.name)} ${money(c.from)} → ${money(c.to)}`).join('; ')}</div>` : ''}${a.remarks ? `<div class="rem">Remarks: ${esc(a.remarks)}</div>` : ''}`
  }));

  const body = `
    ${companyHtml(co)}
    ${factsHtml([
      ['Budget No.', b.documentNo],
      ['Project No.', p.projectNumber],
      ['Project', p.name, true],
      ['Location', [...new Set([p.society, p.sector, p.address].filter(Boolean))].join(', ')],
      ['Type', [p.projectType, p.contractBasis && (p.contractBasis === 'Slab' ? 'Slab-wise contracts' : 'BOQ-wise contracts')].filter(Boolean).join(', ')],
      ['Timeline', `${day(p.startDate)} to ${day(p.expectedEndDate)}`],
      p.clientName && ['Client', p.clientName],
      ['Prepared By', b.preparedByName],
      ['Submitted', day(b.submittedAt)],
      ['Revision', b.revision ? String(b.revision) : ''],
      ['Status', `${BUDGET_STATUS_TEXT[b.status] || b.status || ''}${b.status === 'Approved' && b.approvedAt ? `, ${day(b.approvedAt)}` : ''}`]
    ])}

    ${isRevision ? `<div class="returned rev"><b>Revision of ${esc(b.previousNo || 'the approved budget')}</b> (${money(b.previousTotal)} approved). The approved budget stays in force until this revision is approved.</div>` : ''}
    <h2>Purpose and scope</h2>
    <p class="text">${para(b.purpose) || '<span class="muted">Not written yet.</span>'}</p>

    <h2>Budget by sub project</h2>
    ${lines}
    ${hasUtilized ? `<p class="text" style="margin-top:10px;font-size:12px"><b>Total budget ${money(grandTotal)}</b> = already utilized ${money(utilizedTotal)} (spent before this project came into the ERP) + remaining ${money(total)} (available for new contracts).</p>` : ''}
    <div class="words">Total${hasUtilized ? ' budget' : ''} in words: <b>${esc(numberToWords(Math.round(grandTotal || 0)))}</b></div>
    <p class="text muted" style="margin-top:8px;font-size:11px">Approvers may cut or add amounts; the amounts after the final (CEO) approval are the budget. Each sub project receives its amount as its budget, and its sublet contracts cannot exceed it.</p>

    ${b.notes ? `<h2>Assumptions and remarks</h2><p class="text">${para(b.notes)}</p>` : ''}

    <h2>Approval Authorities</h2>
    <p class="text muted" style="margin-bottom:8px;font-size:11.5px">Approved one after another in the order below; the last signature puts the budget in force.</p>
    ${b.returned ? `<div class="returned"><b>Returned by ${esc(b.returned.name)} (${esc(b.returned.role)}) on ${day(b.returned.at)}:</b> ${esc(b.returned.remarks)}</div>` : ''}
    ${approvals.length ? approvalTableHtml(approvals) : '<p class="text muted">No approvers chosen yet.</p>'}`;

  return projectDocumentHtml({ title: 'Project Budget Approval', docRef: b.documentNo, company: co, body, print });
};

/** Opens the budget document in a print window; false when pop-ups are blocked */
export const printBudgetDocument = (b, opts = {}) => {
  const w = window.open('', '_blank', 'width=960,height=1100');
  if (!w) return false;
  w.document.open();
  w.document.write(brandPrintHtml(budgetDocumentHtml(b, { ...opts, print: true }), { title: 'Project Budget Approval', docRef: b?.documentNo, company: opts.company || b?.company })); // Tovus ERP branded print
  w.document.close();
  return true;
};
