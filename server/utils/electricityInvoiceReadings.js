const Electricity = require('../models/tajResidencia/Electricity');
const PropertyInvoice = require('../models/tajResidencia/PropertyInvoice');

const hasValue = (v) => v !== undefined && v !== null && v !== '';

const toUnits = (v) => (hasValue(v) && Number.isFinite(Number(v)) ? Number(v) : null);

/**
 * Meter no. and units of an electricity invoice, in the same order as the printed bill:
 * the reading saved on the invoice first, then its linked electricity bill.
 * Units are null (not 0) when no reading was saved anywhere.
 */
const resolveElectricityReading = (calculationData, bill) => ({
  meterNo: String(calculationData?.meterNo || bill?.meterNo || ''),
  unitsConsumed: toUnits(calculationData?.unitsConsumed) ?? toUnits(bill?.unitsConsumed)
});

/**
 * Adds meterNo and unitsConsumed to the electricity invoices of a lean list (other invoices are left as they are).
 */
const attachElectricityReadings = async (invoices = []) => {
  const ids = invoices.filter((inv) => (inv.chargeTypes || []).includes('ELECTRICITY')).map((inv) => inv._id);
  if (ids.length === 0) return invoices;

  const sources = await PropertyInvoice.find({ _id: { $in: ids } })
    .select('electricityBill calculationData.meterNo calculationData.unitsConsumed')
    .lean();
  const bills = await Electricity.find({ _id: { $in: sources.map((s) => s.electricityBill).filter(Boolean) } })
    .select('meterNo unitsConsumed')
    .lean();
  const billById = new Map(bills.map((b) => [String(b._id), b]));
  const readingById = new Map(sources.map((s) => [
    String(s._id),
    resolveElectricityReading(s.calculationData, billById.get(String(s.electricityBill)))
  ]));

  return invoices.map((inv) => {
    const reading = readingById.get(String(inv._id));
    return reading ? { ...inv, ...reading } : inv;
  });
};

module.exports = { attachElectricityReadings, resolveElectricityReading };
