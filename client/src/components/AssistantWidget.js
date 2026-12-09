import React, { useState, useRef, useEffect } from 'react';
import {
  Box,
  Fab,
  Paper,
  Typography,
  TextField,
  IconButton,
  Chip,
  CircularProgress,
  Divider,
  Zoom,
  Collapse,
  Stack
} from '@mui/material';
import {
  SmartToy as AssistantIcon,
  Close as CloseIcon,
  Send as SendIcon,
  OpenInNew as OpenIcon
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import aiAssistantService from '../services/aiAssistantService';

const TYPE_LABELS = {
  indent: 'Indent',
  purchase_order: 'PO',
  cash_approval: 'Cash Approval',
  bill: 'Bill / AP',
  voucher: 'Voucher',
  grn: 'GRN',
  utility_bill: 'Utility Bill'
};

const TYPE_COLORS = {
  indent: 'info',
  purchase_order: 'primary',
  cash_approval: 'secondary',
  bill: 'warning',
  voucher: 'success',
  grn: 'default',
  utility_bill: 'info'
};

const formatAmount = (amount) => {
  if (amount == null) return null;
  try {
    return new Intl.NumberFormat('en-PK', {
      style: 'currency',
      currency: 'PKR',
      maximumFractionDigits: 0
    }).format(amount);
  } catch {
    return String(amount);
  }
};

const formatDate = (iso) => {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch {
    return null;
  }
};

const ResultCard = ({ item, onOpen }) => (
  <Paper
    variant="outlined"
    sx={{
      p: 1.25,
      mb: 1,
      cursor: 'pointer',
      '&:hover': { bgcolor: 'action.hover' }
    }}
    onClick={() => onOpen(item)}
  >
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
      <Chip
        size="small"
        label={TYPE_LABELS[item.type] || item.type}
        color={TYPE_COLORS[item.type] || 'default'}
      />
      <Typography variant="subtitle2" sx={{ fontWeight: 600, flex: 1 }} noWrap>
        {item.number}
      </Typography>
      <IconButton size="small" aria-label="open document">
        <OpenIcon fontSize="small" />
      </IconButton>
    </Stack>
    {item.location ? (
      <Typography
        variant="caption"
        sx={{
          display: 'block',
          fontWeight: 700,
          color: 'primary.main',
          mb: 0.25,
          whiteSpace: 'normal',
          lineHeight: 1.35
        }}
      >
        Now with: {item.location}
      </Typography>
    ) : null}
    <Typography variant="caption" color="text.secondary" display="block">
      {[item.status, item.company, formatAmount(item.amount), formatDate(item.date)]
        .filter(Boolean)
        .join(' · ')}
    </Typography>
    {item.subtitle ? (
      <Typography variant="caption" color="text.secondary" noWrap display="block">
        {item.subtitle}
      </Typography>
    ) : null}
  </Paper>
);

const getTovusWelcome = (user) => {
  const name =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
    user?.name ||
    user?.fullName ||
    'there';
  return `Hi ${name} — I’m Tovus AI. How can I help you?`;
};

const AssistantWidget = () => {
  const { isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState([]);
  const listRef = useRef(null);
  const welcomedUserIdRef = useRef(null);

  useEffect(() => {
    if (!isAuthenticated || !user) return;
    const userId = String(user._id || user.id || '');
    if (welcomedUserIdRef.current === userId) return;
    welcomedUserIdRef.current = userId;
    setMessages([{ role: 'assistant', text: getTovusWelcome(user), isWelcome: true }]);
  }, [isAuthenticated, user]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open]);

  if (!isAuthenticated) return null;

  const handleOpen = (item) => {
    if (item?.path) {
      setOpen(false);
      navigate(item.path);
    }
  };

  const handleSend = async () => {
    const query = input.trim();
    if (!query || loading) return;

    setInput('');
    const history = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-6)
      .map((m) => ({ role: m.role, text: String(m.text || '').slice(0, 1500) }));
    setMessages((prev) => [...prev, { role: 'user', text: query }]);
    setLoading(true);

    try {
      const res = await aiAssistantService.ask(query, { history });
      const results = res?.data?.results || [];
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res?.message || 'Here are the results.',
          results,
          engine: res?.data?.engine || null
        }
      ]);
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Search failed. Please try again.';
      setMessages((prev) => [...prev, { role: 'assistant', text: msg, results: [] }]);
    } finally {
      setLoading(false);
    }
  };

  const canTestAi = ['super_admin', 'developer'].includes(user?.role);
  // Same rule as the server (canUseGrok): Developer, Super Admin (CEO) or the "director" role
  const canUseGrok = canTestAi || [user?.roleRef, ...(Array.isArray(user?.roles) ? user.roles : [])]
    .some((r) => r && typeof r === 'object' && r.isActive !== false
      && String(r.name || '').trim().toLowerCase() === 'director');

  // Super Admin / Developer: ask the server to try Grok (and OpenAI) with a sample question
  const handleTestAi = async () => {
    if (loading) return;
    setMessages((prev) => [...prev, { role: 'user', text: 'Test AI connection' }]);
    setLoading(true);
    try {
      const res = await aiAssistantService.status();
      const data = res?.data || {};
      let text;
      if (!data.configured?.length) {
        text = 'No AI key is set on the server (XAI_API_KEY / OPENAI_API_KEY), so search uses the keyword rules only.';
      } else {
        text = [`Sample question: "${data.sampleQuery}"`, ''].concat(
          (data.checks || []).map((c) => (c.ok
            ? `✅ ${c.provider} (${c.model}) answered in ${(c.ms / 1000).toFixed(1)}s\nRead as: ${JSON.stringify(c.filters)}`
            : `❌ ${c.provider} (${c.model}) failed after ${(c.ms / 1000).toFixed(1)}s: ${c.error}${c.reply ? `\nReply: ${c.reply}` : ''}`))
        ).join('\n');
      }
      setMessages((prev) => [...prev, { role: 'assistant', text, results: [] }]);
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'AI test failed.';
      setMessages((prev) => [...prev, { role: 'assistant', text: msg, results: [] }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Zoom in className="app-print-hide">
        <Fab
          className="app-print-hide"
          color="secondary"
          aria-label="Tovus AI"
          onClick={() => setOpen((v) => !v)}
          sx={{
            position: 'fixed',
            right: 24,
            // Stack above Chat FAB; leave room for page pagination
            bottom: { xs: 168, sm: 180 },
            zIndex: (theme) => theme.zIndex.drawer + 2,
            '@media print': { display: 'none !important' }
          }}
        >
          {open ? <CloseIcon /> : <AssistantIcon />}
        </Fab>
      </Zoom>

      <Collapse in={open} className="app-print-hide">
        <Paper
          elevation={8}
          className="app-print-hide"
          sx={{
            position: 'fixed',
            right: 24,
            bottom: { xs: 240, sm: 252 },
            width: { xs: 'calc(100vw - 32px)', sm: 380 },
            maxWidth: 420,
            height: 480,
            maxHeight: '70vh',
            zIndex: (theme) => theme.zIndex.drawer + 3,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            '@media print': { display: 'none !important' }
          }}
        >
          <Box
            sx={{
              px: 2,
              py: 1.25,
              // Dark mode: deeper shade with white text (the bright dark-mode shade is too loud as a header)
              bgcolor: (t) => (t.palette.mode === 'dark' ? t.palette.secondary.dark : t.palette.secondary.main),
              color: (t) => (t.palette.mode === 'dark' ? '#fff' : t.palette.secondary.contrastText),
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                Tovus AI
              </Typography>
              <Typography variant="caption" sx={{ opacity: 0.9, display: 'block' }}>
                SGC ERP document assistant
              </Typography>
            </Box>
            {canTestAi ? (
              <Chip
                label="Test AI"
                size="small"
                onClick={handleTestAi}
                disabled={loading}
                sx={{ ml: 'auto', mr: 1, bgcolor: 'rgba(255,255,255,0.2)', color: 'inherit', cursor: 'pointer' }}
              />
            ) : null}
            <IconButton
              size="small"
              onClick={() => setOpen(false)}
              sx={{ color: 'inherit' }}
              aria-label="close assistant"
            >
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>

          <Box
            ref={listRef}
            sx={{ flex: 1, overflowY: 'auto', px: 1.5, py: 1.5, bgcolor: 'background.default' }}
          >
            {messages.map((m, idx) => (
              <Box
                key={idx}
                sx={{
                  mb: 1.5,
                  display: 'flex',
                  justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start'
                }}
              >
                <Box
                  sx={{
                    maxWidth: '92%',
                    px: 1.5,
                    py: 1,
                    borderRadius: 2,
                    bgcolor: m.role === 'user' ? 'primary.main' : 'background.paper',
                    color: m.role === 'user' ? 'primary.contrastText' : 'text.primary',
                    boxShadow: 1
                  }}
                >
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                    {m.text}
                  </Typography>
                  {m.results?.length > 0 ? (
                    <Box sx={{ mt: 1 }}>
                      <Divider sx={{ mb: 1 }} />
                      {m.results.map((item) => (
                        <ResultCard key={`${item.type}-${item.id}`} item={item} onOpen={handleOpen} />
                      ))}
                    </Box>
                  ) : null}
                  {m.role === 'assistant' && m.engine ? (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, fontStyle: 'italic' }}>
                      Understood by: {m.engine}
                    </Typography>
                  ) : null}
                </Box>
              </Box>
            ))}
            {loading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 1 }}>
                <CircularProgress size={22} />
              </Box>
            ) : null}
          </Box>

          <Box sx={{ p: 1.25, borderTop: 1, borderColor: 'divider', display: 'flex', gap: 1 }}>
            <TextField
              size="small"
              fullWidth
              placeholder={canUseGrok ? 'Ask about documents or anything else…' : 'where are my bills?'}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              disabled={loading}
            />
            <IconButton
              color="secondary"
              onClick={handleSend}
              disabled={loading || !input.trim()}
              aria-label="send"
            >
              <SendIcon />
            </IconButton>
          </Box>
        </Paper>
      </Collapse>
    </>
  );
};

export default AssistantWidget;
