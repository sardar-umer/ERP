/** Statement of Dues: what each society sales order owes today, worked out from the copied installments. */
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyOrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const { duesOf, todayInPakistan } = require('./tajSocietyOrderDetail');

const KEEP_MS = 2 * 60 * 1000;
const SORTS = ['payable', 'overdue', 'surcharge', 'lateCount', 'oldestDue', 'notDue', 'orderNumber', 'customerName'];

/** Dues of every order, kept for 2 minutes: turning pages must not add up all installments again */
let kept = null;
const allDues = () => {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.dues;
  const read = async () => {
    const today = todayInPakistan();
    const details = await TajSocietyOrderDetail.find({ installmentsAt: { $ne: null } }).select([
      'orderNumber', 'mobile',
      ...['type', 'dueDate', 'amount', 'paid', 'balance', 'surcharge', 'surchargeDiscount', 'surchargePaid', 'discount'].map((f) => `installments.${f}`)
    ].join(' ')).lean();
    return new Map(details.map((d) => [d.orderNumber, { ...duesOf(d.installments, today), mobile: d.mobile || '' }]));
  };
  const mine = { at: Date.now(), dues: read() };
  kept = mine;
  mine.dues.catch(() => { if (kept === mine) kept = null; }); // a failed read is not kept
  return mine.dues;
};

/** filter: for TajSocietyOrder; show: 'overdue' (default) or 'all'. Returns every row, sorted, with the totals. */
async function listDues({ filter, show = 'overdue', sortBy = 'payable', sortDir = 'desc' }) {
  const [orders, dues] = await Promise.all([
    TajSocietyOrder.find(filter)
      .select('orderNumber orderCode status customerName customerCode cnic block orderType plotSize plotNumber paymentPlan agentName').lean(),
    allDues()
  ]);
  const known = orders.filter((o) => dues.has(o.orderNumber));
  const rows = known
    .map(({ _id, ...o }) => ({ ...o, ...dues.get(o.orderNumber) }))
    .filter((r) => show === 'all' || r.payable > 1);

  const key = SORTS.includes(sortBy) ? sortBy : 'payable';
  const dir = sortDir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    if (key === 'customerName') return dir * a.customerName.localeCompare(b.customerName) || b.orderNumber - a.orderNumber;
    if (key === 'oldestDue' && (!a.oldestDue || !b.oldestDue)) return Boolean(b.oldestDue) - Boolean(a.oldestDue); // nothing late: last
    return dir * (a[key] - b[key]) || b.orderNumber - a.orderNumber;
  });
  const total = (k) => Math.round(rows.reduce((s, r) => s + r[k], 0));
  return {
    rows,
    totals: { overdue: total('overdue'), surcharge: total('surcharge'), payable: total('payable'), notDue: total('notDue') },
    notCopied: orders.length - known.length // installments not read from the Taj ERP yet
  };
}

/** After a payment: the next page shows it at once */
const forgetDues = () => { kept = null; };

module.exports = { listDues, forgetDues };
