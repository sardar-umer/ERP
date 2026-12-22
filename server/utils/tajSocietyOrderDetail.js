/** Price, installments and payments of a society sales order: copied from the Taj ERP at night and when it is opened. */
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyOrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const { callTajProcedure } = require('./tajErpApi');
const { tajOrderCode, text, decode, parseDay } = require('./tajErpValues');
const { paymentsInTovus, refuseTajCopy } = require('./tajSocietyMaster');
const { NOT_IN_DUES } = require('./tajSocietyChargeTypes');

const FRESH_MS = 60 * 1000;
const TIMEOUT_MS = 20000;

const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const sum = (rows, key) => money(rows.reduce((s, r) => s + (r[key] || 0), 0));
// The Taj ERP writes "-" and "null" for empty
const word = (v) => (/^(-|null)$/i.test(text(v)) ? '' : text(v));

const mapInstallments = (rows) => rows.map((i) => ({
  voucherCode: text(i.VoucherCode),
  type: word(i.PaymentType),
  dueDate: parseDay(i.DueDate),
  amount: money(i.AmountToPay),
  paid: money(i.AmountPaid),
  balance: money(i.Balance),
  surcharge: money(i.Surcharge),
  surchargeDiscount: money(i.SurchargeDiscount),
  discount: money(i.Discount),
  narration: word(i.Narrattion)
}));

/** The four Taj ERP answers → one record */
const mapOrderDetail = (orderNumber, { details, installments, payments, statement }) => {
  const d = details[0] || {};
  // The statement has the day the money was paid; the payments list only the day it was recorded
  const paidDays = new Map();
  statement.forEach((s) => {
    const day = parseDay(s.PaidDate);
    if (!day) return;
    const key = `${text(s.VoucherCode)}|${word(s.PaidThrough)}`;
    paidDays.set(key, [...(paidDays.get(key) || []), day]);
  });
  return {
    orderNumber,
    hasDetails: details.length > 0,
    listPrice: money(d.ListPrice),
    discount: money(d.DiscountAmount),
    discountPercent: money(d.DiscountPercent),
    discountValue: money(d.DiscountValue),
    salePrice: money(d.SalePrice),
    downPayment: money(d.DownPayment),
    processingFee: money(d.ProcessingFee),
    numberOfInstallments: Number(d.NumberOfInstallments) || 0,
    installmentAmount: money(d.InstallmentAmount),
    installmentStartDate: parseDay(d.InstallmentStartDate),
    mobile: word(d.MobileNumber),
    customerType: word(d.CustomerType),
    plotStreet: word(d.Street),
    plotCategory: decode(word(d.PlotCategory)),
    project: word(d.Project),
    formNumber: word(d.FormNumber),
    referenceNumber: word(d.NoteRefNumber),
    agentShortName: word(d.AgentName),
    tajAgentId: Number(d.AgentID) || null,
    commissionPercent: money(d.CommisionPercent),
    commissionValue: money(d.CommisionValue),
    referralEmployeeCode: word(d.RefferalEmployeeCode),
    referralCnic: word(d.RefferalCNIC),
    tajPlotId: Number(d.PlotId) || null,
    itemCode: word(d.ItemCode),
    restrictedTill: parseDay(d.RestrictedTill),
    enteredBy: word(d.CreatedBy),
    comments: word(d.Comments),
    installments: mapInstallments(installments),
    // Installments without a payment come as rows without an amount
    payments: payments.filter((p) => Number(p.AmountPaid)).map((p) => {
      const voucherCode = text(p.VoucherCode);
      const instrument = word(p.InstrumentNumber);
      return {
        voucherCode,
        instrument,
        amount: money(p.AmountPaid),
        paidOn: (paidDays.get(`${voucherCode}|${instrument}`) || []).shift() || null,
        recordedOn: parseDay(p.MarkedOn)
      };
    }),
    payableNow: statement.length ? money(statement[0].CurrentPayable) : null
  };
};

/** Today in Pakistan as UTC midnight, the way due dates are stored */
const todayInPakistan = () => new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })}T00:00:00.000Z`);

/** Real status from the amounts: the Taj ERP leaves paid installments on "Pending" */
const installmentStatus = (i, today) => {
  if (i.balance - (i.discount || 0) <= 0) return 'Paid'; // the balance still has the discount in it
  if (i.dueDate && i.dueDate < today) return i.paid > 0 ? 'Partly paid, overdue' : 'Overdue';
  return i.paid > 0 ? 'Partly paid' : 'Not due yet';
};

const inDues = (i) => !NOT_IN_DUES.includes(i.type);

/**
 * What is owed today, as on the Taj ERP's account statement: everything due up to today, less discounts and payments,
 * plus surcharge. Transfer and file opening fees are left out (`fees`), and money already paid on installments that are
 * not due yet counts (`paidAhead`). The balance alone is not what is owed: the Taj ERP leaves discounted amounts in it.
 */
const duesOf = (all, today) => {
  const installments = all.filter(inDues);
  const late = installments.filter((i) => i.dueDate && i.dueDate <= today);
  const later = installments.filter((i) => !late.includes(i));
  const owed = (i) => (i.balance || 0) - (i.discount || 0);
  const unpaid = late.filter((i) => owed(i) > 1);
  const overdue = money(late.reduce((s, i) => s + owed(i), 0));
  const surcharge = money(sum(late, 'surcharge') - sum(late, 'surchargeDiscount') - sum(late, 'surchargePaid'));
  const paidAhead = sum(later, 'paid');
  return {
    overdue,
    surcharge,
    paidAhead,
    payable: Math.max(0, money(overdue + surcharge - paidAhead)),
    notDue: money(later.reduce((s, i) => s + owed(i), 0)),
    fees: money(all.filter((i) => !inDues(i)).reduce((s, i) => s + owed(i), 0)),
    lateCount: unpaid.length,
    oldestDue: unpaid.reduce((first, i) => (!first || i.dueDate < first ? i.dueDate : first), null)
  };
};

const present = (detail) => {
  const today = todayInPakistan();
  const typeOf = new Map(detail.installments.map((i) => [i.voucherCode, i.type]));
  const { _id, __v, createdAt, updatedAt, ...rest } = detail;
  const dues = duesOf(detail.installments, today);
  return {
    ...rest,
    payableNow: paymentsInTovus() ? dues.payable : detail.payableNow, // kept in Tovus: today's, not the day of the last copy
    installments: detail.installments
      .map((i) => ({ ...i, status: installmentStatus(i, today), inDues: inDues(i) }))
      .sort((a, b) => (a.dueDate || 0) - (b.dueDate || 0)),
    payments: detail.payments
      .map((p) => ({ ...p, type: typeOf.get(p.voucherCode) || '' }))
      .sort((a, b) => ((b.paidOn || b.recordedOn || 0) - (a.paidOn || a.recordedOn || 0))),
    dues,
    totals: {
      charged: sum(detail.installments, 'amount'),
      paid: sum(detail.installments, 'paid'),
      balance: sum(detail.installments, 'balance'),
      surcharge: sum(detail.installments, 'surcharge'),
      surchargeDiscount: sum(detail.installments, 'surchargeDiscount'),
      discount: sum(detail.installments, 'discount'),
      received: sum(detail.payments, 'amount')
    }
  };
};

/** Installments gone for an order that had them: not believed */
const refuseLostInstallments = async (orderNumber, rows) => {
  if (!rows.length && await TajSocietyOrderDetail.exists({ orderNumber, 'installments.0': { $exists: true } })) {
    throw new Error('The Taj ERP returned no installments for an order that had them');
  }
};

/** Read only the installments of one order and save them (quick: one call) */
async function copyInstallments(orderNumber, { call = callTajProcedure } = {}) {
  if (paymentsInTovus()) return { empty: false }; // what is here is right
  const { rows } = await call('SP_CRM_GetOrderInstallment', { OrderCode: tajOrderCode(orderNumber) }, { timeout: TIMEOUT_MS });
  await refuseLostInstallments(orderNumber, rows);
  const now = new Date();
  await TajSocietyOrderDetail.updateOne(
    { orderNumber },
    { $set: { installments: mapInstallments(rows), installmentsAt: now } },
    { upsert: true }
  );
  await TajSocietyOrder.updateOne({ orderNumber }, { $set: { installmentsAt: now } });
  return { empty: !rows.length };
}

/** Read only what the order says about its plot and save that (quick: one call) */
async function copyPlotDetails(orderNumber, { call = callTajProcedure } = {}) {
  refuseTajCopy();
  const { rows } = await call('SP_CRM_GetOrderDetails', { OrderCode: tajOrderCode(orderNumber) }, { timeout: TIMEOUT_MS });
  if (rows.length) {
    const { listPrice, plotStreet, plotCategory, tajPlotId, itemCode } = mapOrderDetail(orderNumber, { details: rows, installments: [], payments: [], statement: [] });
    await TajSocietyOrderDetail.updateOne({ orderNumber }, { $set: { listPrice, plotStreet, plotCategory, tajPlotId, itemCode } }, { upsert: true });
  }
  await TajSocietyOrder.updateOne({ orderNumber }, { $set: { plotAt: new Date() } });
  return { empty: !rows.length };
}

/**
 * Read one order from the Taj ERP and save the copy. Throws when it cannot be read; the old copy then stays.
 * The statement is the slow one, so the other three are read one by one beside it: never more than two calls at once.
 */
async function copyOrderDetail(orderNumber, { call = callTajProcedure } = {}) {
  refuseTajCopy();
  const read = async (procedure) => (await call(procedure, { OrderCode: tajOrderCode(orderNumber) }, { timeout: TIMEOUT_MS })).rows;
  const readOthers = async () => ({
    details: await read('SP_CRM_GetOrderDetails'),
    installments: await read('SP_CRM_GetOrderInstallment'),
    payments: await read('SP_CRM_GetInstallmentPayments')
  });
  const [statement, others] = await Promise.all([read('SP_RPT_CustomerAccountStatement'), readOthers()]);
  const answers = { ...others, statement };

  const empty = !answers.details.length && !answers.installments.length;
  await refuseLostInstallments(orderNumber, answers.installments);

  let fresh = mapOrderDetail(orderNumber, answers);
  // The Taj ERP's API leaves out the details of about 400 orders; those from its database backup stay
  if (!answers.details.length && await TajSocietyOrderDetail.exists({ orderNumber, hasDetails: true })) {
    const { installments, payments, payableNow } = fresh;
    fresh = { installments, payments, payableNow };
  }
  const now = new Date();
  const detail = await TajSocietyOrderDetail.findOneAndUpdate(
    { orderNumber },
    { $set: { ...fresh, installmentsAt: now, fetchedAt: now } },
    { upsert: true, new: true }
  ).lean();
  // Keep the list in step when the status has changed since it was last read
  const status = text(answers.details[0]?.StatusName);
  await TajSocietyOrder.updateOne({ orderNumber }, { $set: { detailAt: now, installmentsAt: now, ...(status ? { status } : {}) } });
  return { detail, empty };
}

/** Returns { detail, stale }; stale = the Taj ERP did not answer, so this is the last copy */
async function getOrderDetail(orderNumber, { refresh = false, call = callTajProcedure } = {}) {
  // Only the installments copied (fetchedAt null): not enough to show the order
  const saved = await TajSocietyOrderDetail.findOne({ orderNumber, fetchedAt: { $ne: null } }).lean();
  if (saved && (paymentsInTovus() || (!refresh && Date.now() - saved.fetchedAt.getTime() < FRESH_MS))) return { detail: present(saved), stale: false };
  try {
    const { detail } = await copyOrderDetail(orderNumber, { call });
    return { detail: present(detail), stale: false };
  } catch (err) {
    if (saved) return { detail: present(saved), stale: true };
    throw err;
  }
}

module.exports = { getOrderDetail, copyOrderDetail, copyInstallments, copyPlotDetails, mapOrderDetail, installmentStatus, duesOf, todayInPakistan };
