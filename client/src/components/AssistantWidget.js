import React, { useState, useRef, useEffect, useCallback } from 'react';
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
  Tooltip
} from '@mui/material';
import {
  SmartToy as AssistantIcon,
  Close as CloseIcon,
  Send as SendIcon,
  OpenInFull as ExpandIcon,
  AttachFile as AttachIcon,
  InsertDriveFileOutlined as FileIcon,
  CloudUploadOutlined as DropIcon
} from '@mui/icons-material';
import { useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import aiAssistantService from '../services/aiAssistantService';
import ResultCard from './TovusAI/ResultCard';
import AiMarkdown from './TovusAI/AiMarkdown';
import StatusNote from './TovusAI/StatusNote';
import GuideTip from './TovusAI/GuideTip';
import { CrossIcon } from './TovusAI/icons';
import { AI_FONT_SX, loadAiFont } from './TovusAI/aiFont';
import TovusAiFullPage from './TovusAI/TovusAiFullPage';
import { readAiAttachment, toAiPayload, AI_ACCEPT, AI_MAX_FILES } from '../utils/aiAttachments';

const getTovusWelcome = (user) => {
  const name =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
    user?.name ||
    user?.fullName ||
    'there';
  return `Hi ${name} — I’m Tovus AI. How can I help you?`;
};

// The first-time guide is shown once per person in each browser
const guideKey = (user) => `tovus_ai_guide_seen_${user?._id || user?.id || ''}`;
const guideSeen = (user) => {
  try { return localStorage.getItem(guideKey(user)) === '1'; } catch { return true; }
};

const AssistantWidget = () => {
  const { isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  // Full-page Tovus AI (opened from the Grok chip); same chat as the small box
  const [fullPage, setFullPage] = useState(false);
  // Goes up on "New chat", so an answer still on its way is not added to the new chat
  const chatNoRef = useRef(0);
  // Saved chats (Grok users): the list for the left panel, and which one is on screen (null = not saved yet)
  const [chats, setChats] = useState(null);
  const [chatsError, setChatsError] = useState(false);
  const [chatId, setChatId] = useState(null);

  const loadChats = useCallback(() => {
    const userId = welcomedUserIdRef.current;
    setChatsError(false);
    return aiAssistantService.listChats()
      .then((list) => { if (userId === welcomedUserIdRef.current) setChats(list); })
      .catch(() => { if (userId === welcomedUserIdRef.current) setChatsError(true); });
  }, []);

  const [showGuide, setShowGuide] = useState(false);
  const endGuide = () => {
    setShowGuide(false);
    try { localStorage.setItem(guideKey(user), '1'); } catch { /* private window: shown again next time */ }
  };

  useEffect(() => { if (open) loadAiFont(); }, [open]);

  useEffect(() => { if (fullPage) loadChats(); }, [fullPage, loadChats]);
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
    setFullPage(false);
    chatNoRef.current += 1;
    setLoading(false);
    setChatId(null);
    setChats(null);
    setShowGuide(!guideSeen(user));
  }, [isAuthenticated, user]);

  // Moving to another page (a document card, the browser's Back) closes the full page
  useEffect(() => { setFullPage(false); }, [pathname]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open, fullPage]);

  if (!isAuthenticated) return null;

  const handleOpen = (item) => {
    if (item?.path) {
      setOpen(false);
      setFullPage(false);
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

  const handleNewChat = () => {
    chatNoRef.current += 1;
    setMessages([{ role: 'assistant', text: getTovusWelcome(user), isWelcome: true }]);
    setInput('');
    setAttachments([]);
    setLoading(false);
    setChatId(null);
  };

  // Bring a saved chat back on screen
  const handleOpenChat = async (id) => {
    chatNoRef.current += 1;
    const chatNo = chatNoRef.current;
    setMessages([]);
    setChatId(id);
    setLoading(true);
    try {
      const chat = await aiAssistantService.getChat(id);
      if (chatNo !== chatNoRef.current) return;
      setMessages((chat?.messages || []).map((m) => ({
        ...m,
        // ERP cards are kept as they were that day
        savedAt: m.results?.length ? m.at : null
      })));
    } catch (err) {
      if (chatNo !== chatNoRef.current) return;
      setChatId(null);
      setMessages([{ role: 'assistant', text: err?.response?.data?.message || 'This chat could not be opened. Please try again.', results: [] }]);
      loadChats();
    } finally {
      if (chatNo === chatNoRef.current) setLoading(false);
    }
  };

  const handleRenameChat = async (id, title) => {
    setChats((prev) => prev?.map((c) => (c._id === id ? { ...c, title } : c)));
    try {
      await aiAssistantService.renameChat(id, title);
    } catch (err) {
      toast.error(err?.response?.data?.message || 'The chat could not be renamed.');
      loadChats();
    }
  };

  const handleDeleteChat = async (id) => {
    try {
      await aiAssistantService.deleteChat(id);
    } catch (err) {
      if (err?.response?.status !== 404) {
        toast.error(err?.response?.data?.message || 'The chat could not be deleted.');
        return;
      }
    }
    setChats((prev) => prev?.filter((c) => c._id !== id));
    if (id === chatId) handleNewChat();
  };

  // question: a ready question from the full page; otherwise what is typed in the box
  const handleSend = async (question) => {
    const query = (typeof question === 'string' ? question : input).trim();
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
    const chatNo = chatNoRef.current;

    try {
      const res = await aiAssistantService.ask(query, {
        history,
        chatId,
        ...(files.length ? { attachments: files.map(toAiPayload) } : {})
      });
      // the answer is saved on the server even if the user has moved to another chat
      if (res?.data?.chat) loadChats();
      if (chatNo !== chatNoRef.current) return;
      if (res?.data?.chat) setChatId(res.data.chat.id);
      const results = res?.data?.results || [];
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res?.message || 'Here are the results.',
          results,
          sources: res?.data?.sources || [],
          markdown: res?.data?.format === 'markdown',
          engine: res?.data?.engine || null
        }
      ]);
    } catch (err) {
      if (chatNo !== chatNoRef.current) return;
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Search failed. Please try again.';
      setMessages((prev) => [...prev, { role: 'assistant', text: msg, results: [] }]);
    } finally {
      if (chatNo === chatNoRef.current) setLoading(false);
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
    setMessages((prev) => [...prev, { role: 'user', text: 'Is the AI connected?' }]);
    setLoading(true);
    const chatNo = chatNoRef.current;
    try {
      const res = await aiAssistantService.status();
      if (chatNo !== chatNoRef.current) return;
      const data = res?.data || {};
      const name = aiInfo?.label || 'Grok';
      const checks = data.checks || [];
      const working = checks.find((c) => c.ok);
      let status;
      if (working) {
        status = working.provider === 'Grok'
          ? { ok: true, title: `${name} is connected`, text: 'Everything is working. Ask me anything!' }
          : { ok: true, title: `${working.provider} is connected`, text: `${name} is not answering right now, so ${working.provider} is helping instead.` };
      } else {
        // the technical reason stays in the browser console for the developer
        if (checks.length) console.warn('Tovus AI connection test:', checks.map((c) => `${c.provider}: ${c.error}`).join('; '));
        status = checks.length
          ? { ok: false, title: `${name} is not answering right now`, text: 'Please try again in a few minutes. Document search still works.' }
          : { ok: false, title: `${name} is not set up yet`, text: 'Its key is missing on the server. Document search still works.' };
      }
      setMessages((prev) => [...prev, { role: 'assistant', text: status.title, status, results: [] }]);
    } catch (err) {
      if (chatNo !== chatNoRef.current) return;
      const status = { ok: false, title: 'The connection could not be checked', text: 'Please try again in a moment.' };
      setMessages((prev) => [...prev, { role: 'assistant', text: status.title, status, results: [] }]);
    } finally {
      if (chatNo === chatNoRef.current) setLoading(false);
    }
  };

  const grokName = aiInfo?.label || 'Grok';

  return (
    <>
      {showGuide && canUseGrok && !open ? (
        <GuideTip
          arrow="right"
          title="Meet Tovus AI"
          action="Not now"
          onAction={endGuide}
          sx={{
            position: 'fixed',
            right: 96,
            bottom: { xs: 168, sm: 180 },
            width: 'min(270px, calc(100vw - 112px))',
            zIndex: (theme) => theme.zIndex.drawer + 2
          }}
        >
          Find ERP documents, ask questions or read files. Click the round button to start.
        </GuideTip>
      ) : null}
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
            width: { xs: 'calc(100vw - 32px)', sm: 420 },
            maxWidth: 440,
            height: 520,
            '& .MuiTypography-body2, & .MuiInputBase-root, & table': { fontSize: 16 },
            // Never taller than the space above its bottom edge, so the header is never cut off
            maxHeight: 'min(70vh, calc(100dvh - 268px))',
            zIndex: (theme) => theme.zIndex.drawer + 3,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            ...AI_FONT_SX,
            // Phones, and short screens (tablet/phone held sideways): fill the whole screen
            '@media (max-width: 599.95px), (max-height: 760px)': {
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              width: '100vw',
              maxWidth: 'none',
              height: '100dvh',
              maxHeight: 'none',
              borderRadius: 0,
              paddingTop: 'env(safe-area-inset-top)',
              paddingBottom: 'env(safe-area-inset-bottom)'
            },
            '@media print': { display: 'none !important' }
          }}
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          {showGuide && canUseGrok ? (
            <GuideTip
              arrow="top"
              arrowRight={64}
              title={`Click “${grokName}” above`}
              action="Got it"
              onAction={endGuide}
              sx={{ top: 64, right: 12, left: 48, zIndex: 1 }}
            >
              It opens the full page, where you can ask anything, attach files and find your old chats. For a quick question, just type below.
            </GuideTip>
          ) : null}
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
            {canUseGrok ? (
              <Tooltip title="Open Tovus AI full page">
                <Chip
                  label={aiInfo?.label || 'Grok'}
                  size="small"
                  icon={<ExpandIcon />}
                  onClick={() => { endGuide(); setFullPage(true); }}
                  aria-label="Open Tovus AI full page"
                  sx={{ ml: 'auto', mr: 1, fontWeight: 600, bgcolor: 'rgba(255,255,255,0.2)', color: 'inherit', '&:hover': { bgcolor: 'rgba(255,255,255,0.35)' }, '& .MuiChip-icon': { color: 'inherit', fontSize: 14, ml: 1 } }}
                />
              </Tooltip>
            ) : null}
            <IconButton
              size="small"
              onClick={() => setOpen(false)}
              sx={{ width: 34, height: 34, color: 'inherit', bgcolor: 'rgba(255,255,255,0.2)', '&:hover': { bgcolor: 'rgba(255,255,255,0.35)' } }}
              aria-label="close assistant"
            >
              <CrossIcon sx={{ fontSize: 20 }} />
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
                      {m.attachments.map((a, i) => (a.preview ? (
                        <Box
                          key={a.id || i}
                          component="img"
                          src={a.preview}
                          alt={a.name}
                          sx={{ maxWidth: 150, maxHeight: 120, borderRadius: 1, display: 'block', bgcolor: '#fff' }}
                        />
                      ) : (
                        <Chip
                          key={a.id || i}
                          icon={<FileIcon />}
                          label={a.name}
                          size="small"
                          sx={{ maxWidth: 220, bgcolor: 'rgba(255,255,255,0.2)', color: 'inherit', '& .MuiChip-icon': { color: 'inherit' } }}
                        />
                      )))}
                    </Box>
                  ) : null}
                  {m.status ? <StatusNote {...m.status} /> : m.markdown ? <AiMarkdown text={m.text} sources={m.sources} dense /> : m.text ? (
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

      {canUseGrok ? (
        <TovusAiFullPage
          open={fullPage}
          onClose={() => setFullPage(false)}
          user={user}
          label={aiInfo?.label || 'Grok'}
          messages={messages}
          loading={loading}
          input={input}
          onInput={setInput}
          onSend={handleSend}
          onNewChat={handleNewChat}
          onTest={canTestAi ? handleTestAi : null}
          onOpenDocument={handleOpen}
          onSettings={() => handleOpen({ path: '/settings' })}
          saved={{
            chats, error: chatsError, activeId: chatId, onOpen: handleOpenChat,
            onRename: handleRenameChat, onDelete: handleDeleteChat, onRetry: loadChats
          }}
          files={{
            canAttach, attachments, reading, dragOver, add: addFiles, remove: removeAttachment, onPaste,
            dropProps: { onDragEnter, onDragOver, onDragLeave, onDrop }
          }}
        />
      ) : null}
    </>
  );
};

export default AssistantWidget;
