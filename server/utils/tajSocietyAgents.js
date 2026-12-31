/** Sales agents, written as on the Taj ERP's orders: "Kashif Khan - Counter Sales" */
const Agent = require('../models/tajResidencia/TajSocietyAgent');
const History = require('../models/tajResidencia/TajSocietyHistory');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const nextNumbers = require('./tajSocietyNumbers');
const { refuse, words, mustBeOn, readNumber, nameOf } = require('./tajSocietyCommon');

const FIRST_ID = 100000;
const keyOf = (name) => name.toLowerCase();

/** Agents named on orders: they fill the list where the Taj ERP's agent records were not imported (live) */
const onOrders = async (known) => {
  const found = await OrderDetail.aggregate([
    { $match: { tajAgentId: { $ne: null, $nin: known } } },
    { $group: { _id: '$tajAgentId', orderNumber: { $max: '$orderNumber' }, shortName: { $first: '$agentShortName' } } }
  ]);
  const names = new Map((await Order.find({ orderNumber: { $in: found.map((f) => f.orderNumber) } }).select('orderNumber agentName').lean()).map((o) => [o.orderNumber, o.agentName]));
  return found.map((f) => ({ id: f._id, name: names.get(f.orderNumber) || f.shortName || '', shortName: f.shortName || names.get(f.orderNumber) || '' }));
};

/** Every agent by name; the ones that are inactive in the Taj ERP are marked and at the end */
const agents = async () => {
  const [own, records] = await Promise.all([Agent.find().lean(), History.find({ kind: 'agent' }).select('tajId people more status deletedInTaj').lean()]);
  const others = await onOrders([...own.map((a) => a.agentId), ...records.map((r) => r.tajId)]);
  const list = [
    ...own.map((a) => ({ id: a.agentId, name: a.name, shortName: a.shortName })),
    ...records.filter((r) => !r.deletedInTaj).map((r) => ({
      id: r.tajId, name: [r.people[0]?.name, r.more?.Under].filter(Boolean).join(' - '), shortName: r.people[0]?.name || '', ...(r.status === 'Active' ? {} : { inactive: true })
    })),
    ...others
  ].filter((a) => a.name)
    .sort((a, b) => Boolean(a.inactive) - Boolean(b.inactive) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  const seen = new Set();
  return list.filter((a) => !seen.has(keyOf(a.name)) && seen.add(keyOf(a.name)));
};

const add = async (body, user) => {
  mustBeOn('Agents are');
  const shortName = words(body?.name, 100);
  if (shortName.length < 2) throw refuse(400, 'Write the agent\'s name');
  const mobile = words(body.mobile, 20);
  if (mobile && !/^\+?[\d\s-]{7,20}$/.test(mobile)) throw refuse(400, 'Enter a correct mobile number');
  const commissionPercent = readNumber(body.commissionPercent, 'commission', { max: 100 });
  const people = await agents();
  const boss = body.underId === null || body.underId === undefined || body.underId === '' ? null : people.find((a) => a.id === Number(body.underId));
  if (boss === undefined) throw refuse(400, 'Choose who the agent works under from the list');
  const name = [shortName, boss?.shortName].filter(Boolean).join(' - ');
  const same = people.find((a) => keyOf(a.name) === keyOf(name));
  if (same) throw refuse(409, `${same.name} is already on the list${same.inactive ? ' (inactive)' : ''}`);

  await Agent.init();
  const [agentId] = await nextNumbers('agent', {
    highest: async () => Math.max(FIRST_ID, (await Agent.findOne().sort({ agentId: -1 }).select('agentId').lean())?.agentId || 0),
    taken: (numbers) => (numbers[0] <= FIRST_ID ? true : Agent.exists({ agentId: { $in: numbers } }))
  });
  try {
    await Agent.create({ agentId, shortName, under: boss?.shortName || '', name, nameKey: keyOf(name), mobile, commissionPercent, addedBy: user?._id, addedByName: nameOf(user) });
  } catch (err) {
    if (err.code === 11000) throw refuse(409, `${name} is already on the list`);
    throw err;
  }
  return { id: agentId, name, shortName };
};

/** Mobile and employee number of these agents: Map(id → { mobile, employee }) */
const contactsOf = async (ids) => {
  const [own, records] = await Promise.all([
    Agent.find({ agentId: { $in: ids } }).select('agentId mobile').lean(), History.find({ kind: 'agent', tajId: { $in: ids } }).select('tajId people more').lean()
  ]);
  return new Map([
    ...records.map((a) => [a.tajId, { mobile: a.people[0]?.mobile || '', employee: Number(a.more?.['Employee code']) ? String(a.more['Employee code']) : '' }]),
    ...own.map((a) => [a.agentId, { mobile: a.mobile || '', employee: '' }])
  ]);
};

/** Commission (%) of an agent added in Tovus */
const commissionOf = async (agentId) => (await Agent.findOne({ agentId }).select('commissionPercent').lean())?.commissionPercent || 0;

module.exports = { agents, add, contactsOf, commissionOf };
