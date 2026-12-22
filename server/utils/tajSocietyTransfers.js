/**
 * Plot transfers: Taj ERP → Tovus (read only on the Taj ERP side).
 * The Taj ERP needs up to 20 seconds for the list, so pages show the Tovus copy at once and it is read again
 * in the background when it is older than 5 minutes.
 */
const TajSocietyTransfer = require('../models/tajResidencia/TajSocietyTransfer');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyOrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const { callTajProcedure } = require('./tajErpApi');
const { text, parseTimestampDay } = require('./tajErpValues');
const { copyInstallments } = require('./tajSocietyOrderDetail');
const { fetchMissingOrders } = require('./tajSocietyOrderSync');
const { feesForOrder } = require('./tajSocietyTransferFees');
const backgroundCopy = require('./tajBackgroundCopy');
const { paymentsInTovus, refuseTajCopy } = require('./tajSocietyMaster');
const { getLiens } = require('./tajSocietyLiens');

const PROCEDURE = 'SP_CRM_GetTransferListingGlobal';
const LIST = 'society_transfers';

// "-" and dots are how staff fill a field they have nothing to write in
const word = (v) => (/^([-.,\s]+|null)$/i.test(text(v)) ? '' : text(v));
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;

const toTransfer = (r) => {
  const person = (who) => ({
    name: word(r[`${who}Name`]),
    code: word(r[`${who}Code`]),
    cnic: word(r[`${who}CNIC`]),
    cnicDigits: text(r[`${who}CNIC`]).replace(/\D/g, ''),
    mobile: word(r[`${who}Mobile`])
  });
  const approvals = [r.TransferApprovalUserID, r.TransferSupervisorApprovalUserID, r.FinanceApprovalUserID, r.FinanceSupervisorApprovalUserID];
  const missing = approvals.findIndex((id) => !Number(id));
  return {
    tajId: Number(r.TransferID),
    orderNumber: Number(text(r.OrderCode)) || null,
    orderCode: text(r.OrderCode),
    transferDate: parseTimestampDay(r.TransferDate),
    typeName: word(r.TransferTypeName),
    plotSize: word(r.ItemSize),
    isSpecial: r.IsSpecialTransfer === true,
    notes: word(r.DescriptionByRequestCreator),
    seller: person('Seller'),
    purchaser: person('Purchaser'),
    fee: money(r.AmountToPay),
    feeDiscount: money(r.DiscountAmount),
    feePaid: money(r.AmountPaid),
    taxNote: word(r.TaxAmountPaid),
    hasCombinedPhoto: Boolean(word(r.CombinedEventImage)),
    hasSellerPhoto: Boolean(word(r.SellerImageName)),
    hasPurchaserPhoto: Boolean(word(r.PurchaserImageName)),
    stage: missing < 0 ? approvals.length : missing
  };
};

const tajSource = async () => (await callTajProcedure(PROCEDURE, {
  OrderCode: '',
  CustomerName: '',
  TransferTypeID: 0,
  // Without dates the Taj ERP returns nothing
  FromCreatedDate: '2000-01-01',
  ToCreatedDate: `${new Date().getFullYear() + 1}-12-31`,
  RecordsToShow: 5000,
  IsActive: true,
  // false = do not filter on that approval, so this is every active transfer
  IsApprovedByRequestCreator: false,
  IsApprovedByTransferSupervisor: false,
  IsApprovedByAccount: false,
  IsApprovedByAccountSupervisor: false
}, { timeout: 90000 })).rows;

/** Read all active transfers and make the Tovus copy the same */
const saveTransfers = async (source = tajSource) => {
  refuseTajCopy();
  const transfers = (await source()).map(toTransfer).filter((t) => Number.isInteger(t.tajId) && t.tajId > 0);
  // An empty answer must not wipe the copy: it is far more likely a Taj ERP problem
  if (!transfers.length) {
    if (await TajSocietyTransfer.exists({ removedFromTajAt: null })) throw new Error('The Taj ERP returned no transfers');
    return 0;
  }
  await TajSocietyTransfer.bulkWrite(transfers.map((t) => ({
    updateOne: { filter: { tajId: t.tajId }, update: { $set: { ...t, removedFromTajAt: null } }, upsert: true }
  })), { ordered: false });
  await TajSocietyTransfer.updateMany(
    { tajId: { $nin: transfers.map((t) => t.tajId) }, removedFromTajAt: null },
    { $set: { removedFromTajAt: new Date() } }
  );
  return transfers.length;
};

const copy = backgroundCopy({ list: LIST, freshMs: 5 * 60 * 1000, read: saveTransfers });

/** Once Tovus keeps them nothing is read any more */
const refreshIfOld = async (options) => (paymentsInTovus() ? { refreshing: false, lastSuccessAt: null, lastError: null } : copy.refreshIfOld(options));

/** Today in Pakistan as UTC midnight, the way due dates are stored */
const todayInPakistan = () => new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })}T00:00:00.000Z`);

/** An order somebody wants to transfer: who owns it, and what stands in the way */
async function checkOrderForTransfer(orderCode) {
  const orderNumber = Number(orderCode);
  const { rows } = await callTajProcedure('SP_CRM_SearchOrderForTransferRequest', { OrderCode: String(orderCode) }, { timeout: 20000 });
  const r = rows.find((x) => Number(text(x.OrderCode)) === orderNumber);
  if (!r) return null;
  const order = {
    orderNumber,
    size: word(r.ItemSize),
    sector: word(r.SectorName),
    status: word(r.StatusName),
    paymentPlan: word(r.Duration),
    customer: { name: word(r.CustomerName), cnic: word(r.CustomerCNIC), mobile: word(r.MobileNumber) }
  };

  // The plot type (residential, commercial) is only in the order list
  let fees = [];
  let feesError = null;
  try {
    if (!await TajSocietyOrder.exists({ orderNumber })) await fetchMissingOrders({ order: String(orderNumber) });
    const saved = await TajSocietyOrder.findOne({ orderNumber }).select('orderType').lean();
    fees = await feesForOrder({ size: order.size, orderType: saved?.orderType });
  } catch (err) {
    feesError = err.message;
  }

  const checks = [];
  const add = (ok, label, message) => checks.push({ state: ok, label, text: message });
  // One part that cannot be read must not hide the others
  const check = async (label, fn) => {
    try {
      await fn((ok, message) => add(ok ? 'ok' : 'warning', label, message));
    } catch (err) {
      add('unknown', label, `Could not be checked. ${err.message}`);
    }
  };
  await check('Order status', async (say) => {
    const posted = order.status.toUpperCase() === 'POSTED';
    say(posted, posted ? 'POSTED' : `The order is "${order.status || 'without status'}", not POSTED`);
  });
  await check('Other transfer', async (say) => {
    const open = await TajSocietyTransfer.findOne({ orderNumber, removedFromTajAt: null }).sort({ tajId: -1 }).lean();
    const id = open?.tajId || Number(r.TransferID) || 0;
    say(!id, id
      ? `Transfer ${id} is already in progress for this order${open?.purchaser?.name ? `, to ${open.purchaser.name}` : ''}`
      : 'No other transfer in progress');
  });
  await check('Lien', async (say) => {
    const { liens } = await getLiens();
    const lien = liens.find((l) => l.orderNumber === orderNumber && (!l.dischargeDate || l.dischargeDate > new Date()));
    say(!lien, lien ? `The plot is under lien: ${lien.bank}` : 'No lien');
  });
  await check('Overdue installments', async (say) => {
    await copyInstallments(orderNumber);
    const detail = await TajSocietyOrderDetail.findOne({ orderNumber }).select('installments').lean();
    const owed = (i) => i.balance - (i.discount || 0); // the copied balance still has the discount in it
    const overdue = (detail?.installments || []).filter((i) => owed(i) > 1 && i.dueDate && i.dueDate < todayInPakistan());
    const sum = money(overdue.reduce((s, i) => s + owed(i), 0));
    say(!overdue.length, overdue.length
      ? `Rs ${sum.toLocaleString('en-PK')} overdue in ${overdue.length} installment${overdue.length === 1 ? '' : 's'}`
      : 'Nothing overdue');
  });
  return { order, checks, fees, feesError };
}

module.exports = { readTransfers: copy.run, refreshIfOld, checkOrderForTransfer, toTransfer, LIST };
