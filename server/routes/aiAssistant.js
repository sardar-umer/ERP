const express = require('express');
const router = express.Router();
const {
  searchDocuments, testLlmProviders, canUseGrok, aiInfo, cleanAttachments, answerWithAttachments
} = require('../utils/aiDocumentSearch');
const { authorize } = require('../middleware/auth');

/**
 * POST /api/ai/assistant
 * Body: { query: string, limit?: number }
 * Permission-aware document finder. Never runs free-form Mongo from the LLM.
 * Auth applied at app.use('/api/ai', authMiddleware, ...).
 */
router.post('/assistant', async (req, res) => {
  try {
    const query = String(req.body?.query || req.body?.message || '').trim();

    // Attached images / files: Grok reads them with the question (Grok users only)
    if (Array.isArray(req.body?.attachments) && req.body.attachments.length) {
      if (!aiInfo(req.user).attachments) {
        return res.status(403).json({ success: false, message: 'Attachments are read by Grok, which is not available for your account.' });
      }
      const { files, error } = cleanAttachments(req.body.attachments);
      if (error) return res.status(400).json({ success: false, message: error });
      if (query.length > 2000) return res.status(400).json({ success: false, message: 'Question is too long (max 2000 characters)' });
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
      console.log('[aiAssistant] attachments', { userId: String(req.user?._id || ''), files: files.length, q: query.slice(0, 120) });
      const answer = await answerWithAttachments(req, query, history, files);
      return res.json({
        success: true,
        message: answer.message,
        data: {
          intent: { types: [], source: 'attachments', provider: answer.provider },
          results: [],
          llmUsed: Boolean(answer.provider),
          engine: answer.provider ? `${answer.provider} (read your attachments)` : null,
          general: true,
          grokAllowed: true
        }
      });
    }

    if (!query) {
      return res.status(400).json({
        success: false,
        message: 'Query is required'
      });
    }
    if (query.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Query is too long (max 500 characters)'
      });
    }

    const limit = req.body?.limit;
    const userId = req.user?._id || req.user?.id;
    console.log('[aiAssistant] query', {
      userId: userId ? String(userId) : null,
      role: req.user?.role,
      q: query.slice(0, 120)
    });

    // Last few chat lines, so Grok can follow up on a general question
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
    const { intent, results, message, llmUsed, general } = await searchDocuments(req, query, { limit, history });

    return res.json({
      success: true,
      message,
      data: {
        intent,
        results,
        llmUsed: Boolean(llmUsed),
        // Which engine read the question: Grok / OpenAI, or the keyword rules
        engine: general
          ? `${intent?.provider || 'AI'} (general answer, not from ERP data)`
          : llmUsed ? (intent?.provider || 'AI') : (intent?.source === 'tovus_chat' ? 'Chat reply' : 'Keyword rules'),
        general: Boolean(general),
        grokAllowed: canUseGrok(req.user)
      }
    });
  } catch (error) {
    console.error('[aiAssistant] error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Assistant search failed'
    });
  }
});

/** GET /api/ai/info — which Grok answers (for the chat header) and whether this user can attach files */
router.get('/info', (req, res) => res.json({ success: true, data: aiInfo(req.user) }));

/**
 * GET /api/ai/status — Super Admin / Developer: is Grok (or OpenAI) set up and answering?
 * Sends one sample question to each configured provider. Keys are never returned.
 */
router.get('/status', authorize('super_admin', 'developer'), async (req, res) => {
  try {
    const result = await testLlmProviders(String(req.query.q || '').trim().slice(0, 200) || undefined);
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('[aiAssistant] status error:', error);
    return res.status(500).json({ success: false, message: error.message || 'AI status check failed' });
  }
});

module.exports = router;
