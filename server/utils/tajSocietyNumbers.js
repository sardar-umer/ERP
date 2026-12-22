const Counter = require('../models/tajResidencia/TajSocietyCounter');

/**
 * The next `count` numbers in a row: highest + 1, as in the Taj ERP, but never given twice.
 * highest() = the highest one in use; taken(numbers) = is one of these in use already (e.g. after an import)?
 */
module.exports = async (id, { highest, taken, count = 1 }) => {
  const take = async () => {
    const counter = await Counter.findOneAndUpdate({ _id: id }, { $inc: { value: count } }, { new: true }).lean();
    if (!counter) return null;
    const numbers = Array.from({ length: count }, (_, k) => counter.value - count + 1 + k);
    return await taken(numbers) ? null : numbers;
  };
  for (let tries = 0; tries < 3; tries += 1) {
    const numbers = await take();
    if (numbers) return numbers;
    // First use, or records were imported since: start again after the highest one there is
    await Counter.updateOne({ _id: id }, { $max: { value: Number(await highest()) || 0 } }, { upsert: true });
  }
  throw Object.assign(new Error('Could not get a number. Try again.'), { statusCode: 409 });
};
