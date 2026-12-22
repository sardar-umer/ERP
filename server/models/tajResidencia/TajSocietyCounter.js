const mongoose = require('mongoose');

/** The next free number of something, e.g. voucher codes: { _id: 'voucher', value: last one given } */
module.exports = mongoose.model('TajSocietyCounter', new mongoose.Schema({ _id: String, value: { type: Number, default: 0 } }));
