const UtilityStoreItem = require('../models/hr/UtilityStoreItem');
const Account = require('../models/finance/Account');
const Supplier = require('../models/hr/Supplier');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Normalize billLines from request + compute header amount/provider.
 */
const applyBillLinesToPayload = async (billData) => {
  let lines = billData.billLines;
  if (typeof lines === 'string') {
    try {
      lines = JSON.parse(lines);
    } catch {
      lines = [];
    }
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    delete billData.billLines;
    billData.useCentralizedStore = false;
    return billData;
  }

  const normalized = [];
  for (const raw of lines) {
    const quantity = raw.quantity !== undefined && raw.quantity !== null && raw.quantity !== ''
      ? Math.max(Number(raw.quantity), 0)
      : 1;
    const unitPrice = raw.unitPrice !== undefined && raw.unitPrice !== null && raw.unitPrice !== ''
      ? round2(raw.unitPrice)
      : null;
    const discount = Math.max(0, round2(raw.discount));
    let amt = round2(raw.amount);
    if (unitPrice != null) {
      amt = Math.max(0, round2(quantity * unitPrice - discount));
    }
    if (amt <= 0) continue;

    let lineDue = null;
    if (raw.dueDate) {
      const d = new Date(raw.dueDate);
      if (!Number.isNaN(d.getTime())) lineDue = d;
    }

    let storeItem = null;
    if (raw.storeItem) {
      storeItem = await UtilityStoreItem.findById(raw.storeItem)
        .populate('expenseAccount', 'accountNumber name');
    }

    let expenseAccount = raw.expenseAccount || storeItem?.expenseAccount?._id || storeItem?.expenseAccount;
    let expenseAccountNumber = raw.expenseAccountNumber || storeItem?.expenseAccount?.accountNumber || '';
    if (expenseAccount && !expenseAccountNumber) {
      const acc = await Account.findById(expenseAccount).select('accountNumber').lean();
      expenseAccountNumber = acc?.accountNumber || '';
    }

    const attachmentUrl = typeof raw.attachmentUrl === 'string' ? raw.attachmentUrl.trim() : '';
    let attachmentUrls = Array.isArray(raw.attachmentUrls)
      ? raw.attachmentUrls.map((u) => (typeof u === 'string' ? u.trim() : '')).filter(Boolean)
      : [];
    if (!attachmentUrls.length && attachmentUrl) attachmentUrls = [attachmentUrl];
    const primaryAttachmentUrl = attachmentUrls[0] || attachmentUrl;
    const itemCode = String(storeItem?.code || raw.itemCode || '').trim();
    const duePaymentAmount = round2(raw.duePaymentAmount);
    const resolvedUnitPrice = unitPrice != null
      ? unitPrice
      : (quantity ? round2((amt + discount) / quantity) : amt);

    normalized.push({
      storeItem: storeItem?._id || raw.storeItem || null,
      itemCode,
      itemName: (raw.itemName || storeItem?.name || 'Item').trim(),
      description: (raw.description || storeItem?.description || '').trim(),
      utilityType: raw.utilityType || storeItem?.utilityType || billData.utilityType || 'Other',
      meterNumber: raw.meterNumber || storeItem?.meterNumber || '',
      location: raw.location || storeItem?.location || '',
      site: raw.site || storeItem?.site || billData.site || '',
      amount: amt,
      quantity,
      unitPrice: resolvedUnitPrice,
      discount,
      expenseAccount: expenseAccount || null,
      expenseAccountNumber,
      // Store cost center of this row (centralized store bills)
      costCenter: require('./storeBillLineCostCenters').cleanId(raw.costCenter),
      duePaymentAmount: duePaymentAmount > 0 ? duePaymentAmount : 0,
      ...(lineDue ? { dueDate: lineDue } : {}),
      ...(primaryAttachmentUrl || attachmentUrls.length
        ? {
          attachmentUrl: primaryAttachmentUrl,
          attachmentUrls
        }
        : {})
    });
  }

  if (!normalized.length) {
    delete billData.billLines;
    billData.useCentralizedStore = false;
    return billData;
  }

  billData.billLines = normalized;
  billData.useCentralizedStore = true;
  billData.amount = round2(normalized.reduce((s, l) => s + l.amount, 0));
  billData.grandTotal = billData.amount;
  billData.balanceAmount = Math.max(billData.amount - (Number(billData.lastMonthAmount) || 0), 0);
  // Scheduled payment total — independent of bill.amount
  billData.duePaymentAmount = round2(normalized.reduce((s, l) => s + (Number(l.duePaymentAmount) || 0), 0));

  // Ensure header due date exists (required on UtilityBill)
  const hasHeaderDue = billData.dueDate && !Number.isNaN(new Date(billData.dueDate).getTime());
  if (!hasHeaderDue) {
    const lineDues = normalized
      .map((l) => (l.dueDate ? new Date(l.dueDate) : null))
      .filter((d) => d && !Number.isNaN(d.getTime()));
    if (lineDues.length) {
      billData.dueDate = new Date(Math.max(...lineDues.map((d) => d.getTime())));
    } else {
      const due = new Date();
      due.setDate(due.getDate() + 30);
      billData.dueDate = due;
    }
  }
  if (!billData.billDate || Number.isNaN(new Date(billData.billDate).getTime())) {
    billData.billDate = new Date();
  }

  const explicitProvider = String(billData.provider || '').trim();

  if (billData.payeeEmployee) {
    const Employee = require('../models/hr/Employee');
    const emp = await Employee.findById(billData.payeeEmployee)
      .select('firstName lastName employeeId')
      .lean();
    if (emp && !explicitProvider) {
      const name = [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim() || emp.employeeId || '';
      if (name) billData.provider = name;
    }
    billData.vendorId = null;
  } else if (billData.vendorId) {
    const vendor = await Supplier.findById(billData.vendorId).select('name').lean();
    if (vendor?.name && !explicitProvider) billData.provider = vendor.name;
    billData.payeeEmployee = null;
  }

  if (!billData.utilityType && normalized[0]) {
    billData.utilityType = normalized[0].utilityType;
  }

  return billData;
};

module.exports = { applyBillLinesToPayload, round2 };
