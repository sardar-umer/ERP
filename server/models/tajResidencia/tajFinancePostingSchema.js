const mongoose = require('mongoose');

/**
 * How a Taj money record is booked in Taj Residencia's books (Dec 2026).
 *   posted   — journalEntry holds it
 *   pending  — waiting for Finance (bank not mapped yet); retried by "Post pending" on the Banks screen
 *   failed   — posting raised an error (reason); retried by "Post pending"
 *   skipped  — bank is "Not booked" in Finance, or nothing to book
 *   reversed — booked, then undone (reversalEntry)
 * Records from before Dec 2026 have no financePosting: Phase 3 back-posts them.
 */
const tajFinancePostingSchema = new mongoose.Schema({
  status: { type: String, enum: ['posted', 'pending', 'failed', 'skipped', 'reversed'] },
  journalEntry: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  reversalEntry: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  amount: { type: Number, default: 0 },
  account: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
  reason: { type: String, default: '' },
  // Receivable records this money was applied to (payments / receipts), so a reversal can take it back
  applied: [{
    receivable: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountsReceivable' },
    amount: Number
  }],
  postedAt: { type: Date, default: null },
  attempts: { type: Number, default: 0 }
}, { _id: false });

module.exports = tajFinancePostingSchema;
