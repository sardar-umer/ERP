const StoreLocation = require('../models/procurement/StoreLocation');

const MAX_GENERATE = 5000;

const cleanSegment = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');

/** Full code of a child: parent code + '-' + own segment (or the segment alone at the top). */
const joinCode = (parentCode, segment) => {
  const seg = cleanSegment(segment);
  if (!parentCode) return seg;
  return `${parentCode}-${seg}`;
};

const pad = (n, width) => String(n).padStart(Math.max(1, Number(width) || 1), '0');

/**
 * Normalize generate levels from the request.
 * level: { type, count, codePrefix, namePrefix, pad = 2, start = 1 }
 */
const normalizeLevels = (levels, parentType) => {
  if (!Array.isArray(levels) || levels.length === 0) {
    throw Object.assign(new Error('Add at least one level to generate'), { statusCode: 400 });
  }
  let prevType = parentType || null;
  return levels.map((lv, i) => {
    const type = String(lv?.type || '').trim();
    if (!StoreLocation.allowedChildTypes(prevType).includes(type)) {
      throw Object.assign(new Error(`Level ${i + 1}: "${type || '—'}" cannot sit under ${prevType || 'the store'}`), { statusCode: 400 });
    }
    prevType = type;
    const count = Math.floor(Number(lv.count));
    if (!(count >= 1 && count <= 500)) {
      throw Object.assign(new Error(`Level ${i + 1}: count must be 1–500`), { statusCode: 400 });
    }
    const codePrefix = cleanSegment(lv.codePrefix);
    if (!codePrefix) {
      throw Object.assign(new Error(`Level ${i + 1}: code prefix is required (e.g. SS, SH, B)`), { statusCode: 400 });
    }
    return {
      type,
      count,
      codePrefix,
      // Kept as typed (a trailing space matters: "Shelf No. " → "Shelf No. 01")
      namePrefix: String(lv.namePrefix ?? '').slice(0, 60),
      pad: Math.min(Math.max(Number(lv.pad) || 2, 1), 4),
      start: Math.max(Math.floor(Number(lv.start) || 1), 0)
    };
  });
};

/**
 * Create a layout under a store (or under one location) level by level.
 * Codes that already exist are kept (not duplicated) and still get their children,
 * so running it again, or with a bigger count, only adds what is missing.
 * Returns { created, existing, total }.
 */
const generateLayout = async ({ storeId, parent = null, levels, userId }) => {
  const norm = normalizeLevels(levels, parent?.type || null);
  const total = norm.reduce((acc, lv, i) => acc + norm.slice(0, i + 1).reduce((p, l) => p * l.count, 1), 0);
  if (total > MAX_GENERATE) {
    throw Object.assign(new Error(`That would make ${total} locations; the limit is ${MAX_GENERATE} per run`), { statusCode: 400 });
  }

  let parents = [parent ? { _id: parent._id, code: parent.code, ancestors: [...(parent.ancestors || []), parent._id] } : null];
  let created = 0;
  let existing = 0;

  for (const lv of norm) {
    const wanted = [];
    parents.forEach((p) => {
      for (let k = 0; k < lv.count; k++) {
        const n = lv.start + k;
        const segment = `${lv.codePrefix}${pad(n, lv.pad)}`;
        wanted.push({
          store: storeId,
          parent: p ? p._id : null,
          ancestors: p ? p.ancestors : [],
          type: lv.type,
          code: joinCode(p ? p.code : '', segment),
          name: lv.namePrefix ? `${lv.namePrefix}${n}` : '', // names are not zero-padded: "Office 1", codes are: OF01
          sortOrder: n,
          createdBy: userId,
          updatedBy: userId
        });
      }
    });

    const codes = wanted.map((w) => w.code);
    const found = await StoreLocation.find({ store: storeId, code: { $in: codes } }).select('_id code ancestors parent type').lean();
    const foundByCode = new Map(found.map((f) => [f.code, f]));
    const clash = found.find((f) => {
      const w = wanted.find((x) => x.code === f.code);
      return String(f.parent || '') !== String(w.parent || '');
    });
    if (clash) {
      throw Object.assign(new Error(`Code ${clash.code} already exists elsewhere in this store`), { statusCode: 409 });
    }
    const toCreate = wanted.filter((w) => !foundByCode.has(w.code));
    const inserted = toCreate.length ? await StoreLocation.insertMany(toCreate, { ordered: true }) : [];
    created += inserted.length;
    existing += found.length;

    const all = [...found, ...inserted.map((d) => d.toObject())];
    const byCode = new Map(all.map((d) => [d.code, d]));
    parents = codes.map((c) => {
      const d = byCode.get(c);
      return { _id: d._id, code: d.code, ancestors: [...(d.ancestors || []), d._id] };
    });
  }

  return { created, existing, total };
};

/** Re-code a location and every descendant (prefix swap). Throws 409 on a clash. */
const recodeSubtree = async (loc, newCode, userId) => {
  const oldCode = loc.code;
  const nextCode = cleanSegment(newCode);
  if (!nextCode || nextCode === oldCode) return 0;
  const descendants = await StoreLocation.find({ ancestors: loc._id }).select('_id code').lean();
  const changes = [{ _id: loc._id, from: oldCode, to: nextCode }];
  descendants.forEach((d) => {
    const to = d.code.startsWith(`${oldCode}-`) ? `${nextCode}${d.code.slice(oldCode.length)}` : d.code;
    if (to !== d.code) changes.push({ _id: d._id, from: d.code, to });
  });
  const clash = await StoreLocation.findOne({
    store: loc.store,
    code: { $in: changes.map((c) => c.to) },
    _id: { $nin: changes.map((c) => c._id) }
  }).select('code').lean();
  if (clash) {
    throw Object.assign(new Error(`Code ${clash.code} is already used in this store`), { statusCode: 409 });
  }
  // Two passes through temporary codes so swaps inside the subtree never hit the unique index
  const stamp = Date.now();
  await StoreLocation.bulkWrite(changes.map((c) => ({ updateOne: { filter: { _id: c._id }, update: { $set: { code: `~TMP${stamp}-${c._id}` } } } })));
  await StoreLocation.bulkWrite(changes.map((c) => ({ updateOne: { filter: { _id: c._id }, update: { $set: { code: c.to, updatedBy: userId } } } })));
  return changes.length;
};

module.exports = {
  MAX_GENERATE,
  cleanSegment,
  joinCode,
  normalizeLevels,
  generateLayout,
  recodeSubtree
};
