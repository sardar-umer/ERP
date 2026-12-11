import { brandPrintHtml } from './tovusPrintBrand';
import {
  applyTovusPdfFooters,
  drawTovusPdfHeaderWithInfo,
  preloadTovusLogo,
  withTovusFooterSpace
} from './tovusPdfBrand';

/**
 * EOBI employees list (Finance → EOBI Payments → Employees): Tovus-branded print and PDF.
 * info = { company, period, ref, owed }  — ref = voucher no. of the EOBI payment, if any
 * rows = [{ employeeId, name, cnic, employeeShare, employerShare, total }]
 */

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = (v) => Math.round(Number(v) || 0).toLocaleString('en-PK');
const totalsOf = (rows) => rows.reduce((t, r) => ({
  employeeShare: t.employeeShare + (Number(r.employeeShare) || 0),
  employerShare: t.employerShare + (Number(r.employerShare) || 0),
  total: t.total + (Number(r.total) || 0)
}), { employeeShare: 0, employerShare: 0, total: 0 });

const subtitle = ({ period, ref, owed }) => [
  period ? `Month: ${period}` : '',
  ref ? `EOBI payment: ${ref}` : (owed ? 'Owed (not yet paid)' : '')
].filter(Boolean).join('   ·   ');

const docRefOf = ({ ref, period }) => ref || period || '';

export const eobiEmployeesFileName = ({ company, period, ref }) =>
  `EOBI-employees-${[company, period, ref].filter(Boolean).join('-')}`.replace(/[^A-Za-z0-9]+/g, '-').replace(/-+$/, '');

/** Opens the branded print in a new window. Returns false when the pop-up is blocked. */
export const printEobiEmployees = (info, rows) => {
  const t = totalsOf(rows);
  const body = `
<div style="text-align:center;margin:0 0 10px">
  <div style="font-size:15px;font-weight:bold">${esc(info.company || '')}</div>
  <div style="font-size:12px">${esc(subtitle(info))}</div>
</div>
<table style="width:100%;border-collapse:collapse" border="1" cellpadding="4">
<thead><tr style="background:#f0f0f0">
  <th style="width:28px">#</th><th>Employee ID</th><th style="text-align:left">Name</th><th>CNIC</th>
  <th style="text-align:right">Employee share</th><th style="text-align:right">Employer share</th><th style="text-align:right">Total</th>
</tr></thead>
<tbody>
${rows.map((r, i) => `<tr>
  <td align="center">${i + 1}</td><td align="center">${esc(r.employeeId)}</td><td>${esc(r.name)}</td><td align="center">${esc(r.cnic || '—')}</td>
  <td align="right">${n(r.employeeShare)}</td><td align="right">${n(r.employerShare)}</td><td align="right">${n(r.total)}</td>
</tr>`).join('')}
<tr style="font-weight:bold;background:#f7f7f7">
  <td colspan="4">Total (${rows.length} employee${rows.length === 1 ? '' : 's'})</td>
  <td align="right">${n(t.employeeShare)}</td><td align="right">${n(t.employerShare)}</td><td align="right">${n(t.total)}</td>
</tr>
</tbody></table>
<p style="margin:8px 0 0;font-size:10.5px">Employee share is deducted from salary; employer share is paid by the company. Amounts in PKR.</p>`;
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(brandPrintHtml(
    `<!DOCTYPE html><html><head><title>${esc(eobiEmployeesFileName(info))}</title></head><body>${body}</body></html>`,
    { title: 'EOBI Employees', docRef: docRefOf(info) }
  ));
  w.document.close();
  w.onload = () => { w.focus(); w.print(); };
  return true;
};

/** Builds the branded A4 PDF (jsPDF). Returns the jsPDF document; `save` downloads it. */
export const buildEobiEmployeesPdf = async (info, rows, { jsPDF: JsPdfArg, autoTable: autoTableArg } = {}) => {
  const JsPDF = JsPdfArg || (await import('jspdf')).default;
  const autoTable = withTovusFooterSpace(autoTableArg || (await import('jspdf-autotable')).default);
  await preloadTovusLogo();
  const doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const y = drawTovusPdfHeaderWithInfo(doc, {
    title: 'EOBI Employees',
    lines: [
      info.company || '',
      subtitle(info),
      `Generated: ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`
    ]
  });
  const t = totalsOf(rows);
  autoTable(doc, {
    startY: y,
    head: [['#', 'Employee ID', 'Name', 'CNIC', 'Employee share', 'Employer share', 'Total']],
    body: rows.map((r, i) => [i + 1, r.employeeId || '', r.name || '', r.cnic || '—', n(r.employeeShare), n(r.employerShare), n(r.total)]),
    foot: [[{ content: `Total (${rows.length} employee${rows.length === 1 ? '' : 's'})`, colSpan: 4 }, n(t.employeeShare), n(t.employerShare), n(t.total)]],
    showFoot: 'lastPage',
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 1.8, textColor: [0, 0, 0], lineColor: [120, 120, 120], lineWidth: 0.1 },
    headStyles: { fillColor: [235, 235, 235], textColor: [0, 0, 0], fontStyle: 'bold' },
    footStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontStyle: 'bold' },
    columnStyles: {
      0: { halign: 'center', cellWidth: 9 },
      1: { halign: 'center', cellWidth: 22 },
      3: { halign: 'center', cellWidth: 32 },
      4: { halign: 'right', cellWidth: 26 },
      5: { halign: 'right', cellWidth: 26 },
      6: { halign: 'right', cellWidth: 24 }
    },
    // headers and totals line up with their column (amounts right, ID / CNIC centred)
    didParseCell: (data) => {
      const align = { 0: 'center', 1: 'center', 3: 'center', 4: 'right', 5: 'right', 6: 'right' }[data.column.index];
      if (align && !(data.section === 'foot' && data.column.index === 0)) data.cell.styles.halign = align;
    },
    margin: { left: 14, right: 14 }
  });
  const endY = doc.lastAutoTable.finalY + 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(0, 0, 0);
  if (endY < doc.internal.pageSize.getHeight() - 40) {
    doc.text('Employee share is deducted from salary; employer share is paid by the company. Amounts in PKR.', 14, endY);
  }
  applyTovusPdfFooters(doc, { docRef: docRefOf(info) });
  return doc;
};

export const exportEobiEmployeesPdf = async (info, rows) => {
  const doc = await buildEobiEmployeesPdf(info, rows);
  doc.save(`${eobiEmployeesFileName(info)}.pdf`);
};
