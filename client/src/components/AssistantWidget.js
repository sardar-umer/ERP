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
  Stack,
  Tooltip
} from '@mui/material';
import {
  SmartToy as AssistantIcon,
  Close as CloseIcon,
  Send as SendIcon,
  OpenInNew as OpenIcon,
  AttachFile as AttachIcon,
  InsertDriveFileOutlined as FileIcon,
  CloudUploadOutlined as DropIcon
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import aiAssistantService from '../services/aiAssistantService';
import { readAiAttachment, toAiPayload, AI_ACCEPT, AI_MAX_FILES } from '../utils/aiAttachments';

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
  // Attachments (Grok reads them): files picked, dropped or pasted, read in the browser
  const [attachments, setAttachments] = useState([]);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef(null);
  // Which Grok answers ("Grok 4.20") and whether this user may attach files
  const [aiInfo, setAiInfo] = useState(null);

  useEffect(() => {
    if (!isAuthenticated || !open || aiInfo) return;
    aiAssistantService.info().then((r) => setAiInfo(r?.data || {})).catch(() => setAiInfo({}));
  }, [isAuthenticated, open, aiInfo]);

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

  const canAttach = Boolean(aiInfo?.attachments);

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    if (!canAttach) {
      setMessages((prev) => [...prev, {
        role: 'assistant',
        text: aiInfo === null
          ? 'One moment, still connecting to Grok. Try again in a second.'
          : 'Attachments are read by Grok, which is not available for your account.',
        results: []
      }]);
      return;
    }
    const room = AI_MAX_FILES - attachments.length;
    const errors = [];
    if (files.length > room) errors.push(`You can attach up to ${AI_MAX_FILES} files at a time.`);
    setReading(true);
    const added = [];
    for (const file of files.slice(0, Math.max(room, 0))) {
      try {
        // eslint-disable-next-line no-await-in-loop
        added.push(await readAiAttachment(file));
      } catch (err) {
        errors.push(err.message || `${file.name} could not be read.`);
      }
    }
    setReading(false);
    if (added.length) setAttachments((prev) => [...prev, ...added].slice(0, AI_MAX_FILES));
    if (errors.length) setMessages((prev) => [...prev, { role: 'assistant', text: errors.join('\n'), results: [] }]);
  };

  const removeAttachment = (id) => setAttachments((prev) => prev.filter((a) => a.id !== id));

  // drag & drop anywhere on the chat window
  const onDragEnter = (e) => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };
  const onDragOver = (e) => {
    if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = () => {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (!dragDepthRef.current) setDragOver(false);
  };
  const onDrop = (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    addFiles(e.dataTransfer.files);
  };
  // paste a screenshot / copied image straight into the box
  const onPaste = (e) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };

  const handleSend = async () => {
    const query = input.trim();
    const files = attachments;
    if ((!query && !files.length) || loading || reading) return;

    setInput('');
    setAttachments([]);
    const history = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-6)
      .map((m) => ({ role: m.role, text: String(m.text || '').slice(0, 1500) }));
    setMessages((prev) => [...prev, {
      role: 'user',
      text: query,
      attachments: files.map((a) => ({ id: a.id, name: a.name, kind: a.kind, preview: a.preview, note: a.note }))
    }]);
    setLoading(true);

    try {
      const res = await aiAssistantService.ask(query, {
        history,
        ...(files.length ? { attachments: files.map(toAiPayload) } : {})
      });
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
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          {dragOver ? (
            <Box
              sx={{
                position: 'absolute',
                inset: 8,
                zIndex: 2,
                border: '2px dashed',
                borderColor: canAttach ? 'secondary.main' : 'error.main',
                borderRadius: 2,
                bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(0,0,0,0.75)' : 'rgba(255,255,255,0.92)'),
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 1,
                pointerEvents: 'none',
                textAlign: 'center',
                px: 3
              }}
            >
              <DropIcon sx={{ fontSize: 44, color: canAttach ? 'secondary.main' : 'error.main' }} />
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                {canAttach ? 'Drop files here' : 'Attachments are not available for your account'}
              </Typography>
              {canAttach ? (
                <Typography variant="caption" color="text.secondary">
                  Images, PDF, Excel, CSV or text, up to {AI_MAX_FILES} files. {aiInfo?.label || 'Grok'} reads them.
                </Typography>
              ) : null}
            </Box>
          ) : null}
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
            {(aiInfo?.label || canTestAi) ? (
              <Tooltip title={canTestAi ? 'Test the connection to Grok' : 'Answers come from Grok'}>
                <Chip
                  label={aiInfo?.label || 'Grok'}
                  size="small"
                  onClick={canTestAi ? handleTestAi : undefined}
                  disabled={loading}
                  sx={{ ml: 'auto', mr: 1, fontWeight: 600, bgcolor: 'rgba(255,255,255,0.2)', color: 'inherit', cursor: canTestAi ? 'pointer' : 'default' }}
                />
              </Tooltip>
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
                  {m.attachments?.length ? (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: m.text ? 0.75 : 0 }}>
                      {m.attachments.map((a) => (a.kind === 'image' ? (
                        <Box
                          key={a.id}
                          component="img"
                          src={a.preview}
                          alt={a.name}
                          sx={{ maxWidth: 150, maxHeight: 120, borderRadius: 1, display: 'block', bgcolor: '#fff' }}
                        />
                      ) : (
                        <Chip
                          key={a.id}
                          icon={<FileIcon />}
                          label={a.name}
                          size="small"
                          sx={{ maxWidth: 220, bgcolor: 'rgba(255,255,255,0.2)', color: 'inherit', '& .MuiChip-icon': { color: 'inherit' } }}
                        />
                      )))}
                    </Box>
                  ) : null}
                  {m.text ? (
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                      {m.text}
                    </Typography>
                  ) : null}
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

          {(attachments.length > 0 || reading) ? (
            <Box sx={{ px: 1.25, pt: 1, borderTop: 1, borderColor: 'divider', display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
              {attachments.map((a) => (
                <Chip
                  key={a.id}
                  size="small"
                  variant="outlined"
                  icon={a.preview
                    ? <Box component="img" src={a.preview} alt="" sx={{ width: 22, height: 22, objectFit: 'cover', borderRadius: 0.5, ml: '2px !important' }} />
                    : <FileIcon />}
                  label={a.note ? `${a.name} (${a.note})` : a.name}
                  onDelete={() => removeAttachment(a.id)}
                  sx={{ maxWidth: 240 }}
                />
              ))}
              {reading ? <CircularProgress size={16} /> : null}
            </Box>
          ) : null}
          <Box sx={{ p: 1.25, borderTop: attachments.length || reading ? 0 : 1, borderColor: 'divider', display: 'flex', gap: 0.5, alignItems: 'center' }}>
            {canAttach ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={AI_ACCEPT}
                  hidden
                  onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
                />
                <Tooltip title="Attach images or files (or drag them here, or paste an image)">
                  <span>
                    <IconButton
                      size="small"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={loading || reading || attachments.length >= AI_MAX_FILES}
                      aria-label="attach files"
                    >
                      <AttachIcon />
                    </IconButton>
                  </span>
                </Tooltip>
              </>
            ) : null}
            <TextField
              size="small"
              fullWidth
              placeholder={attachments.length
                ? 'Ask about the attached files…'
                : (canUseGrok ? 'Ask about documents or anything else…' : 'where are my bills?')}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={onPaste}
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
              disabled={loading || reading || (!input.trim() && !attachments.length)}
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
