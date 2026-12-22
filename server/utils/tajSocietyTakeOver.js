/**
 * Records of the Taj ERP's database backup (TajSocietyArchive) → the tables Tovus works with. Done at the first use and
 * again after a newer backup was imported; a record that was changed in Tovus since (it has a `rev`) stays as it is.
 */
const { TajSocietyArchiveTable: Table, TajSocietyArchiveRow: Row } = require('../models/tajResidencia/TajSocietyArchive');
const Counter = require('../models/tajResidencia/TajSocietyCounter');

const tableOf = (name) => Table.findOne({ name: `IERP.${name}` }).select('name run').lean();
const rowsOf = async (name) => {
  const table = await tableOf(name);
  return table ? (await Row.find({ t: table.name, run: table.run }).select('-_id data').sort({ n: 1 }).lean()).map((r) => r.data) : [];
};
/** Times are kept as the Taj ERP shows them, five hours ahead of the real time */
const timeOf = (v) => (v ? new Date(new Date(v).getTime() - 5 * 60 * 60 * 1000) : null);
const dayOf = (v) => (v ? new Date(`${new Date(v).toISOString().slice(0, 10)}T00:00:00.000Z`) : null);
const textOf = (v) => (v === null || v === undefined || /^\s*(null|n\/a)?\s*$/i.test(String(v)) ? '' : String(v).replace(/\s+/g, ' ').trim());

const running = new Map();

/**
 * table: the Taj ERP's table that tells whether there is a newer backup; make(): the records as { filter, set }.
 * onlyExisting: only adds fields to records that are here already.
 */
const work = async (key, { table, Model, make, onlyExisting = false }) => {
  const source = await tableOf(table);
  if (!source) return;
  const _id = `take:${key}`;
  const run = Number(source.run) || 1;
  if ((await Counter.findById(_id).lean())?.value === run) return;
  await Model.init();
  const list = await make();
  for (let i = 0; i < list.length; i += 2000) {
    await Model.bulkWrite(list.slice(i, i + 2000).flatMap(({ filter, set }) => [
      ...(onlyExisting ? [] : [{ updateOne: { filter, update: { $setOnInsert: set }, upsert: true, timestamps: false } }]),
      { updateOne: { filter: { ...filter, rev: null }, update: { $set: set }, timestamps: false } }
    ]), { ordered: true });
  }
  await Counter.updateOne({ _id }, { $set: { value: run } }, { upsert: true });
};

const takeOver = (key, options) => {
  if (!running.has(key)) running.set(key, work(key, options).finally(() => running.delete(key)));
  return running.get(key);
};

module.exports = { takeOver, rowsOf, timeOf, dayOf, textOf };
