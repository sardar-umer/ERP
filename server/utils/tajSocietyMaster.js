/**
 * Who keeps the society's sales orders and payments?
 * Off (default): the Taj ERP does. Its orders and installments are copied here again and again, so nothing may be
 * received in Tovus: the next copy would wipe it out.
 * SOCIETY_PAYMENTS_IN_TOVUS=true (.env.local): Tovus does. Payments are received here and the Taj ERP's orders and
 * installments are no longer read. Turned on for good on the day of the switch-over, after the last import.
 */
const paymentsInTovus = () => String(process.env.SOCIETY_PAYMENTS_IN_TOVUS || '').trim().toLowerCase() === 'true';

const refuseTajCopy = () => {
  if (paymentsInTovus()) throw Object.assign(new Error('Society Management is kept in Tovus now: nothing is read from the Taj ERP any more.'), { statusCode: 409 });
};

module.exports = { paymentsInTovus, refuseTajCopy };
