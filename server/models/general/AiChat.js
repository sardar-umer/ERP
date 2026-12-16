const mongoose = require('mongoose');

/**
 * One saved Tovus AI chat. Private to its owner: every read/write must filter by `user`.
 * Attached files are not kept, only their names.
 */
const attachmentSchema = new mongoose.Schema({ name: String }, { _id: false });

const messageSchema = new mongoose.Schema({
  role: { type: String, enum: ['user', 'assistant'], required: true },
  text: { type: String, default: '' },
  attachments: { type: [attachmentSchema], default: undefined },
  // ERP document cards as they were when the question was asked
  results: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  sources: { type: [String], default: undefined },
  markdown: { type: Boolean, default: undefined },
  engine: { type: String, default: undefined },
  at: { type: Date, default: Date.now }
}, { _id: false });

const aiChatSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, trim: true, maxlength: 100, required: true },
  messages: { type: [messageSchema], default: [] },
  lastMessageAt: { type: Date, default: Date.now }
}, { timestamps: true });

aiChatSchema.index({ user: 1, lastMessageAt: -1 });

module.exports = mongoose.models.AiChat || mongoose.model('AiChat', aiChatSchema);
