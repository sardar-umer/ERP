/** Upgrade or downgrade of a sales order: another plot (sector, size or number) at another price. */
const { getOrderDetail } = require('./tajSocietyOrderDetail');

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const CLOSED = /^(merg|cancel|buyback|not transferable|under restriction|payments transfered)/i;

/**
 * Charged beside the plot's price. (Checked on 20 Dec 2026: without these the installments add up to the sale price on
 * 37 of the 44 orders whose price was read.)
 */
const BESIDE_PRICE = /fee|charges|tax|refund|additional land|feature/i;
const paidForPlot = (installments) => money(installments.filter((i) => !BESIDE_PRICE.test(i.type || '')).reduce((s, i) => s + (i.paid || 0), 0));

const word = (v, label, required = true) => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (required && !t) throw refuse(400, `Enter the ${label}`);
  if (t.length > 100) throw refuse(400, `The ${label} can have up to 100 characters`);
  return t;
};
const amount = (v, label) => {
  const t = String(v ?? '').trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) throw refuse(400, `Enter the ${label} as an amount`);
  return money(t);
};

/** Checks what was typed and works out the money from the order as the Taj ERP has it now */
const changeOf = async (body, order) => {
  if (!['upgrade', 'downgrade'].includes(body?.direction)) throw refuse(400, 'Choose upgrade or downgrade');
  if (CLOSED.test(order.status)) throw refuse(409, `Order ${order.orderCode} is "${order.status}", so its plot cannot be changed`);
  const to = {
    sector: word(body.sector, 'new sector'), size: word(body.size, 'new plot size'), plotNumber: word(body.plotNumber, 'new plot number', false), price: amount(body.price, 'new price')
  };
  if (!to.price) throw refuse(400, 'Enter the new price');
  const charges = amount(body.charges || 0, 'charges');
  const same = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();
  if (same(to.sector, order.block) && same(to.size, order.plotSize) && (!to.plotNumber || same(to.plotNumber, order.plotNumber))) {
    throw refuse(400, 'The new plot is the same as the one the customer has');
  }

  const failed = (why) => refuse(502, `The price and payments of order ${order.orderCode} could not be read from the Taj ERP, so nothing was saved. Try again. ${why}`);
  let read;
  try {
    read = await getOrderDetail(order.orderNumber);
  } catch (err) {
    throw failed(err.message);
  }
  if (read.stale) throw failed('It is not answering now.');
  const price = read.detail.salePrice || read.detail.listPrice;
  if (!price) throw refuse(409, `The Taj ERP has no price for order ${order.orderCode}`);
  const paid = paidForPlot(read.detail.installments);
  const difference = money(to.price - price);
  if (body.direction === 'upgrade' ? difference < 0 : difference > 0) {
    throw refuse(400, `The new price is ${difference > 0 ? 'higher' : 'lower'} than the present one, so this is ${difference > 0 ? 'an upgrade' : 'a downgrade'}`);
  }
  return {
    direction: body.direction,
    from: { sector: order.block, size: order.plotSize, plotNumber: order.plotNumber, price },
    to,
    charges,
    paid,
    difference,
    balance: money(to.price + charges - paid)
  };
};

module.exports = { changeOf, paidForPlot };
