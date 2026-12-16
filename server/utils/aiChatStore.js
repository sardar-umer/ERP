const mongoose = require('mongoose');
const AiChat = require('../models/general/AiChat');

const MAX_MESSAGES = 200; // a longer chat keeps its newest messages
const MAX_CHATS_LISTED = 200;
const TITLE_LENGTH = 60;

const ownerId = (req) => req.user?._id || req.user?.id;
/** Only the owner's chat can ever match */
const ownChat = (req, id) => (mongoose.isValidObjectId(id) ? { _id: String(id), user: ownerId(req) } : null);

const makeTitle = (text) => {
  const line = String(text || '').replace(/\s+/g, ' ').trim();
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1).trim()}…` : line;
};

/**
 * Add a question and its answer to the user's chat (a new chat when chatId is missing or was deleted).
 * Never throws: the user still gets the answer if saving fails.
 * @returns {Promise<{ id: string, title: string } | null>}
 */
async function saveTurn(req, { chatId, query, attachments = [], answer }) {
  try {
    const now = new Date();
    const names = attachments.map((a) => ({ name: String(a?.name || 'file').slice(0, 120) }));
    const turn = [
      { role: 'user', text: query, ...(names.length ? { attachments: names } : {}), at: now },
      {
        role: 'assistant',
        text: answer.message || '',
        ...(answer.results?.length ? { results: answer.results } : {}),
        ...(answer.sources?.length ? { sources: answer.sources } : {}),
        ...(answer.format === 'markdown' ? { markdown: true } : {}),
        ...(answer.engine ? { engine: answer.engine } : {}),
        at: now
      }
    ];
    const filter = chatId ? ownChat(req, chatId) : null;
    let chat = filter && await AiChat.findOneAndUpdate(
      filter,
      { $push: { messages: { $each: turn, $slice: -MAX_MESSAGES } }, $set: { lastMessageAt: now } },
      { new: true, projection: { title: 1 } }
    );
    if (!chat) {
      chat = await AiChat.create({
        user: ownerId(req),
        title: makeTitle(query) || makeTitle(names.map((n) => n.name).join(', ')) || 'New chat',
        messages: turn,
        lastMessageAt: now
      });
    }
    return { id: String(chat._id), title: chat.title };
  } catch (error) {
    console.error('[aiAssistant] chat not saved:', error.message);
    return null;
  }
}

const listChats = (req) => AiChat.find({ user: ownerId(req) })
  .select('title lastMessageAt').sort({ lastMessageAt: -1 }).limit(MAX_CHATS_LISTED).lean();

const getChat = async (req, id) => {
  const filter = ownChat(req, id);
  return filter ? AiChat.findOne(filter).select('title messages lastMessageAt').lean() : null;
};

const renameChat = async (req, id, title) => {
  const filter = ownChat(req, id);
  return filter
    ? AiChat.findOneAndUpdate(filter, { $set: { title } }, { new: true }).select('title lastMessageAt').lean()
    : null;
};

const deleteChat = async (req, id) => {
  const filter = ownChat(req, id);
  return filter ? (await AiChat.deleteOne(filter)).deletedCount > 0 : false;
};

module.exports = { saveTurn, listChats, getChat, renameChat, deleteChat };
