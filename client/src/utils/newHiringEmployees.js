/**
 * Resolve candidate rows for New-Hiring Approval.
 * Newer records use `employees[]`; older CEO-approved docs store flat fields.
 */
export function getNewHiringEmployees(record) {
  if (!record) return [];
  if (Array.isArray(record.employees) && record.employees.length > 0) {
    return record.employees;
  }

  const hasLegacy =
    record.firstName
    || record.lastName
    || record.name
    || record.cnic
    || record.role
    || record.designation
    || record.expectedWages != null
    || record.currentPackageMonthly != null;

  if (!hasLegacy) return [];

  const name = String(record.name || '').trim()
    || [record.firstName, record.lastName].filter(Boolean).join(' ').trim();

  return [{
    name,
    cnic: record.cnic || '',
    designation: record.designation || record.role || '',
    departmentSubject: record.departmentSubject || record.department || '',
    project: record.project || '',
    location: record.location || '',
    currentPackageMonthly: record.currentPackageMonthly != null && String(record.currentPackageMonthly).trim() !== ''
      ? String(record.currentPackageMonthly)
      : (record.expectedWages != null ? String(record.expectedWages) : ''),
    tentativeDoj: record.tentativeDoj || null,
    remark: record.remark || record.justification || '',
    firstName: record.firstName,
    lastName: record.lastName,
    role: record.role,
    expectedWages: record.expectedWages,
    justification: record.justification
  }];
}

/** Photo uploaded on the form, else the one on the matching employee profile. */
export function getNewHiringPhoto(employee) {
  return employee?.photo || employee?.profilePhoto || '';
}

export function formatNewHiringPackage(value) {
  if (value == null || String(value).trim() === '' || String(value) === '0') return '—';
  const n = Number(value);
  if (Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(String(value).trim())) {
    return n.toLocaleString('en-PK');
  }
  return String(value);
}

/**
 * All amounts written in one package cell, added together.
 * The field is free text, so every number in it is picked up:
 *   "80000" → 80000, "Rs 1,25,000" → 125000, "Rs. 80,000 + fuel 10,000" → 90000, "As per negotiation" → 0
 *   "Rs.375,000 and 180 Liters fuel" → 375000 (litres are not rupees)
 */
export function sumAmountsInText(value) {
  // Fuel quantities ("180 Liters fuel", "150 Ltr") are not rupees: skip them
  const text = String(value ?? '');
  const matches = [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)]
    .filter((m) => !/^\s*l(?:i?t(?:e?r|re)s?|trs?)?\b/i.test(text.slice(m.index + m[0].length)))
    .map((m) => m[0]);
  return matches.reduce((sum, m) => {
    const n = Number(m.replace(/,/g, ''));
    return Number.isFinite(n) ? sum + n : sum;
  }, 0);
}

/** Total of "Current Package Monthly" across candidates (every amount in every row). */
export function getNewHiringPackageTotal(employees) {
  let total = 0;
  let counted = 0;
  (employees || []).forEach((e) => {
    const rowTotal = sumAmountsInText(e?.currentPackageMonthly ?? e?.expectedWages);
    if (rowTotal > 0) {
      total += rowTotal;
      counted += 1;
    }
  });
  return { total, counted };
}

/** e.g. "245,000 PKR"; "—" when no row has an amount. */
export function formatNewHiringPackageTotal(employees) {
  const { total, counted } = getNewHiringPackageTotal(employees);
  if (!counted) return '—';
  return `${total.toLocaleString('en-PK', { maximumFractionDigits: 2 })} PKR`;
}

/** Tentative DOJ is free text; format ISO dates nicely, otherwise show as typed. */
export function formatNewHiringDoj(value) {
  if (value == null || String(value).trim() === '') return '—';
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(raw)) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
  }
  return raw;
}

const authorityPersonLabel = (user) => {
  if (!user) return '';
  if (typeof user === 'string') return 'Approved';
  return `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email || 'Approved';
};

/**
 * Approval authority cards for New-Hiring.
 * Older CEO-approved docs used HOD → AVP → CEO only (no Chairman / Sr Director).
 * Those skipped stages must not show as "Pending".
 */
export function getNewHiringAuthorityCards(record) {
  if (!record) return [];
  const fullyApproved = record.workflowStatus === 'Approved by CEO';

  const stages = [
    {
      key: 'hod',
      label: 'HOD HR',
      user: record.hodApprovedBy,
      at: record.hodApprovedAt,
      sig: record.hodSignature,
      comments: String(record.hodComments || '').trim(),
      assigned: record.assignedHod
    },
    {
      key: 'avp',
      label: 'AVP (Taj Fahad Farid)',
      user: record.avpApprovedBy,
      at: record.avpApprovedAt,
      sig: record.avpSignature,
      comments: String(record.avpComments || '').trim(),
      assigned: record.assignedAvp
    },
    {
      key: 'chairman',
      label: 'Chairman Steering Committee',
      user: record.chairmanApprovedBy,
      at: record.chairmanApprovedAt,
      sig: record.chairmanSignature,
      comments: String(record.chairmanComments || '').trim(),
      assigned: record.assignedChairman
    },
    {
      key: 'srDirector',
      label: 'Sr Director (Hamza Tanveer)',
      user: record.srDirectorApprovedBy,
      at: record.srDirectorApprovedAt,
      sig: record.srDirectorSignature,
      comments: String(record.srDirectorComments || '').trim(),
      assigned: record.assignedSrDirector
    },
    {
      key: 'ceo',
      label: 'CEO Secretariat',
      user: record.ceoApprovedBy,
      at: record.ceoApprovedAt,
      sig: record.ceoSignature,
      comments: String(record.ceoComments || '').trim(),
      assigned: true
    }
  ];

  // AVP (Nov 2026) and Sr Director (Jan 2027) were removed from the chain — shown only on records they signed,
  // or while an older record still waits at the Sr Director
  const cards = stages
    .filter((st) => !['avp', 'srDirector'].includes(st.key) || st.user || st.at
      || (st.key === 'srDirector' && record.workflowStatus === 'Pending Sr Director'))
    .map((stage) => {
      if (stage.user) {
        return {
          ...stage,
          statusLabel: authorityPersonLabel(stage.user),
          statusKind: 'approved'
        };
      }
      // Skipped later-added stages on completed legacy workflow
      if (fullyApproved && !stage.assigned && stage.key === 'chairman') {
        return null;
      }
      if (fullyApproved) {
        return {
          ...stage,
          statusLabel: 'Approved',
          statusKind: 'approved'
        };
      }
      return {
        ...stage,
        statusLabel: 'Pending',
        statusKind: 'pending'
      };
    })
    .filter(Boolean);

  // Hardcoded display-only authority (after CEO) — not part of workflow
  cards.push({
    key: 'president',
    label: 'President SGC',
    statusLabel: 'Sardar Tanveer Ilyas khan',
    statusKind: 'display',
    user: null,
    at: null,
    sig: null,
    assigned: true
  });

  return cards;
}
