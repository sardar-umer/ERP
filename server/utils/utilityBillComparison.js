/**
 * Utility bill comparison — each meter on a bill against the last earlier bill of the same meter
 * (Comparison tab in Pre-Audit and Finance).
 *
 * Catalog items such as "Electricity — Meter 1" are reused for many different houses, so the item code says nothing
 * about the meter. The real number is in the row's Meter No. field, or on older bills typed in the description
 * ("… METER NO S-P 184614"). Rows without one
 * are matched by their catalog item only when that item is not a reused "Meter N" one, and are marked as such.
 */
const mongoose = require('mongoose');

const COMPARED_TYPES = ['Electricity', 'Gas', 'Water'];
const DAY_MS = 24 * 60 * 60 * 1000;
/** Same meter billed again within this many days = the same month entered again, not last month's bill */
const SAME_PERIOD_DAYS = 15;
/** Previous bill older than this: at least one month in between has no bill here */
const GAP_DAYS = 50;
const HISTORY_DAYS = 400;
const INCREASE_WARNING_PERCENT = 25;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const idOf = (v) => String(v?._id || v || '');

/** The N of "Electricity — Meter N": often typed again right after the meter number (148884 on Meter 5 → 1488845) */
const rowNumberOf = (line) => (String(line?.itemName || '').match(/meter\s*0*(\d+)\s*$/i) || [])[1] || '';
const isReusedItem = (line) => Boolean(rowNumberOf(line)) || !line?.storeItem;

/** Meter numbers typed in a text, most reliable first, without leading zeros. */
const meterNumbersIn = (text, rowNo = '') => {
  const clean = String(text || '').toUpperCase()
    .replace(/\b\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{2,5}\b/g, ' ') // dates
    .replace(/[^\x20-\x7E]+/g, ' ');
  const found = [];
  const add = (digits) => {
    const n = String(digits).replace(/^0+/, '');
    if (n.length >= 3 && !found.includes(n)) found.push(n);
  };
  // After "METER NO": every number up to the next words
  for (const m of clean.matchAll(/MET+ER\s*(?:NO|#)?[\s.:,#?-]*((?:(?:(?:[S3]\s*-?\s*P|CT|CU|DS|MK|NO|[IE])[\s.:,#?-]*){0,3}\d+[\s.:,#?-]*)+)/g)) {
    for (const d of m[1].replace(/\b[S3]\s*-?\s*P\b/g, ' ').matchAll(/\d{3,}/g)) add(d[0]);
  }
  // Typed with the meter's own prefix anywhere: S-P 184614, 3-P 60709, CU00069222-0
  for (const m of clean.matchAll(/(?:\b[S3]\s*-?\s*P|\b(?:CT|CU|DS|MK))[\s.-]*(\d{3,})/g)) add(m[1]);
  // A long number on its own (house, plot and street numbers are short)
  if (!found.length) for (const m of clean.matchAll(/(?<![\w-])\d{6,}(?![\w-])/g)) add(m[0]);
  // … "1859 1859": a shorter number is trusted only when it is typed twice
  if (!found.length) for (const m of clean.matchAll(/\b(\d{4,5})\s+\1\d?\b/g)) add(m[1]);

  // Same number with the row number stuck to its end
  const extra = rowNo
    ? found.filter((n) => n.length - rowNo.length >= 3 && n.endsWith(rowNo)).map((n) => n.slice(0, -rowNo.length))
    : [];
  return { numbers: found, all: [...new Set([...found, ...extra])] };
};

/**
 * Digits of a Meter No. field without prefix and leading zeros ("S-P 05175" → "5175"); '' when it is not a full
 * number: "1", "2", "41" from the item list are only row numbers, and an invoice number is not a meter.
 */
const meterFieldNumber = (value) => {
  const text = String(value || '').trim().toUpperCase().replace(/(\d)\s+(?=\d)/g, '$1');
  if (text.startsWith('INV')) return '';
  const digits = (text.match(/^(?:MET+ER\b[\s.:#-]*)?(?:NO\b[\s.:#-]*)?(?:(?:[S3]\s*-?\s*P|[A-Z]{1,3})[\s.:-]*){0,2}(\d{4,})/) || [])[1] || '';
  return digits.replace(/^0+/, '');
};

/** Bill rows → one entry per meter (a meter can take several rows, e.g. one bill per floor) */
const metersOfBill = (bill) => {
  const lines = bill.billLines?.length
    ? bill.billLines
    : [{ description: '', meterNumber: bill.accountNumber, amount: bill.amount, duePaymentAmount: bill.duePaymentAmount }];
  const groups = [];
  lines.forEach((line, i) => {
    const type = line.utilityType || bill.utilityType;
    if (!COMPARED_TYPES.includes(type)) return;
    const typed = meterNumbersIn(line.description, rowNumberOf(line));
    // The Meter No. field comes first; numbers in the description still match older bills
    const own = meterFieldNumber(line.meterNumber);
    if (own) {
      typed.numbers = [own, ...typed.numbers.filter((n) => n !== own)];
      typed.all = [own, ...typed.all.filter((n) => n !== own)];
    }
    const itemKey = !typed.all.length && !isReusedItem(line) ? idOf(line.storeItem) : '';
    const amount = round2(line.amount);
    const afterDue = round2(line.duePaymentAmount);
    const same = groups.find((g) => g.type === type
      && ((typed.numbers.length && g.numbers[0] === typed.numbers[0]) || (itemKey && g.itemKey === itemKey)));
    if (same) {
      same.rows.push(i + 1);
      same.amount = round2(same.amount + amount);
      same.afterDue = round2(same.afterDue + afterDue);
      same.afterDueLow = same.afterDueLow || (afterDue > 0 && afterDue < amount - 1);
      typed.all.forEach((k) => { if (!same.keys.includes(k)) same.keys.push(k); });
      return;
    }
    groups.push({
      type,
      rows: [i + 1],
      itemCode: line.itemCode || '',
      itemName: line.itemName || type,
      description: String(line.description || '').replace(/\s+/g, ' ').trim(),
      numbers: typed.numbers,
      keys: typed.all,
      itemKey,
      amount,
      afterDue,
      afterDueLow: afterDue > 0 && afterDue < amount - 1
    });
  });
  return groups;
};

const providerOf = (b) => idOf(b.vendorId) || String(b.provider || '').trim().toLowerCase();

/** How a meter of this bill relates to a meter of another bill: { by, key } or null */
const matchOf = (meter, other, sameProvider) => {
  if (meter.type !== other.type) return null;
  const key = meter.keys.find((k) => other.keys.includes(k));
  if (key) return { by: 'meter', key, rank: meter.keys.indexOf(key) };
  if (meter.itemKey && meter.itemKey === other.itemKey && sameProvider) return { by: 'item', key: '', rank: 0 };
  return null;
};

/**
 * @param {object} bill    the bill (lean)
 * @param {object[]} others other live bills of the same types (lean), any order
 */
const compareBill = (bill, others) => {
  const at = new Date(bill.billDate).getTime();
  const history = others
    .filter((o) => idOf(o) !== idOf(bill))
    .map((o) => ({ bill: o, days: Math.round((at - new Date(o.billDate).getTime()) / DAY_MS), meters: metersOfBill(o) }))
    .sort((a, b) => a.days - b.days || new Date(b.bill.createdAt) - new Date(a.bill.createdAt));

  // Numbers as typed on the other bills: tells a real number from one with a row number stuck to its end
  const typedElsewhere = new Set(history.flatMap((h) => h.meters.flatMap((o) => o.numbers)));

  const meters = metersOfBill(bill).map((m) => {
    let previous = null;
    let match = null;
    const alsoBilled = [];
    for (const h of history) {
      const sameProvider = providerOf(h.bill) === providerOf(bill);
      for (const o of h.meters) {
        const found = matchOf(m, o, sameProvider);
        if (!found) continue;
        if (Math.abs(h.days) < SAME_PERIOD_DAYS) {
          if (found.by === 'meter') alsoBilled.push({ _id: h.bill._id, billId: h.bill.billId, billDate: h.bill.billDate, amount: o.amount });
        } else if (h.days > 0 && (!previous || (found.rank < match.rank && h.days <= previous.days + SAME_PERIOD_DAYS))) {
          // Nearest bill wins; the row's first number beats a second one (replaced meter) of about the same date
          previous = { _id: h.bill._id, financeApBillId: h.bill.financeApBillId || null, billId: h.bill.billId, billDate: h.bill.billDate, amount: o.amount, days: h.days };
          match = found;
        }
      }
    }
    // The number both bills agree on is the real one (drops a row number stuck to its end)
    const agreed = match?.key || m.numbers[0] || '';
    const meterNumber = m.keys.find((k) => k.length < agreed.length && agreed.startsWith(k) && typedElsewhere.has(k)) || agreed;
    const difference = previous ? round2(m.amount - previous.amount) : null;
    const percent = previous && previous.amount > 0 ? Math.round((difference / previous.amount) * 1000) / 10 : null;

    const warnings = [];
    if (percent !== null && percent > INCREASE_WARNING_PERCENT) warnings.push({ code: 'increase', level: 'error', text: `Up ${percent}% from the previous bill` });
    if (m.afterDueLow) warnings.push({ code: 'after_due', level: 'error', text: 'Amount after due date is less than the bill — check for a typing mistake' });
    if (alsoBilled.length) {
      warnings.push({
        code: 'also_billed', level: 'error',
        text: `Same meter is also on ${alsoBilled.map((b) => b.billId).join(', ')} within ${SAME_PERIOD_DAYS} days — possible duplicate`
      });
    }
    if (!previous && !m.keys.length && !m.itemKey) warnings.push({ code: 'no_number', level: 'warning', text: 'No meter number typed on this row, so it cannot be compared' });
    else if (!previous) warnings.push({ code: 'no_previous', level: 'warning', text: 'No previous bill found for this meter' });
    if (previous && previous.days > GAP_DAYS) warnings.push({ code: 'gap', level: 'warning', text: `Previous bill is ${previous.days} days older — a month in between may be missing` });
    if (match?.by === 'item') warnings.push({ code: 'by_item', level: 'info', text: 'No meter number typed — compared with the last bill of the same item' });

    return {
      rows: m.rows, type: m.type, itemCode: m.itemCode, itemName: m.itemName, description: m.description,
      meterNumber, amount: m.amount, afterDue: m.afterDue, previous, difference, percent, alsoBilled, warnings
    };
  });

  const matched = meters.filter((m) => m.previous);
  const amount = round2(matched.reduce((s, m) => s + m.amount, 0));
  const previousAmount = round2(matched.reduce((s, m) => s + m.previous.amount, 0));
  return {
    applicable: meters.length > 0,
    billId: bill.billId,
    billDate: bill.billDate,
    increaseWarningPercent: INCREASE_WARNING_PERCENT,
    meters,
    // Only meters that have a previous bill, so the two totals cover the same meters
    totals: {
      billAmount: round2(meters.reduce((s, m) => s + m.amount, 0)),
      matched: matched.length,
      amount,
      previousAmount,
      difference: round2(amount - previousAmount),
      percent: previousAmount > 0 ? Math.round(((amount - previousAmount) / previousAmount) * 1000) / 10 : null
    },
    warningCount: meters.reduce((s, m) => s + m.warnings.filter((w) => w.level === 'error').length, 0)
  };
};

const FIELDS = 'billId financeApBillId billDate createdAt utilityType provider vendorId accountNumber amount duePaymentAmount '
  + 'billLines.storeItem billLines.itemCode billLines.itemName billLines.description billLines.utilityType '
  + 'billLines.meterNumber billLines.amount billLines.duePaymentAmount';

/** Comparison of one utility bill; null when the bill does not exist. */
const getUtilityBillComparison = async (id) => {
  if (!mongoose.Types.ObjectId.isValid(String(id || ''))) return null;
  const UtilityBill = mongoose.model('UtilityBill');
  const bill = await UtilityBill.findById(id).select(FIELDS).lean();
  if (!bill) return null;
  const types = [...new Set(metersOfBill(bill).map((m) => m.type))];
  if (!types.length) return { applicable: false, meters: [], warningCount: 0 };

  const at = new Date(bill.billDate).getTime();
  const others = await UtilityBill.find({
    _id: { $ne: bill._id },
    billDate: { $gte: new Date(at - HISTORY_DAYS * DAY_MS), $lte: new Date(at + SAME_PERIOD_DAYS * DAY_MS) },
    $or: [{ utilityType: { $in: types } }, { 'billLines.utilityType': { $in: types } }],
    approvalStatus: { $ne: 'Rejected' },
    auditStatus: { $not: /^Rejected/ },
    consolidatedIntoBillId: null
  }).select(FIELDS).lean();
  return compareBill(bill, others);
};

module.exports = { getUtilityBillComparison, compareBill, metersOfBill, meterNumbersIn, meterFieldNumber, COMPARED_TYPES };
