/**
 * Which payment plan each society order has. The Taj ERP's API gives only the plan's name ("4-Year"), which several
 * plans share; the codes are from its database backup of 30 Nov 2026. Orders booked after that have none.
 */
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const RUNS = require('./tajSocietyOrderPlans.json'); // plan code → orders: a number, or [first, how many in a row]

const codes = new Map();
Object.entries(RUNS).forEach(([code, runs]) => runs.forEach((run) => {
  const [first, count] = Array.isArray(run) ? run : [run, 1];
  for (let n = first; n < first + count; n += 1) codes.set(n, Number(code));
}));

const planCodeOf = (orderNumber) => codes.get(orderNumber) ?? null;

/** Orders that were copied before they had a plan code */
const linkOrderPlans = async () => {
  const orders = await TajSocietyOrder.find({ planCode: null }).select('orderNumber').lean();
  const known = orders.filter((o) => codes.has(o.orderNumber));
  if (known.length) {
    await TajSocietyOrder.bulkWrite(known.map(({ _id, orderNumber }) => ({
      updateOne: { filter: { _id, planCode: null }, update: { $set: { planCode: codes.get(orderNumber) } } }
    })), { ordered: false });
  }
  return known.length;
};

module.exports = { planCodeOf, linkOrderPlans };
