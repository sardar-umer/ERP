/** Sales agents, from the Taj ERP's database backup, written as on its orders: "Kashif Khan - Counter Sales" */
const History = require('../models/tajResidencia/TajSocietyHistory');

const agents = async () => {
  const rows = await History.find({ kind: 'agent', status: 'Active', deletedInTaj: { $ne: true } }).select('tajId people more').lean();
  const seen = new Set();
  return rows.map((r) => ({ id: r.tajId, name: [r.people[0]?.name, r.more?.Under].filter(Boolean).join(' - '), shortName: r.people[0]?.name || '' }))
    .filter((a) => a.name && !seen.has(a.name) && seen.add(a.name)).sort((a, b) => a.name.localeCompare(b.name));
};

module.exports = { agents };
