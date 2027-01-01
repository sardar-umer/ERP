/**
 * Shared helpers for Increment Approval (screen, CEO dashboard and print).
 * Columns follow HR's increment sheet: Sr #, Emp.ID, Name, Current Designation, Department,
 * Project, DOJ, Last Increment Date, Current Monthly Package, After Increment Monthly Package, Remarks.
 */

export const INCREMENT_STAGES = ['Pending HOD HR', 'Pending Chairman', 'Pending Sr Director', 'Forwarded to CEO'];

export const INCREMENT_STAGE_LABELS = {
  Draft: 'Draft',
  'Pending HOD HR': 'HOD HR',
  'Pending Chairman': 'Chairman Steering Committee',
  'Pending Sr Director': 'Sr Director',
  'Forwarded to CEO': 'CEO Secretariat',
  'Approved by CEO': 'Approved',
  'Rejected by CEO': 'Rejected by CEO',
  Returned: 'Returned'
};

export const incrementStatusColor = (status) => {
  if (status === 'Approved by CEO') return 'success';
  if (status === 'Returned' || status === 'Rejected by CEO') return 'error';
  if (status === 'Draft') return 'default';
  if (status === 'Forwarded to CEO') return 'secondary';
  return 'warning';
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const toDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** 8-Mar-25 */
export const formatSheetDate = (v) => {
  const d = toDate(v);
  if (!d) return '—';
  return `${d.getDate()}-${MONTHS[d.getMonth()]}-${String(d.getFullYear()).slice(-2)}`;
};

/** 01 Jan 2027 */
export const formatLongDate = (v) => {
  const d = toDate(v);
  if (!d) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const formatRs = (n) => {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  return `Rs. ${num.toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;
};

/** Feb-26 Rs.4,500/-  (or "—" when the employee has had no increment) */
export const formatLastIncrement = (line) => {
  const d = toDate(line?.lastIncrementDate);
  if (!d) return '—';
  const when = `${MONTHS[d.getMonth()]}-${String(d.getFullYear()).slice(-2)}`;
  const amt = Number(line?.lastIncrementAmount);
  return Number.isFinite(amt) && amt > 0 ? `${when} Rs.${amt.toLocaleString('en-PK')}/-` : when;
};

export const formatIncrease = (line) => {
  const amt = Number(line?.incrementAmount);
  if (!Number.isFinite(amt)) return '';
  const pct = Number(line?.incrementPercentage);
  return `+${amt.toLocaleString('en-PK')}${Number.isFinite(pct) ? ` (${pct}%)` : ''}`;
};

export const incrementTotals = (record) => {
  const rows = Array.isArray(record?.employees) ? record.employees : [];
  const current = rows.reduce((s, r) => s + (Number(r.currentGross) || 0), 0);
  const after = rows.reduce((s, r) => s + (Number(r.proposedGross) || 0), 0);
  return { count: rows.length, current, after, increase: after - current };
};

export const personName = (u) => {
  if (!u) return '';
  if (typeof u === 'string') return '';
  return `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || '';
};

/** A stored signature is either an uploaded image path or just the signer's typed name */
export const isSignatureImage = (sig) => {
  const s = String(sig || '').trim();
  if (!s) return false;
  return s.startsWith('data:image') || /^https?:\/\//i.test(s) || s.includes('/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(s);
};

/** Authority cards for the view and print: HOD HR, Chairman, CEO (Sr Director only on older records he signed or still holds) */
export const getIncrementAuthorityCards = (record) => {
  if (!record) return [];
  const stages = [
    { key: 'hod', label: 'HOD HR', stage: 'Pending HOD HR', assigned: record.assignedHod },
    { key: 'chairman', label: 'Chairman Steering Committee', stage: 'Pending Chairman', assigned: record.assignedChairman },
    { key: 'srDirector', label: 'Sr Director', stage: 'Pending Sr Director', assigned: record.assignedSrDirector },
    { key: 'ceo', label: 'CEO Secretariat', stage: 'Forwarded to CEO', assigned: null }
  ].filter((s) => s.key !== 'srDirector' || record.srDirectorApprovedBy || record.srDirectorApprovedAt
    || record.workflowStatus === s.stage);
  return stages.map((s) => {
    const by = record[`${s.key}ApprovedBy`];
    const approved = Boolean(by || record[`${s.key}ApprovedAt`]);
    const waiting = record.workflowStatus === s.stage;
    return {
      ...s,
      user: by,
      at: record[`${s.key}ApprovedAt`],
      sig: record[`${s.key}Signature`],
      comments: String(record[`${s.key}Comments`] || '').trim(),
      statusKind: approved ? 'approved' : waiting ? 'waiting' : 'pending',
      statusLabel: approved
        ? personName(by) || 'Approved'
        : waiting
          ? `Waiting${personName(s.assigned) ? ` — ${personName(s.assigned)}` : ''}`
          : personName(s.assigned) || 'Pending'
    };
  });
};
