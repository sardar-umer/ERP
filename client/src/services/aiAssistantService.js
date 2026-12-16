import api from './api';

const aiAssistantService = {
  /**
   * Natural-language document search.
   * @param {string} query
   * @param {{ limit?: number }} [options]
   */
  ask: async (query, options = {}) => {
    const hasFiles = Array.isArray(options.attachments) && options.attachments.length > 0;
    const response = await api.post('/ai/assistant', {
      query,
      limit: options.limit,
      // Last few chat lines (text only) so a general follow-up question makes sense
      history: options.history,
      // general answers come back as markdown with a separate source list
      format: 'markdown',
      // saved chat to add this question to (Grok users); empty starts a new one
      chatId: options.chatId || undefined,
      // images / file text read in the browser (Grok users)
      ...(hasFiles ? { attachments: options.attachments } : {})
    }, hasFiles ? { timeout: 120000 } : undefined);
    return response.data;
  },

  /** Which Grok answers (label like "Grok 4.20") and whether this user can attach files */
  info: async () => {
    const response = await api.get('/ai/info');
    return response.data;
  },

  /** Saved chats (own chats only) */
  listChats: async () => (await api.get('/ai/chats')).data?.data || [],
  getChat: async (id) => (await api.get(`/ai/chats/${id}`)).data?.data,
  renameChat: async (id, title) => (await api.put(`/ai/chats/${id}`, { title })).data?.data,
  deleteChat: async (id) => { await api.delete(`/ai/chats/${id}`); },

  /** Super Admin / Developer: live check that Grok (or OpenAI) is set up and answering. */
  status: async () => {
    const response = await api.get('/ai/status', { timeout: 30000 });
    return response.data;
  }
};

export default aiAssistantService;
