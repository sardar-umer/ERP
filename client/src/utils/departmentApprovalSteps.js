/**
 * Manager / HOD steps of a department approval chain (General cash approvals).
 * Since Dec 2026 either approver may be left out, so each step carries its role ('manager' | 'hod').
 * Older chains have no roles: step 1 is the Manager, step 2 the HOD.
 */
export const departmentStep = (chain = [], role) => {
  const steps = Array.isArray(chain) ? chain : [];
  if (steps.some((s) => s && s.role)) return steps.find((s) => s && s.role === role) || null;
  return steps[role === 'manager' ? 0 : 1] || null;
};

/** 'Manager' / 'Head of Department' for the step at idx */
export const departmentStepLabel = (chain = [], idx) => {
  const step = (Array.isArray(chain) ? chain : [])[idx];
  if (step?.role) return step.role === 'manager' ? 'Manager' : 'Head of Department';
  return idx === 0 ? 'Manager' : idx === 1 ? 'Head of Department' : `Approver ${idx + 1}`;
};

/** A stored draft's Manager / HOD ids, using draftApproverRoles when present */
export const draftApproverIdFor = (ca, role) => {
  const ids = ca?.draftApproverIds || [];
  const roles = ca?.draftApproverRoles || [];
  const idOf = (x) => x?._id || x || null;
  if (roles.length) {
    const i = roles.indexOf(role);
    return i > -1 ? idOf(ids[i]) : null;
  }
  return idOf(ids[role === 'manager' ? 0 : 1]);
};
