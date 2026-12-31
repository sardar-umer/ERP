/** Statement of Dues & Taxes Payable – Plot Transfer: starting values and all its sums (used by the page and the print) */

import { pakistanDay } from '../../../utils/dateUtils';

export const COPIES = ['Office Copy', 'Seller Copy', 'Purchaser Copy'];
export const BASES = ['DC Rate', 'FBR Value', 'Agreed Price', 'Highest of these'];
export const TAX_STATUSES = [
  { value: 'nonFiler', label: 'Non-Filer' },
  { value: 'filer', label: 'Filer' },
  { value: 'exempt', label: 'Exempt' }
];
export const NORMAL = 'Normal Transfer';
export const SLAB_LIMITS = [50000000, 100000000]; // the rate changes above each of these values

export const todayText = () => pakistanDay();

/** "Normal Transfer" → "Normal", as the Taj ERP writes it */
export const typeLabel = (name) => name.replace(/\s*transfer\s*/i, ' ').replace(/\s*-\s*/g, ' - ').trim() || name;

const MANUAL = [
  'otherCharges', 'sellerProvincial', 'maintenance', 'urgentFee', 'renewalFee',
  'commercialFee', 'mergerPayment', 'mergerProperty', 'cvt', 'stampDuty', 'other1', 'other2'
];

export const emptySheet = (settings) => ({
  copy: COPIES[0],
  transferNo: '',
  issueDate: todayText(),
  area: 0,
  transferType: NORMAL,
  family: false,
  agreed: 0,
  basis: BASES[0],
  fbr: 0,
  ownershipDate: '',
  dcName: '',
  dcRate: settings?.defaultDcRate || 0,
  seller: { name: '', cnic: '', status: 'nonFiler' },
  purchaser: { name: '', cnic: '', status: 'nonFiler' },
  dueInstallments: 0,
  transferFee: 0,
  other1Label: '',
  other2Label: '',
  ...Object.fromEntries(MANUAL.map((k) => [k, 0]))
});

const isFamily = (type) => /^family/i.test(type);
const owes = (t) => Math.max(0, t.fee - t.feeDiscount - t.feePaid);

/** Fee of a transfer type: what the open transfer still owes when it is that type, else the fee list */
export const feeOf = (type, erp) => {
  if (erp?.transfer?.typeName === type) return owes(erp.transfer);
  return erp?.fees?.find((f) => f.typeName === type)?.fee || 0;
};

export const typesOf = (erp) => [...new Set([NORMAL, erp?.transfer?.typeName, ...(erp?.fees || []).map((f) => f.typeName)].filter(Boolean))];

/** The sheet filled in from the order and its open transfer */
export const sheetOf = (erp, settings) => {
  const { order, detail, transfer } = erp;
  const type = transfer?.typeName || NORMAL;
  return {
    ...emptySheet(settings),
    transferNo: transfer ? String(transfer.tajId) : '',
    area: erp.area || 0,
    transferType: type,
    family: isFamily(type) || /family/i.test(transfer?.taxNote || ''),
    seller: { name: transfer?.seller?.name || order.customerName, cnic: transfer?.seller?.cnic || order.cnic, status: 'nonFiler' },
    purchaser: { name: transfer?.purchaser?.name || '', cnic: transfer?.purchaser?.cnic || '', status: 'nonFiler' },
    dueInstallments: detail ? Math.round(detail.payableNow ?? detail.dues.payable) : 0,
    transferFee: feeOf(type, erp)
  };
};

export const withType = (sheet, type, erp) => ({ ...sheet, transferType: type, transferFee: feeOf(type, erp), family: isFamily(type) });

const sumOf = (sheet, keys) => keys.reduce((s, k) => s + (Number(sheet[k]) || 0), 0);

export const calculate = (sheet, erp, settings) => {
  const detail = erp?.detail;
  const dcValue = Math.round(sheet.area * sheet.dcRate);
  const taxValue = {
    'DC Rate': dcValue, 'FBR Value': sheet.fbr, 'Agreed Price': sheet.agreed, 'Highest of these': Math.max(dcValue, sheet.fbr, sheet.agreed)
  }[sheet.basis] || 0;
  const slab = SLAB_LIMITS.filter((limit) => taxValue > limit).length;

  const tax = (party) => {
    const { status } = sheet[party];
    const exempt = sheet.family || status === 'exempt';
    const rate = exempt ? 0 : settings?.rates?.[party]?.[status]?.[slab] || 0;
    const base = exempt ? 0 : taxValue;
    return { exempt, rate, base, amount: Math.round((base * rate) / 100) };
  };
  const seller = tax('seller');
  const purchaser = tax('purchaser');
  let remark = 'No exemption applied.';
  if (sheet.family) remark = 'Family transfer: taxes u/s 236C and 236K not applied.';
  else if (seller.exempt && purchaser.exempt) remark = 'Seller and purchaser exempt: taxes u/s 236C and 236K not applied.';
  else if (seller.exempt) remark = 'Seller exempt: tax u/s 236C not applied.';
  else if (purchaser.exempt) remark = 'Purchaser exempt: tax u/s 236K not applied.';

  const expiry = new Date(`${sheet.issueDate}T00:00:00Z`);
  const validDate = !Number.isNaN(expiry.getTime());
  if (validDate) expiry.setUTCDate(expiry.getUTCDate() + (settings?.validDays ?? 15));

  const due = detail ? Math.round(detail.payableNow ?? detail.dues.payable) : 0;
  const notDue = detail ? detail.dues.notDue : 0;
  return {
    expiryDate: validDate ? expiry.toISOString() : null,
    dcValue,
    taxValue,
    seller,
    purchaser,
    remark,
    erp: {
      invoice: detail?.listPrice || 0,
      discount: detail?.discount || 0,
      salePrice: detail?.salePrice || 0,
      surcharge: detail?.dues.surcharge || 0,
      due,
      received: detail?.totals.received || 0,
      balance: due + notDue
    },
    notDue,
    sellerTotal: seller.amount + sumOf(sheet, ['dueInstallments', 'otherCharges', 'sellerProvincial', 'maintenance', 'urgentFee', 'renewalFee']),
    purchaserTotal: purchaser.amount + sumOf(sheet, ['transferFee', 'commercialFee', 'mergerPayment', 'mergerProperty', 'cvt', 'stampDuty', 'other1', 'other2'])
  };
};

/**
 * Sections B and C line by line: [account head, its lines]. A line has a `key` (typed amount) or a `value` (worked out).
 */
export const liabilityRows = (sheet, sums) => ({
  seller: [
    ['PLOT / HOUSE', [{ label: 'Due Installments to date', key: 'dueInstallments', fromErp: true }]],
    ['OTHER CHARGES', [{ label: 'Other Charges', key: 'otherCharges' }]],
    ['TAXES', [{ label: 'U/S 236-C (from Section A)', value: sums.seller.amount }, { label: 'ICT / Provincial taxes (seller)', key: 'sellerProvincial' }]],
    ['SERVICE CHARGES', [{ label: 'Maintenance Charges', key: 'maintenance' }]],
    ['OTHERS', [{ label: 'Urgent Fee', key: 'urgentFee' }, { label: 'Renewal Fee', key: 'renewalFee' }]]
  ],
  purchaser: [
    ['TRANSFER FEE', [{ label: `Transfer Fee – ${typeLabel(sheet.transferType)}`, key: 'transferFee', fromErp: true }, { label: 'Commercial Fee (Units)', key: 'commercialFee' }]],
    ['MERGER FEE', [{ label: 'Payment', key: 'mergerPayment' }, { label: 'Property', key: 'mergerProperty' }]],
    ['TAXES', [{ label: 'U/S 236-K (from Section A)', value: sums.purchaser.amount }]],
    ['ICT / PROVINCIAL', [{ label: 'CVT', key: 'cvt' }, { label: 'Stamp Duty', key: 'stampDuty' }]],
    ['OTHERS', [{ label: '1)', key: 'other1', labelKey: 'other1Label' }, { label: '2)', key: 'other2', labelKey: 'other2Label' }]]
  ]
});

export const ERP_SUMMARY = [
  ['Invoice Amount', 'invoice'], ['Discount', 'discount'], ['Sale Price', 'salePrice'], ['Surcharge', 'surcharge'],
  ['Due Amount', 'due'], ['Received Amount', 'received'], ['Balance', 'balance']
];

export const NOTES = [
  'This statement is valid until the Expiry Date shown above. Dues and taxes are recalculated on reissue.',
  'Taxes are calculated on the Tax Status declared and the Construction / Consideration Value, at rates in force on the Issue Date.',
  'Taxes u/s 236C / 236K are collected as advance income tax; ICT / Provincial charges are payable as notified by the authority.',
  'Where payments are made in installments, taxes apply accordingly on each installment.'
];
export const SIGNERS = ['Finance Officer', 'A.M Finance', 'Tax Consultant', 'Auditor'];
