/** Payment Plan Configuration, kept in Tovus. It starts with all plans of the Taj ERP. */
const mongoose = require('mongoose');
const Plan = require('../models/tajResidencia/TajSocietyPaymentPlan');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TAJ_PLANS = require('./tajSocietyPaymentPlanData');

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const nameOf = (user) => [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || '';

let ready = null;
const addTajPlans = async () => {
  await Plan.init(); // the unique code keeps two servers from adding them twice
  // Deleted plans stay in the table, so they do not come back
  const plans = TAJ_PLANS.map(([code, catalogue, years, advancePercent, installments, gapMonths, downPaymentSplit, daysToStart, isActive]) => ({
    code, values: { catalogue, years, advancePercent, installments, gapMonths, downPaymentSplit, daysToStart, isActive }
  }));
  await Plan.bulkWrite(plans.map(({ code, values }) => ({ updateOne: { filter: { code }, update: { $setOnInsert: values }, upsert: true } })), { ordered: false });
  // Plans nobody has changed in Tovus follow the list; the others stay as they were saved
  await Plan.bulkWrite(plans.map(({ code, values }) => ({ updateOne: { filter: { code, updatedByName: '', removedAt: null }, update: { $set: values } } })), { ordered: false });
};
const prepare = () => {
  ready = ready || addTajPlans().catch((err) => { ready = null; throw err; });
  return ready;
};

const list = async () => {
  await prepare();
  const [plans, counts] = await Promise.all([
    Plan.find({ removedAt: null }).select('-__v -removedAt').sort({ code: 1 }).lean(),
    TajSocietyOrder.aggregate([{ $match: { planCode: { $ne: null }, removedFromTajAt: null } }, { $group: { _id: '$planCode', n: { $sum: 1 } } }])
  ]);
  const orders = new Map(counts.map((c) => [c._id, c.n]));
  return plans.map((p) => ({ ...p, orders: orders.get(p.code) || 0 }));
};

const number = (v, label, { min, max, whole = true }) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim() || NaN);
  if (!Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) throw refuse(400, `${label} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}`);
  return Math.round(n * 100) / 100;
};

const valuesOf = (body, user) => {
  const catalogue = typeof body?.catalogue === 'string' ? body.catalogue.trim() : '';
  if (catalogue.length > 100) throw refuse(400, 'The catalogue can have up to 100 characters');
  const lumpSum = body?.lumpSum === true;
  const noStart = body?.daysToStart === '' || body?.daysToStart === null || body?.daysToStart === undefined;
  return {
    catalogue,
    years: lumpSum ? 0 : number(body?.years, 'Duration', { min: 0.25, max: 30, whole: false }),
    advancePercent: lumpSum ? 100 : number(body?.advancePercent, 'Advance', { min: 0, max: 100, whole: false }),
    installments: lumpSum ? 1 : number(body?.installments, 'Installments', { min: 0, max: 360 }),
    gapMonths: lumpSum ? 0 : number(body?.gapMonths, 'Gap', { min: 1, max: 60 }),
    downPaymentSplit: number(body?.downPaymentSplit || 0, 'Down payment split', { min: 0, max: 24 }),
    daysToStart: noStart ? null : number(body.daysToStart, 'Days to start', { min: 0, max: 3650 }),
    isActive: body?.isActive !== false,
    updatedByName: nameOf(user)
  };
};
const checkSum = (v) => {
  if (!v.years) return v; // lump sum
  if (!v.installments && v.advancePercent !== 100) throw refuse(400, 'Without installments the advance must be 100%');
  if (v.installments && v.advancePercent === 100) throw refuse(400, 'With an advance of 100% there are no installments');
  return v;
};

const create = async (body, user) => {
  await prepare();
  const values = checkSum(valuesOf(body, user));
  for (let tries = 0; tries < 5; tries += 1) {
    const last = await Plan.findOne().sort({ code: -1 }).select('code').lean();
    try {
      return { code: (await Plan.create({ ...values, code: (last?.code || 0) + 1 })).code };
    } catch (err) {
      if (err.code !== 11000) throw err; // somebody took this code: use the next one
    }
  }
  throw refuse(409, 'Several people are saving at once. Try again.');
};

const change = async (id, values) => {
  const done = mongoose.isValidObjectId(id) ? await Plan.updateOne({ _id: id, removedAt: null }, { $set: values }) : null;
  if (!done?.matchedCount) throw refuse(404, 'This payment plan does not exist');
};
const edit = async (id, body, user) => change(id, checkSum(valuesOf(body, user)));
const remove = (id, user) => change(id, { removedAt: new Date(), updatedByName: nameOf(user) });

module.exports = { list, create, edit, remove };
