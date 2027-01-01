/**
 * What the initiator changed between a return / rejection and the resubmission, at any stage (Audit, CEO Secretariat,
 * CEO, Finance, department). A copy is kept when the cash approval is returned; on resubmission it is compared with the
 * new version and the differences are recorded in `resubmissions`, which the approvers see in the document.
 */
const RETURNED_STATUSES = [
  'Rejected',
  'Returned from Audit',
  'Returned from CEO Office',
  'Returned from CEO Secretariat'
];
const NOT_RESUBMITTED = ['Draft', 'Cancelled'];

const HEADER_FIELDS = [
  ['purpose', 'Narration'],
  ['notes', 'Notes'],
  ['priority', 'Priority'],
  ['requestingDepartment', 'Department'],
  ['advanceToName', 'Advance to'],
  ['discountAmount', 'Discount'],
  ['shippingCost', 'Shipping cost']
];
const ITEM_FIELDS = [
  ['quantity', 'Quantity'],
  ['unitPrice', 'Rate'],
  ['unit', 'Unit'],
  ['taxRate', 'Tax %'],
  ['discount', 'Discount'],
  ['specification', 'Description'],
  ['location', 'Location']
];
const NUMERIC = ['quantity', 'unitPrice', 'taxRate', 'discount', 'amount', 'discountAmount', 'shippingCost'];

const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const num = (v) => Math.round((Number(v) || 0) * 100) / 100;
const nameOf = (item) => text(item?.itemName || item?.description);
const keyOf = (item) => nameOf(item).toLowerCase();
const same = (field, a, b) => (NUMERIC.includes(field) ? num(a) === num(b) : text(a) === text(b));
const shown = (field, v) => (NUMERIC.includes(field) ? num(v) : text(v));
const fileUrls = (item) => (item?.attachments || []).map((a) => text(a?.url)).filter(Boolean);

const snapshotCashApproval = (ca) => ({
  takenAt: new Date(),
  ...Object.fromEntries(HEADER_FIELDS.map(([f]) => [f, ca[f] ?? ''])),
  totalAmount: num(ca.totalAmount),
  items: (ca.items || []).map((i) => ({
    itemName: i.itemName,
    description: i.description,
    ...Object.fromEntries(ITEM_FIELDS.map(([f]) => [f, i[f] ?? ''])),
    amount: num(i.amount),
    attachments: fileUrls(i).map((url) => ({ url }))
  }))
});

/** Pairs old and new lines by name; what is left on the same row is the same line renamed. */
const pairItems = (before, after) => {
  const pairs = [];
  const usedBefore = new Set();
  const openAfter = [];
  // Same row first, so an item listed twice is compared with its own line
  after.forEach((item, i) => {
    if (before[i] && keyOf(before[i]) === keyOf(item)) {
      usedBefore.add(i);
      pairs.push({ row: i, before: before[i], after: item });
    } else openAfter.push(i);
  });
  const stillOpen = openAfter.filter((i) => {
    const b = before.findIndex((old, j) => !usedBefore.has(j) && keyOf(old) === keyOf(after[i]));
    if (b < 0) return true;
    usedBefore.add(b);
    pairs.push({ row: i, before: before[b], after: after[i] });
    return false;
  });
  stillOpen.forEach((i) => {
    // Rows shift when a line is added or removed, so a rename is only assumed when the number of lines is the same
    if (before.length === after.length && before[i] && !usedBefore.has(i)) {
      usedBefore.add(i);
      pairs.push({ row: i, before: before[i], after: after[i] });
    } else pairs.push({ row: i, before: null, after: after[i] });
  });
  before.forEach((old, i) => { if (!usedBefore.has(i)) pairs.push({ row: i, before: old, after: null }); });
  return pairs.sort((a, b) => a.row - b.row);
};

const describeLine = (i) => `${num(i.quantity)} ${text(i.unit) || 'pcs'} x ${num(i.unitPrice)}`;

const buildCashApprovalChanges = (snapshot, ca) => {
  if (!snapshot) return [];
  const changes = [];
  HEADER_FIELDS.forEach(([f, label]) => {
    if (snapshot[f] === undefined || same(f, snapshot[f], ca[f])) return;
    changes.push({ kind: 'request', field: label, from: String(shown(f, snapshot[f])), to: String(shown(f, ca[f])) });
  });
  if (!Array.isArray(snapshot.items)) return changes;
  pairItems(snapshot.items, Array.from(ca.items || [])).forEach(({ before, after }) => {
    if (!before) {
      changes.push({ kind: 'added', item: nameOf(after), field: 'Item added', from: '', to: describeLine(after), amountFrom: 0, amountTo: num(after.amount) });
      return;
    }
    if (!after) {
      changes.push({ kind: 'removed', item: nameOf(before), field: 'Item removed', from: describeLine(before), to: '', amountFrom: num(before.amount), amountTo: 0 });
      return;
    }
    const line = [];
    if (nameOf(before) !== nameOf(after)) line.push({ field: 'Item name', from: nameOf(before), to: nameOf(after) });
    ITEM_FIELDS.forEach(([f, label]) => {
      // The description usually repeats the item name: a rename is not listed twice
      if (f === 'specification' && (!text(after[f]) || text(after[f]) === nameOf(after)) && (!text(before[f]) || text(before[f]) === nameOf(before))) return;
      if (!same(f, before[f], after[f])) line.push({ field: label, from: String(shown(f, before[f])), to: String(shown(f, after[f])) });
    });
    if (!line.length && !same('amount', before.amount, after.amount)) line.push({ field: 'Amount', from: String(num(before.amount)), to: String(num(after.amount)) });
    const oldFiles = fileUrls(before);
    const newFiles = fileUrls(after);
    const added = newFiles.filter((u) => !oldFiles.includes(u)).length;
    const removed = oldFiles.filter((u) => !newFiles.includes(u)).length;
    if (added || removed) line.push({ field: 'Attachments', from: `${oldFiles.length} file(s)`, to: `${newFiles.length} file(s)` });
    line.forEach((c, i) => changes.push({
      kind: 'changed',
      item: nameOf(after),
      ...c,
      // The line's amount once, on its first change
      ...(i === 0 ? { amountFrom: num(before.amount), amountTo: num(after.amount) } : {})
    }));
  });
  return changes;
};

/** Called before every save of a cash approval. */
const trackCashApprovalResubmission = (ca) => {
  if (ca.isNew || !ca.isModified('status')) return;
  const history = ca.workflowHistory || [];
  if (RETURNED_STATUSES.includes(ca.status)) {
    ca.returnSnapshot = snapshotCashApproval(ca);
    return;
  }
  const last = history[history.length - 1];
  if (!last || !RETURNED_STATUSES.includes(last.fromStatus) || last.toStatus !== ca.status) return;
  if (NOT_RESUBMITTED.includes(ca.status)) return;
  const returned = [...history].slice(0, -1).reverse().find((h) => h.toStatus === last.fromStatus);
  // Returned by Audit before this record existed: Audit's own copy still serves
  const snapshot = ca.returnSnapshot || (returned?.module === 'Pre-Audit' ? ca.auditSnapshotAtReturn : null);
  ca.resubmissions.push({
    returnedBy: returned?.changedBy,
    returnedAt: returned?.changedAt,
    returnedStage: returned?.module || '',
    reason: returned?.comments || '',
    resubmittedBy: last.changedBy,
    resubmittedAt: last.changedAt,
    note: text(ca.$locals?.resubmitNote) ? String(ca.$locals.resubmitNote).trim() : '',
    compared: Boolean(snapshot),
    changes: buildCashApprovalChanges(snapshot, ca),
    totalFrom: snapshot ? num(snapshot.totalAmount) : undefined,
    totalTo: num(ca.totalAmount)
  });
  ca.returnSnapshot = undefined;
};

/** The initiator's own words; the screens' standard sentences are not a reply. */
const cleanResubmitNote = (value) => {
  const note = String(value || '').trim();
  return /\(prior approvals preserved\)$/i.test(note) || /^sent to pre-audit$/i.test(note) ? '' : note.slice(0, 2000);
};

module.exports = {
  RETURNED_STATUSES,
  snapshotCashApproval,
  buildCashApprovalChanges,
  trackCashApprovalResubmission,
  cleanResubmitNote
};
