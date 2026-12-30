import { getImageUrl } from './imageService';
import { openPrintHtml } from './employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from './tovusPrintBrand';
import {
  formatNewHiringDoj,
  formatNewHiringPackageTotal,
  getNewHiringAuthorityCards,
  getNewHiringEmployees,
  getNewHiringPhoto
} from './newHiringEmployees';

const escapeHtml = (value) => {
  if (value == null || value === '') return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
};

const display = (value) => {
  if (value == null || String(value).trim() === '') return '—';
  return escapeHtml(String(value));
};

const formatPerson = (user) => {
  if (!user) return 'Pending';
  const name = `${user.firstName || ''} ${user.lastName || ''}`.trim();
  return escapeHtml(name || user.email || 'Approved');
};

const formatDateTime = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return escapeHtml(
    d.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  );
};

const formatDoj = (value) => escapeHtml(formatNewHiringDoj(value));

const formatPackage = (pkg) => {
  if (pkg == null || String(pkg).trim() === '' || String(pkg) === '0') return '—';
  const n = Number(pkg);
  if (Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(String(pkg).trim())) {
    return escapeHtml(`${n.toLocaleString('en-PK')} PKR`);
  }
  return escapeHtml(String(pkg));
};

const loadImageElement = async (url) => {
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return new Promise((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
  }
};

const sampleCornerLuminance = (data, width, height) => {
  const at = (x, y) => {
    const i = ((y * width) + x) * 4;
    return (0.299 * data[i]) + (0.587 * data[i + 1]) + (0.114 * data[i + 2]);
  };
  const xs = [0, 1, 2, Math.max(0, width - 1), Math.max(0, width - 2), Math.max(0, width - 3)];
  const ys = [0, 1, 2, Math.max(0, height - 1), Math.max(0, height - 2), Math.max(0, height - 3)];
  const samples = [];
  xs.forEach((x) => ys.forEach((y) => samples.push(at(x, y))));
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)] ?? 255;
};

/**
 * Make signature ink more prominent for print without turning the whole image black.
 * Light paper/background stays transparent; only darker strokes are strengthened.
 */
export const toProminentSignatureSrc = async (path) => {
  const src = getImageUrl(path);
  if (!src) return null;
  if (String(src).startsWith('data:')) return src;
  try {
    const img = await loadImageElement(src);
    const nw = img.naturalWidth || img.width || 1;
    const nh = img.naturalHeight || img.height || 1;
    const scale = Math.min(2, 480 / nw, 180 / nh);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(nw * scale));
    canvas.height = Math.max(1, Math.round(nh * scale));
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imageData.data;
    const bgLum = sampleCornerLuminance(d, canvas.width, canvas.height);
    // Only treat near-background as paper; keep real ink (including soft gray strokes)
    const paperCut = Math.max(205, bgLum - 18);

    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3];
      if (a < 8) {
        d[i] = 0;
        d[i + 1] = 0;
        d[i + 2] = 0;
        d[i + 3] = 0;
        continue;
      }
      const lum = (0.299 * d[i]) + (0.587 * d[i + 1]) + (0.114 * d[i + 2]);
      if (lum >= paperCut) {
        // Paper / white background → transparent (no black block)
        d[i] = 0;
        d[i + 1] = 0;
        d[i + 2] = 0;
        d[i + 3] = 0;
        continue;
      }
      // How far below paper: soft edges keep lower alpha, dark strokes go near-opaque black
      const depth = (paperCut - lum) / Math.max(1, paperCut);
      const boosted = Math.min(1, depth * 1.55);
      d[i] = 0;
      d[i + 1] = 0;
      d[i + 2] = 0;
      d[i + 3] = Math.min(255, Math.round(boosted * Math.max(a, 180)));
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return src;
  }
};

const signatureBlock = (src, alt) => {
  if (!src || !String(src).trim()) {
    return '<div class="sig-line"><span class="muted">No Signature</span></div>';
  }
  return `<div class="sig-line"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" /></div>`;
};

export const buildNewHiringApprovalPrintHtml = async (record) => {
  if (!record) return '';

  const employees = getNewHiringEmployees(record);
  const hasPhotos = employees.some((e) => getNewHiringPhoto(e));
  const rows = employees
    .map((emp, index) => {
      const name = emp.name || [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim() || '—';
      const designation = emp.designation || emp.role || '—';
      const pkg = emp.currentPackageMonthly ?? emp.expectedWages;
      const attNames = (Array.isArray(emp.attachments) ? emp.attachments : [])
        .map((a) => a?.originalName || a?.filename)
        .filter(Boolean)
        .join(', ');
      const photo = getImageUrl(getNewHiringPhoto(emp));
      return `<tr>
        <td class="center">${index + 1}${photo ? `<img class="cand-photo" src="${escapeHtml(photo)}" alt="" onerror="this.remove()" />` : ''}</td>
        <td>${display(name)}</td>
        <td>${display(emp.cnic)}</td>
        <td>${display(designation)}</td>
        <td>${display(emp.departmentSubject)}</td>
        <td>${display(emp.project)}</td>
        <td>${display(emp.location)}</td>
        <td class="right">${formatPackage(pkg)}</td>
        <td>${formatDoj(emp.tentativeDoj)}</td>
        <td>${display(emp.remark || emp.justification)}</td>
        <td>${display(attNames || '')}</td>
      </tr>`;
    })
    .join('');

  const jobDescriptions = employees
    .map((emp, index) => ({ emp, index }))
    .filter(({ emp }) => String(emp.jobDescription || '').trim())
    .map(({ emp, index }) => {
      const name = emp.name || [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim();
      const title = [name, emp.designation || emp.role].filter(Boolean).join(' — ') || `Candidate ${index + 1}`;
      return `<div class="jd-card"><div class="jd-title">${index + 1}. ${escapeHtml(title)}</div><div class="jd-text">${escapeHtml(emp.jobDescription)}</div></div>`;
    })
    .join('');

  const authorities = getNewHiringAuthorityCards(record);
  const signatureSources = await Promise.all(
    authorities.map((a) => (a.sig ? toProminentSignatureSrc(a.sig) : Promise.resolve(null)))
  );

  const authorityCards = authorities
    .map(
      (a, idx) => `<div class="auth-card">
        <div class="auth-label">${escapeHtml(a.label)}</div>
        <div class="auth-name">${escapeHtml(a.statusLabel || formatPerson(a.user))}</div>
        ${a.at ? `<div class="muted">${formatDateTime(a.at)}</div>` : ''}
        ${a.comments ? `<div class="auth-remarks"><b>Remarks:</b> ${escapeHtml(a.comments)}</div>` : ''}
        ${signatureBlock(signatureSources[idx], `${a.label} Signature`)}
      </div>`
    )
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>New-Hiring Approval - ${escapeHtml(record.recordNumber || '')}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; }
    ${tovusPrintCss({ pageSize: 'A4' })}
    .details { display: grid; grid-template-columns: repeat(3, 1fr); column-gap: 24px; font-size: 13px; line-height: 1.8; margin-bottom: 6px; }
    .details b { font-weight: 700; margin-right: 6px; }
    h2 { font-size: 13px; margin: 18px 0 8px; text-transform: uppercase; letter-spacing: 0.04em; color: #444; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    /* Fixed column widths that wrap, so 11 columns always fit the A4 width (never cut on the right) */
    table.cand { table-layout: fixed; }
    th, td { border: 1px solid #333; padding: 6px 8px; vertical-align: top; text-align: left; }
    body.tovus-doc .tv-fit table.cand th, body.tovus-doc .tv-fit table.cand td { padding: 4px 3px !important; font-size: 10.5px !important; line-height: 1.3; overflow-wrap: break-word; }
    th { background: #f0f0f0; font-weight: 700; }
    td.right { text-align: right; }
    tr.total-row td { background: #f0f0f0; font-weight: 700; }
    td.center { text-align: center; }
    table.cand tr { page-break-inside: avoid; }
    .cand-photo { display: block; width: 100%; max-width: 46px; aspect-ratio: 5 / 6; object-fit: cover; margin: 3px auto 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .jd-card { border: 1px solid #ccc; border-radius: 4px; padding: 8px 10px; margin-bottom: 8px; }
    .jd-title { font-weight: 700; margin-bottom: 4px; }
    .jd-text { white-space: pre-wrap; word-break: break-word; line-height: 1.6; }
    .auth-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 8px; }
    .auth-card { border: 1px solid #ccc; border-radius: 4px; padding: 10px 12px; min-height: 110px; page-break-inside: avoid; }
    .auth-label { font-size: 11px; color: #666; font-weight: 700; margin-bottom: 4px; }
    .auth-name { font-weight: 700; margin-bottom: 2px; }
    .muted { color: #777; font-size: 11px; }
    .auth-remarks { margin-top: 6px; font-size: 11px; white-space: pre-wrap; word-break: break-word; background: #f7f7f7; border: 1px solid #e2e2e2; border-radius: 3px; padding: 4px 6px; }
    .sig-line { margin-top: 8px; border-top: 1px solid #ddd; padding-top: 6px; min-height: 40px; }
    .sig-line img {
      max-height: 78px;
      max-width: 200px;
      object-fit: contain;
      display: block;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    @media print {
      .auth-grid { grid-template-columns: repeat(3, 1fr); }
      .sig-line img {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
    }
  </style>
</head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: 'New-Hiring Approval', docRef: record.recordNumber })}
  <div class="details">
    <div><b>Record No.:</b>${display(record.recordNumber)}</div>
    <div><b>Status:</b>${display(record.workflowStatus || record.status)}</div>
    <div><b>Date:</b>${record.createdAt ? formatDateTime(record.createdAt).split(',')[0] : '—'}</div>
  </div>

  <h2>Candidates recommended for hiring (${employees.length})</h2>
  <table class="cand">
    <colgroup>
      <col style="width:${hasPhotos ? 6 : 4}%" /><col style="width:9%" /><col style="width:9%" /><col style="width:10%" />
      <col style="width:10%" /><col style="width:9%" /><col style="width:${hasPhotos ? 9 : 11}%" /><col style="width:8%" />
      <col style="width:8%" /><col style="width:12%" /><col style="width:10%" />
    </colgroup>
    <thead>
      <tr>
        <th style="text-align:center">Sr No</th>
        <th>Name</th>
        <th>CNIC/ Passport No.</th>
        <th>Designation</th>
        <th>Department/ Subject</th>
        <th>Project</th>
        <th>Location</th>
        <th>Current Package Monthly</th>
        <th>Tentative DOJ</th>
        <th>Remark</th>
        <th>Attachment</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="11" style="text-align:center">No candidates</td></tr>'}
      ${employees.length ? `<tr class="total-row">
        <td colspan="7" class="right">Total (${employees.length} ${employees.length === 1 ? 'candidate' : 'candidates'})</td>
        <td class="right">${escapeHtml(formatNewHiringPackageTotal(employees))}</td>
        <td colspan="3"></td>
      </tr>` : ''}
    </tbody>
  </table>

  ${jobDescriptions ? `<h2>Job Description</h2>${jobDescriptions}` : ''}

  <h2>Approval Authorities</h2>
  <div class="auth-grid">
    ${authorityCards}
  </div>
  </div>
  ${tovusPrintFooterHtml()}
  ${tovusFitScript({ pageWidthMm: 210, pageHeightMm: 297 })}
</body>
</html>`;
};

export const printNewHiringApproval = async (record) => {
  try {
    const html = await buildNewHiringApprovalPrintHtml(record);
    return openPrintHtml(html);
  } catch (err) {
    return { ok: false, message: err?.message || 'Unable to prepare print.' };
  }
};
