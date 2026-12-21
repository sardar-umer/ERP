/**
 * Read a record, work out what to set, and write it only if nobody changed it meanwhile; otherwise read it again.
 * work(record) returns the fields to set, or null when there is nothing to do. It may run more than once.
 */
module.exports = async (Model, filter, work) => {
  for (let tries = 0; tries < 8; tries += 1) {
    const now = await Model.findOne(filter).lean();
    if (!now) return null;
    const set = await work(now);
    if (!set) return now;
    const saved = await Model.findOneAndUpdate({ _id: now._id, rev: now.rev ?? null }, { $set: set, $inc: { rev: 1 } }, { new: true }).lean();
    if (saved) return saved;
  }
  throw Object.assign(new Error('Somebody else is saving this too. Try again.'), { statusCode: 409 });
};
