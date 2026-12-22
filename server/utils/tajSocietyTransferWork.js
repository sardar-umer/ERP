/**
 * Plot transfers once Tovus keeps them: create, approve (Approval Master, type "Transfer"), finish, cancel.
 * As in the Taj ERP: a transfer puts its fee on the order, an Open Transfer is closed when it becomes a real one, and the
 * last approval makes the purchaser the owner. Added: money, liens and other requests are checked, not only shown.
 *
 * A transfer, its order and its approval are separate records. Each step can be done again, so one that was cut off is
 * finished by pressing the same button once more, and never done twice.
 */
const Transfer = require('../models/tajResidencia/TajSocietyTransfer');
const History = require('../models/tajResidencia/TajSocietyHistory');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Lien = require('../models/tajResidencia/TajSocietyLien');
const Merger = require('../models/tajResidencia/TajSocietyMerger');
const OrderRequest = require('../models/tajResidencia/TajSocietyOrderRequest');
const Doc = require('../models/tajResidencia/TajSocietyApprovalDocument');
const Setup = require('../models/tajResidencia/TajSocietyApprovalSetup');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const approvals = require('./tajSocietyApprovals');
const { nextVoucherCodes } = require('./tajSocietyCharges');
const { withFigures, nameOf } = require('./tajSocietyReceipts');
const { withCheckLists } = require('./tajSocietyCheckList');
const { feesForOrder } = require('./tajSocietyTransferFees');
const { forgetDues } = require('./tajSocietyDues');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { todayInPakistan } = require('./tajSocietyOrderDetail');
const { CLOSED } = require('./tajSocietyChargeTypes');

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const rs = (v) => `Rs ${money(v).toLocaleString('en-PK')}`;
const word = (v, max = 1000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const personText = (p) => `${p.name || 'No name'}, code ${p.code || 'none'}, CNIC ${p.cnic || 'none'}`;

const mustBeOn = () => {
  if (!paymentsInTovus()) throw refuse(409, 'Transfers are still kept in the Taj ERP. Working on them in Tovus starts on the day of the switch-over.');
};

const DUE_DAYS = 30; // as in the Taj ERP
const NOT_NOW = [...CLOSED, 'Buyback Inprogress', 'Merger In Progress', 'NOT TRANSFERABLE', 'UNDER RESTRICTION'];
const FEE = 'Transfer Fee';
const OPENING_FEE = 'File Opening Fee';
const isOpenType = (typeName) => /^open transfer$/i.test(typeName || '');
// Numbers of the approval authorities (Approval Master)
const FINANCE = [39, 29];
const IN_PROGRESS = { $in: ['', null] }; // copied ones have no state
const PHOTOS = { seller: 'Seller photo', purchaser: 'Purchaser photo', combined: 'Combined photo' };

// ─── Fees: always as they are on the order now ───

const vouchersOf = (t, installments) => {
  if (t.vouchers) return installments.filter((i) => t.vouchers.some((v) => v.voucherCode === i.voucherCode));
  // Copied from the Taj ERP: the order's latest one of that kind
  const latest = installments.filter((i) => i.type === (isOpenType(t.typeName) ? OPENING_FEE : FEE)).sort((a, b) => Number(b.voucherCode) - Number(a.voucherCode))[0];
  return latest && (isOpenType(t.typeName) || money(latest.amount) === money(t.fee)) ? [latest] : [];
};

const withFees = async (transfers) => {
  if (!paymentsInTovus()) return transfers;
  const open = transfers.filter((t) => !t.removedFromTajAt).map((t) => t.orderNumber);
  const details = await OrderDetail.find({ orderNumber: { $in: open } }).select('orderNumber installments').lean();
  const byOrder = new Map(details.map((d) => [d.orderNumber, d.installments]));
  return transfers.map((t) => {
    if (t.removedFromTajAt) return t;
    const fees = vouchersOf(t, byOrder.get(t.orderNumber) || []);
    if (!fees.length && !t.vouchers) return { ...t, fees };
    const total = (key) => money(fees.reduce((s, i) => s + (i[key] || 0), 0));
    return {
      ...t,
      fee: total('amount'),
      feePaid: total('paid'),
      feeDiscount: total('discount'),
      fees: fees.map((i) => ({ voucherCode: i.voucherCode, type: i.type, amount: i.amount, paid: i.paid || 0, discount: i.discount || 0, left: Math.max(0, money(i.amount - (i.discount || 0) - (i.paid || 0))) }))
    };
  });
};

// ─── What stands in the way of a transfer ───

const REQUEST_NAMES = { buyback: 'buyback', cancellation: 'cancellation', upgrade: 'upgrade or downgrade' };

/** state: ok, warning, or blocked (the transfer cannot go on) */
const checksOf = async (order) => {
  const { orderNumber } = order;
  const now = new Date();
  const [lien, request, merger, detail] = await Promise.all([
    Lien.findOne({ orderNumber, removedFromTajAt: null, $or: [{ dischargeDate: null }, { dischargeDate: { $gt: now } }] }).select('bank').lean(),
    OrderRequest.findOne({ orderNumber, state: 'in_progress' }).select('kind').lean(),
    Merger.findOne({ state: 'pending', 'orders.orderNumber': orderNumber }).select('requestNumber').lean(),
    OrderDetail.findOne({ orderNumber }).select('installments').lean()
  ]);
  const checks = [];
  const add = (label, state, text) => checks.push({ label, state, text });
  if (NOT_NOW.includes(order.status)) add('Order status', 'blocked', `The order is "${order.status}": it cannot be transferred`);
  else if (order.status === 'POSTED') add('Order status', 'ok', 'POSTED');
  else add('Order status', 'warning', `The order is "${order.status || 'without status'}", not POSTED`);
  if (request) add('Other request', 'blocked', `A ${REQUEST_NAMES[request.kind]} request is in progress for this order`);
  else if (merger) add('Other request', 'blocked', `The order is in merger request TM-${merger.requestNumber}`);
  if (lien) add('Lien', 'blocked', `The plot is under lien: ${lien.bank || 'bank not recorded'}`);
  else add('Lien', 'ok', 'No lien');
  const today = todayInPakistan();
  const owed = (i) => i.balance - (i.discount || 0); // the balance still has the discount in it
  const overdue = (detail?.installments || []).filter((i) => ![FEE, OPENING_FEE].includes(i.type) && owed(i) > 1 && i.dueDate && i.dueDate < today);
  if (overdue.length) add('Overdue installments', 'warning', `${rs(overdue.reduce((s, i) => s + owed(i), 0))} overdue in ${overdue.length} installment${overdue.length === 1 ? '' : 's'}`);
  else add('Overdue installments', detail ? 'ok' : 'warning', detail ? 'Nothing overdue' : 'The installments of this order are not in Tovus');
  return checks;
};
const refuseBlocked = (checks) => {
  const blocked = checks.filter((c) => c.state === 'blocked');
  if (blocked.length) throw refuse(409, blocked.map((c) => c.text).join('. '));
};

const orderBy = async (v) => {
  const order = await Order.findOne({ orderNumber: Number(v) || 0 }).lean();
  if (!order) throw refuse(404, 'This sales order is not in Tovus');
  return order;
};
const openTransferOf = (orderNumber) => Transfer.findOne({ orderNumber, removedFromTajAt: null }).sort({ tajId: -1 }).lean();

/** The Create window: the order, its owner, what stands in the way and what a transfer costs */
const checkOrder = async (orderNumber) => {
  const order = await orderBy(orderNumber);
  const [checks, open, detail, all] = await Promise.all([
    checksOf(order), openTransferOf(order.orderNumber), OrderDetail.findOne({ orderNumber: order.orderNumber }).select('mobile').lean(),
    feesForOrder({ size: order.plotSize, orderType: order.orderType })
  ]);
  const to = open?.purchaser?.name ? `, to ${open.purchaser.name}` : '';
  let text = 'No other transfer in progress';
  if (open) text = isOpenType(open.typeName) ? `Open Transfer ${open.tajId}${to} is closed when this one is created` : `Transfer ${open.tajId} is already in progress for this order${to}`;
  checks.splice(1, 0, { label: 'Other transfer', state: !open ? 'ok' : isOpenType(open.typeName) ? 'warning' : 'blocked', text });
  return {
    inTovus: true,
    order: {
      orderNumber: order.orderNumber, size: order.plotSize, sector: order.block, status: order.status, paymentPlan: order.paymentPlan,
      customer: { name: order.customerName, code: order.customerCode, cnic: order.cnic, mobile: detail?.mobile || '' }
    },
    checks,
    fees: all.filter((f) => !open || !isOpenType(f.typeName)),
    feesError: null
  };
};

// ─── Create ───

const customerBy = async (tajId, label) => {
  const c = await Customer.findOne({ tajId: Number(tajId) || 0, removedFromTajAt: null }).select('tajId code name cnic cnicDigits mobile').lean();
  if (!c) throw refuse(400, `Choose the ${label}`);
  return c;
};
const readFee = (v) => {
  const n = v === undefined || v === null || v === '' ? 0 : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 99999999 || money(n) !== n) throw refuse(400, 'Enter a correct file opening fee');
  return n;
};
const line = (user, note) => ({ at: new Date(), byName: nameOf(user), note });

/** Puts the transfer's fees on its order. One that was there before is never added again, also when it was deleted since. */
const putVouchers = async (t, user) => {
  if (t.vouchersAt || !t.vouchers?.length) return;
  const saved = await change(OrderDetail, { orderNumber: t.orderNumber }, (d) => {
    const seen = new Set([...d.installments.map((i) => i.voucherCode), ...(d.chargeLog || []).map((l) => l.voucherCode)]);
    const missing = t.vouchers.filter((v) => !seen.has(v.voucherCode));
    if (!missing.length) return null;
    const narration = `Transfer ${t.tajId} to ${t.purchaser.name}`;
    return {
      ...withFigures([...d.installments, ...missing.map((v) => ({
        voucherCode: v.voucherCode, type: v.type, dueDate: v.dueDate, amount: v.amount, paid: 0, balance: v.amount, surcharge: 0, surchargeDiscount: 0, surchargePaid: 0, discount: 0, narration
      }))], d.payments),
      chargeLog: [...(d.chargeLog || []), ...missing.map((v) => ({ at: new Date(), by: user._id, byName: nameOf(user), action: 'Added', voucherCode: v.voucherCode, note: `${v.type}, ${rs(v.amount)}`, reason: narration }))]
    };
  });
  if (!saved) throw refuse(409, `The installments of order ${t.orderNumber} are not in Tovus, so its transfer fee cannot be added`);
  await Transfer.updateOne({ tajId: t.tajId }, { $set: { vouchersAt: new Date() } });
  forgetDues();
};

const deleteApproval = (tajId, user) => Doc.updateMany(
  { openTransfer: tajId },
  { $set: { state: 'deleted', waitingFor: null, openTransfer: null, closedAt: new Date(), deletedByName: nameOf(user) } }
);

const create = async (body, user) => {
  mustBeOn();
  const order = await orderBy(body?.orderNumber);
  const checks = await checksOf(order);
  refuseBlocked(checks);
  const old = await openTransferOf(order.orderNumber);
  if (old && !isOpenType(old.typeName)) throw refuse(409, `Transfer ${old.tajId} is already in progress for this order`);
  if (old && !['', undefined].includes(old.state)) throw refuse(409, `Transfer ${old.tajId} is being saved by somebody else`);
  const fee = (await feesForOrder({ size: order.plotSize, orderType: order.orderType })).find((f) => f.tajId === Number(body.feeId));
  if (!fee) throw refuse(400, 'Choose the transfer type');
  if (old && isOpenType(fee.typeName)) throw refuse(409, `Open Transfer ${old.tajId} is already in progress for this order`);
  const openingFee = readFee(body.openingFee);
  const purchaser = await customerBy(body.purchaserTajId, 'purchaser');
  const jointIds = Array.isArray(body.jointTajIds) ? [...new Set(body.jointTajIds.map(Number))] : [];
  if (jointIds.length > 10) throw refuse(400, 'A transfer can have up to 10 joint purchasers');
  if (jointIds.includes(purchaser.tajId)) throw refuse(400, `${purchaser.name} is the purchaser already`);
  const joint = await Promise.all(jointIds.map((id) => customerBy(id, 'joint purchaser')));
  if (purchaser.code === order.customerCode && purchaser.cnicDigits === order.cnicDigits && !joint.length) throw refuse(409, `${purchaser.name} already owns this order`);
  const detail = await OrderDetail.findOne({ orderNumber: order.orderNumber }).select('mobile installments').lean();
  if (!detail) throw refuse(409, `The installments of order ${order.orderNumber} are not in Tovus`);
  await approvals.prepare();
  await approvals.transferRoute(); // nothing is saved when there is nobody to approve it

  const [tajId] = await nextNumbers('transfer', {
    highest: async () => {
      const [a, b] = await Promise.all([Transfer.findOne().sort({ tajId: -1 }).select('tajId').lean(), History.findOne({ kind: 'transfer' }).sort({ tajId: -1 }).select('tajId').lean()]);
      return Math.max(a?.tajId || 0, b?.tajId || 0);
    },
    taken: async (numbers) => await Transfer.exists({ tajId: { $in: numbers } }) || History.exists({ kind: 'transfer', tajId: { $in: numbers } })
  });
  const today = todayInPakistan();
  const dueDate = new Date(today.getTime() + DUE_DAYS * 24 * 60 * 60 * 1000);
  const charges = [[FEE, fee.fee], [OPENING_FEE, openingFee]].filter(([, amount]) => amount > 0);
  const codes = charges.length ? await nextVoucherCodes(charges.length) : [];
  const pick = ({ tajId: id, code, name, cnic, mobile }) => ({ tajId: id, code, name, cnic, mobile: mobile || '' });

  // The Open Transfer gives way first: an order has only one transfer in progress
  const kept = old ? vouchersOf(old, detail.installments).filter((i) => i.type === OPENING_FEE) : [];
  if (old) {
    const done = await Transfer.updateOne({ tajId: old.tajId, state: IN_PROGRESS, removedFromTajAt: null }, {
      $set: { state: 'converted', removedFromTajAt: new Date(), openOrder: null, closedByName: nameOf(user), closeNote: `Converted to transfer ${tajId}` }
    });
    if (!done.modifiedCount) throw refuse(409, `Transfer ${old.tajId} was just changed by somebody else. Search again.`);
  }
  let saved;
  try {
    saved = await Transfer.create({
      tajId, orderNumber: order.orderNumber, orderCode: order.orderCode, transferDate: today, typeName: fee.typeName, plotSize: order.plotSize,
      isSpecial: body.isSpecial === true, notes: word(body.notes), through: word(body.through, 150), taxNote: '',
      seller: { name: order.customerName, code: order.customerCode, cnic: order.cnic, cnicDigits: order.cnicDigits, mobile: detail.mobile || '' },
      purchaser: { name: purchaser.name, code: purchaser.code, cnic: purchaser.cnic, cnicDigits: purchaser.cnicDigits, mobile: purchaser.mobile || '' },
      customerTajId: purchaser.tajId, ...(joint.length ? { jointPurchasers: joint.map(pick) } : {}),
      fee: fee.fee + openingFee, openOrder: order.orderNumber, replaces: old?.tajId ?? null,
      vouchers: [...kept.map((i) => ({ voucherCode: i.voucherCode, type: i.type, amount: i.amount, dueDate: i.dueDate })), ...charges.map(([type, amount], k) => ({ voucherCode: codes[k], type, amount, dueDate }))],
      ...(old ? { photos: { seller: old.photos?.seller, combined: old.photos?.combined }, hasSellerPhoto: old.hasSellerPhoto, hasCombinedPhoto: old.hasCombinedPhoto } : {}),
      createdByName: nameOf(user), log: [line(user, old ? `Created from Open Transfer ${old.tajId}` : 'Created')]
    });
  } catch (err) {
    if (old) await Transfer.updateOne({ tajId: old.tajId, state: 'converted' }, { $set: { state: '', removedFromTajAt: null, openOrder: old.openOrder ?? null, closedByName: '', closeNote: '' } });
    if (err.code === 11000) throw refuse(409, 'Somebody else just created a transfer for this order');
    throw err;
  }
  if (old) await deleteApproval(old.tajId, user);
  await putVouchers(saved.toObject(), user);
  await approvals.sendTransfer(tajId, null, user);
  return { tajId, vouchers: codes };
};

// ─── While it is in progress ───

const inProgress = async (v) => {
  const t = await Transfer.findOne({ tajId: Number(v) || 0 }).lean();
  if (!t) throw refuse(404, 'This transfer does not exist');
  if (t.removedFromTajAt) throw refuse(409, `Transfer ${t.tajId} is closed already`);
  return t;
};
const BEING_SAVED = 'This transfer is being finished or cancelled. Load the page again.';

/** Notes, tax and the special mark: what is not part of what the approvers decide on */
const edit = async (tajId, body, user) => {
  mustBeOn();
  const t = await inProgress(tajId);
  const next = {
    ...(typeof body?.notes === 'string' ? { notes: word(body.notes) } : {}),
    ...(typeof body?.taxNote === 'string' ? { taxNote: word(body.taxNote) } : {}),
    ...(typeof body?.isSpecial === 'boolean' ? { isSpecial: body.isSpecial } : {})
  };
  const LABELS = { notes: 'Notes', taxNote: 'Tax', isSpecial: 'Special' };
  const show = (v) => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : v || 'empty');
  const changed = Object.keys(next).filter((k) => next[k] !== (t[k] ?? ''));
  if (!changed.length) throw refuse(400, 'Nothing was changed');
  const saved = await Transfer.updateOne({ tajId: t.tajId, state: IN_PROGRESS, removedFromTajAt: null, updatedAt: t.updatedAt }, {
    $set: next, $push: { log: line(user, changed.map((k) => `${LABELS[k]}: ${show(t[k])} → ${show(next[k])}`).join('; ')) }
  });
  if (!saved.modifiedCount) throw refuse(409, 'Somebody just changed this transfer. Load the page again.');
  return { tajId: t.tajId };
};

const savePhoto = async (tajId, kind, upload, user) => {
  mustBeOn();
  if (!Object.hasOwn(PHOTOS, kind)) throw refuse(404, 'There is no such photo');
  if (!upload || !/\.(jpe?g|png)$/i.test(upload.originalname)) throw refuse(400, 'Choose a picture (JPG or PNG)');
  const t = await inProgress(tajId);
  await approvals.withFile(upload, user, async (file) => {
    const saved = await Transfer.updateOne({ tajId: t.tajId, state: IN_PROGRESS, removedFromTajAt: null }, {
      $set: { [`photos.${kind}`]: file }, $push: { log: line(user, `${PHOTOS[kind]} ${t.photos?.[kind]?.id ? 'replaced' : 'added'}`) }
    });
    if (!saved.modifiedCount) throw refuse(409, BEING_SAVED);
  });
  return { tajId: t.tajId };
};
const photo = async (tajId, kind) => {
  const t = Object.hasOwn(PHOTOS, kind) ? await Transfer.findOne({ tajId: Number(tajId) || 0 }).select('photos').lean() : null;
  if (!t?.photos?.[kind]?.id) throw refuse(404, 'This photo is not in Tovus');
  return approvals.readFile(String(t.photos[kind].id));
};

// ─── Approve and finish ───

const isOwner = (order, seller) => Boolean((order.customerCode && order.customerCode === seller.code) || (order.cnicDigits && order.cnicDigits === seller.cnicDigits));

const purchaserOf = async (t) => {
  const where = t.customerTajId ? { tajId: t.customerTajId } : { code: t.purchaser.code, cnicDigits: t.purchaser.cnicDigits };
  const c = await Customer.findOne(where).select('tajId code name cnic cnicDigits mobile').lean();
  if (!c?.name) throw refuse(409, `The purchaser ${t.purchaser.name} is not in Tovus's customer list`);
  return c;
};

const checkFinish = async (t) => {
  const order = await orderBy(t.orderNumber);
  refuseBlocked(await checksOf(order));
  if (!isOwner(order, t.seller)) throw refuse(409, `The seller ${t.seller.name} no longer owns order ${order.orderNumber}: it is ${order.customerName}'s now. Cancel this transfer.`);
  await purchaserOf(t);
};

/** Before an approval is saved. authority = number of the authority that decides; last = it makes the purchaser the owner */
const checkApprove = async (tajId, { authority, last }) => {
  const t = await inProgress(tajId);
  if (t.state) throw refuse(409, BEING_SAVED);
  if (!last && !FINANCE.includes(authority)) return;
  const [now] = await withFees([t]);
  const left = money(now.fee - now.feePaid - now.feeDiscount);
  if (left >= 1) throw refuse(409, `${rs(left)} of the transfer fee is not paid yet. Receive it in Bank Deposits, or give a discount on its voucher, first.`);
  if (!last) return;
  if (isOpenType(t.typeName)) throw refuse(409, 'An Open Transfer is not finished: create the real transfer for this order when the buyer is known, and this one is closed');
  const [{ checkList }] = await withCheckLists([t]);
  const missing = checkList.items.filter((i) => i.isRequired && !i.done);
  if (missing.length) throw refuse(409, `The check list is not complete: ${missing.map((i) => i.name).join(', ')}`);
  await checkFinish(t);
};

/** The purchaser becomes the owner of the order. Runs after the last approval. */
const finish = async (tajId, user) => {
  mustBeOn();
  const t = await inProgress(tajId);
  if (!['', 'finishing', undefined].includes(t.state)) throw refuse(409, BEING_SAVED);
  if (!await Doc.exists({ openTransfer: t.tajId, state: 'approved' })) throw refuse(409, 'This transfer does not have all its approvals yet');
  const already = await Order.exists({ orderNumber: t.orderNumber, 'ownerLog.transfer': t.tajId });
  if (!already) {
    await checkFinish(t);
    const claimed = await Transfer.updateOne({ tajId: t.tajId, state: { $in: ['', null, 'finishing'] }, removedFromTajAt: null }, { $set: { state: 'finishing' } });
    if (!claimed.matchedCount) throw refuse(409, BEING_SAVED);
  }
  const buyer = await purchaserOf(t);
  const [now] = await withFees([t]);
  try {
    await change(Order, { orderNumber: t.orderNumber }, (order) => {
      if ((order.ownerLog || []).some((l) => l.transfer === t.tajId)) return null;
      if (NOT_NOW.includes(order.status)) throw refuse(409, `The order is "${order.status}": it cannot be transferred`);
      if (!isOwner(order, t.seller)) throw refuse(409, `The seller ${t.seller.name} no longer owns this order`);
      const before = order.jointOwners?.length ? ` Joint owners until then: ${order.jointOwners.map(personText).join('; ')}.` : '';
      return {
        customerName: buyer.name, customerCode: buyer.code, cnic: buyer.cnic, cnicDigits: buyer.cnicDigits,
        jointOwners: t.jointPurchasers || [],
        ownerLog: [...(order.ownerLog || []), {
          ...line(user, `Transfer ${t.tajId} (${t.typeName}): from ${personText({ name: order.customerName, code: order.customerCode, cnic: order.cnic })} to ${personText(buyer)}.${before}`), transfer: t.tajId
        }]
      };
    });
  } catch (err) {
    if (err.statusCode) await Transfer.updateOne({ tajId: t.tajId, state: 'finishing' }, { $set: { state: '' } });
    throw err;
  }
  // The seller's phone and next of kin do not belong on the purchaser's order
  let kin = '';
  await change(OrderDetail, { orderNumber: t.orderNumber }, (d) => {
    kin = d.nextOfKin?.name || '';
    return { mobile: buyer.mobile || '', nextOfKin: null };
  });
  await Transfer.updateOne({ tajId: t.tajId, state: 'finishing' }, {
    $set: {
      state: 'finished', removedFromTajAt: new Date(), openOrder: null, closedByName: nameOf(user), fee: now.fee, feePaid: now.feePaid, feeDiscount: now.feeDiscount
    },
    $push: { log: line(user, `Finished: ${buyer.name} is the owner now${kin ? `. The seller's next of kin (${kin}) was taken off the order` : ''}`) }
  });
  forgetDues();
  return { tajId: t.tajId };
};

/** Closes it without a new owner. Its unpaid fees are taken off the order; one with money on it stays. */
const cancel = async (tajId, body, user) => {
  mustBeOn();
  const reason = word(body?.reason, 500);
  if (reason.length < 3) throw refuse(400, 'Write the reason');
  const t = await inProgress(tajId);
  if (await Order.exists({ orderNumber: t.orderNumber, 'ownerLog.transfer': t.tajId })) throw refuse(409, 'The purchaser is the owner already: this transfer can no longer be cancelled');
  const claimed = await Transfer.updateOne({ tajId: t.tajId, state: { $in: ['', null, 'cancelling'] }, removedFromTajAt: null }, { $set: { state: 'cancelling', closeNote: reason, closedByName: nameOf(user) } });
  if (!claimed.matchedCount) throw refuse(409, BEING_SAVED);
  await deleteApproval(t.tajId, user);
  const [now] = await withFees([t]);
  const codes = (now.fees || []).map((f) => f.voucherCode);
  let kept = [];
  if (codes.length) {
    await change(OrderDetail, { orderNumber: t.orderNumber }, (d) => {
      const mine = d.installments.filter((i) => codes.includes(i.voucherCode));
      kept = mine.filter((i) => i.paid || i.surchargePaid || d.payments.some((p) => p.voucherCode === i.voucherCode)).map((i) => i.voucherCode);
      const gone = mine.filter((i) => !kept.includes(i.voucherCode));
      if (!gone.length) return null;
      return {
        ...withFigures(d.installments.filter((i) => !gone.includes(i)), d.payments),
        chargeLog: [...(d.chargeLog || []), ...gone.map((i) => ({ at: new Date(), by: user._id, byName: nameOf(user), action: 'Deleted', voucherCode: i.voucherCode, note: `${i.type}, ${rs(i.amount)}`, reason: `Transfer ${t.tajId} was cancelled: ${reason}` }))]
      };
    });
  }
  await Transfer.updateOne({ tajId: t.tajId, state: 'cancelling' }, {
    $set: { state: 'cancelled', removedFromTajAt: new Date(), openOrder: null, fee: now.fee, feePaid: now.feePaid, feeDiscount: now.feeDiscount }, $push: { log: line(user, `Cancelled: ${reason}`) }
  });
  forgetDues();
  return { tajId: t.tajId, keptVouchers: kept };
};

/** Before it goes to the approvers */
const prepareToSend = async (t, user) => {
  if (t.state) throw refuse(409, BEING_SAVED);
  await putVouchers(t, user);
};

// ─── Lists ───

const HIDDEN = '-__v -createdAt';

/** Where a transfer stands: 'new' (not sent, or sent back), an authority's number, or 'finish' (approved, but cut off) */
const placeOf = (doc, numbers) => {
  if (!doc || doc.state === 'rejected') return 'new';
  return doc.state === 'approved' ? 'finish' : String(numbers.get(String(doc.stages[doc.stage].authority)) || 'new');
};

/** Transfers in progress with their approval and place. at = places; passed = also those that went on from there */
const openTransfers = async (filter, user, { at = [], passed = false } = {}) => {
  const found = await Transfer.find(filter).select(HIDDEN).sort({ tajId: -1 }).lean();
  const [rows, docs, setup] = await Promise.all([
    withFees(found), approvals.ofTransfers(found.map((t) => t.tajId), user), Setup.find({ kind: 'authority' }).select('number').lean()
  ]);
  const numbers = new Map(setup.map((a) => [String(a._id), a.number]));
  const all = rows.map((t) => {
    const approval = docs.get(t.tajId) || null;
    return { ...t, approval, at: placeOf(approval, numbers), stage: approval && approval.state !== 'rejected' ? approval.stage : 0 };
  });
  const wentOn = (t) => passed && t.approval && t.approval.state !== 'rejected' && t.approval.stages.some((s, i) => i < t.approval.stage && at.includes(String(numbers.get(String(s.authority)))));
  return { all, rows: at.length ? all.filter((t) => at.includes(t.at) || wentOn(t)) : all };
};

/** The places to choose from: the stages as they are set up now, and those that transfers still wait at */
const placesOf = async (all) => {
  const { authorities, types, stages } = await approvals.getSetup();
  const type = types.find((x) => x.number === approvals.TRANSFER_TYPE);
  const byId = new Map(authorities.map((a) => [String(a._id), a]));
  const route = stages.filter((s) => String(s.documentType) === String(type?._id)).map((s) => byId.get(String(s.authority))).filter(Boolean);
  const list = [{ key: 'new', label: 'Not sent or sent back' }, ...route.map((a) => ({ key: String(a.number), label: a.name }))];
  all.forEach((t) => {
    if (!list.some((p) => p.key === t.at)) list.push({ key: t.at, label: t.at === 'finish' ? 'Approved, to be finished' : t.approval.stages[t.approval.stage].authorityName });
  });
  return [...new Map(list.map((p) => [p.key, p])).values()].map((p) => ({ ...p, n: all.filter((t) => t.at === p.key).length }));
};

module.exports = {
  checkOrder, create, edit, savePhoto, photo, checkApprove, finish, cancel, prepareToSend, withFees, openTransfers, placesOf, isOpenType
};
