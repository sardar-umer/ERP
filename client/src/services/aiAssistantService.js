import api from './api';

const aiAssistantService = {
  /**
   * Natural-language document search.
   * @param {string} query
   * @param {{ limit?: number }} [options]
   */
  ask: async (query, options = {}) => {
    const response = await api.post('/ai/assistant', {
      query,
      limit: options.limit,
      // Last few chat lines (text only) so a general follow-up question makes sense
      history: options.history
    });
    return response.data;
  },

  /** Super Admin / Developer: live check that Grok (or OpenAI) is set up and answering. */
  status: async () => {
    const response = await api.get('/ai/status', { timeout: 30000 });
    return response.data;
  }
};

export default aiAssistantService;
