/** Is something running for an order that must end before the order itself is changed? */
const Transfer = require('../models/tajResidencia/TajSocietyTransfer');
const Request = require('../models/tajResidencia/TajSocietyOrderRequest');
const Merger = require('../models/tajResidencia/TajSocietyMerger');
const { refuse } = require('./tajSocietyCommon');

const busyWith = async (orderNumber) => {
  const [transfer, request, merger] = await Promise.all([
    Transfer.findOne({ orderNumber, removedFromTajAt: null }).select('tajId').lean(),
    Request.findOne({ orderNumber, state: 'in_progress' }).select('kind').lean(),
    Merger.findOne({ 'orders.orderNumber': orderNumber, state: 'pending' }).select('requestNumber').lean()
  ]);
  if (transfer) return `Transfer ${transfer.tajId} of order ${orderNumber} is in progress`;
  if (request) return `A ${request.kind} request of order ${orderNumber} is in progress`;
  if (merger) return `Order ${orderNumber} is in merger request TM-${merger.requestNumber}`;
  return '';
};
const refuseBusy = async (orderNumber) => {
  const why = await busyWith(orderNumber);
  if (why) throw refuse(409, `${why}. Finish or withdraw it first.`);
};

module.exports = { busyWith, refuseBusy };
