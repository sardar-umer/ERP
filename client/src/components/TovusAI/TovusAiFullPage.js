import React, { useEffect, useRef, useState } from 'react';
import {
  Box, Chip, CircularProgress, Dialog, Drawer, IconButton, InputBase, Paper, Tooltip, Typography, useMediaQuery
} from '@mui/material';
import {
  SmartToy as AssistantIcon,
  ArrowUpward as SendIcon,
  AttachFile as AttachIcon,
  InsertDriveFileOutlined as FileIcon,
  CloudUploadOutlined as DropIcon,
  ContentCopy as CopyIcon,
  Check as CopiedIcon
} from '@mui/icons-material';
import ResultCard from './ResultCard';
import StatusNote from './StatusNote';
import { AI_FONT_SX, AI_TEXT_SX } from './aiFont';
import { CrossIcon, NewChatIcon, PanelIcon } from './icons';
import ChatList from './ChatList';
import AiMarkdown from './AiMarkdown';
import { AI_ACCEPT, AI_MAX_FILES } from '../../utils/aiAttachments';

const COLUMN = { width: '100%', maxWidth: 940, mx: 'auto', px: { xs: 1.5, sm: 3 } };
const MAX_QUESTION = 2000; // same as the server

const READY_QUESTIONS = [
  'Pending purchase orders',
  'Where are my bills?',
  "Today's US dollar rate in Pakistan",
  'Write a polite payment reminder to a customer'
];

const copyText = async (text, holder) => {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch { /* blocked by the browser: use the older way below */ }
  }
  // http pages have no clipboard API. The helper box must sit inside the dialog, which keeps the focus.
  const area = document.createElement('textarea');
  area.value = text;
  area.style.cssText = 'position:fixed;opacity:0';
  holder.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  holder.removeChild(area);
  if (!ok) throw new Error('copy failed');
};

const CopyButton = ({ text }) => {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <Tooltip title={copied ? 'Copied' : 'Copy answer'}>
      <IconButton
        size="small"
        aria-label="copy answer"
        onClick={(e) => copyText(text, e.currentTarget.parentNode).then(() => setCopied(true)).catch(() => {})}
      >
        {copied ? <CopiedIcon sx={{ fontSize: 20 }} color="success" /> : <CopyIcon sx={{ fontSize: 20 }} />}
      </IconButton>
    </Tooltip>
  );
};

const Question = ({ message: m }) => (
  <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
    <Box sx={{ maxWidth: '85%', px: { xs: 2.5, sm: 3.5 }, py: { xs: 1.5, sm: 2.25 }, borderRadius: '32px', bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)') }}>
      {m.attachments?.length ? (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: m.text ? 1 : 0 }}>
          {m.attachments.map((a, i) => (a.preview ? (
            <Box key={a.id || i} component="img" src={a.preview} alt={a.name} sx={{ maxWidth: 220, maxHeight: 180, borderRadius: 1, display: 'block', bgcolor: '#fff' }} />
          ) : (
            <Chip key={a.id || i} icon={<FileIcon />} label={a.name} size="small" variant="outlined" sx={{ maxWidth: 240, '& .MuiChip-icon': { color: 'text.secondary' } }} />
          )))}
        </Box>
      ) : null}
      {m.text ? <Typography dir="auto" sx={{ ...AI_TEXT_SX, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.text}</Typography> : null}
    </Box>
  </Box>
);

const Answer = ({ message: m, onOpenDocument }) => (
  <Box sx={{ minWidth: 0 }}>
    {m.markdown ? <AiMarkdown text={m.text} sources={m.sources} textSx={AI_TEXT_SX} /> : (
      <Typography dir="auto" sx={{ ...AI_TEXT_SX, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.text}</Typography>
    )}
    {m.results?.length ? (
      <Box sx={{ mt: 1.5, display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }, columnGap: 1 }}>
        {m.results.map((item) => <ResultCard key={`${item.type}-${item.id}`} item={item} onOpen={onOpenDocument} />)}
      </Box>
    ) : null}
    {m.savedAt ? (
      <Typography color="text.secondary" sx={{ fontSize: 14 }}>
        Status as of {new Date(m.savedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}. Ask again for the latest.
      </Typography>
    ) : null}
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}>
      <CopyButton text={m.text || ''} />
      {m.engine ? <Typography color="text.secondary" sx={{ fontSize: 14 }}>{m.engine}</Typography> : null}
    </Box>
  </Box>
);

/** Full-page Tovus AI. The chat itself lives in AssistantWidget, so the small box and this page share it. */
const TovusAiFullPage = ({
  open, onClose, user, label, messages, loading, input, onInput, onSend, onNewChat, onTest, onSettings, onOpenDocument, saved, files
}) => {
  const fileInputRef = useRef(null);
  const inputRef = useRef(null);
  const lastQuestionRef = useRef(null);

  const wide = useMediaQuery((t) => t.breakpoints.up('md'));
  const [panelOpen, setPanelOpen] = useState(false); // phones and tablets: the chat list slides over
  const [panelHidden, setPanelHidden] = useState(false); // computers: hidden with the panel button
  const panelShown = wide && !panelHidden;

  const chat = messages.filter((m) => !m.isWelcome);
  const started = chat.length > 0 || loading;
  const lastQuestion = chat.map((m) => m.role).lastIndexOf('user');
  const canSend = !loading && !files.reading && Boolean(input.trim() || files.attachments.length);

  // Keep the newest question at the top, so a long answer is read from its beginning
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => lastQuestionRef.current?.scrollIntoView({ block: 'start' }), 0);
    return () => clearTimeout(t);
  }, [open, messages.length]);

  const newChat = () => {
    setPanelOpen(false);
    onNewChat();
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const chatList = (
    <ChatList
      {...saved}
      user={user}
      onHide={() => (wide ? setPanelHidden(true) : setPanelOpen(false))}
      onTest={onTest && !loading ? () => { setPanelOpen(false); onTest(); } : null}
      onSettings={onSettings}
      onNew={newChat}
      onOpen={(id) => { setPanelOpen(false); saved.onOpen(id); }}
    />
  );

  const composer = (
    <Paper variant="outlined" sx={{ borderRadius: { xs: 5, sm: 7 }, px: { xs: 1, sm: 1.75 }, py: { xs: 1, sm: 1.75 }, boxShadow: 2, '&:focus-within': { borderColor: 'secondary.main' } }}>
      {(files.attachments.length > 0 || files.reading) ? (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center', px: 0.5, pb: 1 }}>
          {files.attachments.map((a) => (
            <Chip
              key={a.id}
              variant="outlined"
              icon={a.preview
                ? <Box component="img" src={a.preview} alt="" sx={{ width: 24, height: 24, objectFit: 'cover', borderRadius: 0.5 }} />
                : <FileIcon />}
              label={a.note ? `${a.name} (${a.note})` : a.name}
              onDelete={() => files.remove(a.id)}
              sx={{ maxWidth: 260, '& .MuiChip-icon': { color: 'text.secondary' } }}
            />
          ))}
          {files.reading ? <CircularProgress size={18} /> : null}
        </Box>
      ) : null}
      <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: { xs: 0.5, sm: 1 } }}>
        {files.canAttach ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={AI_ACCEPT}
              hidden
              onChange={(e) => { files.add(e.target.files); e.target.value = ''; }}
            />
            <Tooltip title="Attach images or files (or drag them here, or paste an image)">
              <span>
                <IconButton
                  onClick={() => fileInputRef.current?.click()}
                  disabled={loading || files.reading || files.attachments.length >= AI_MAX_FILES}
                  aria-label="attach files"
                  sx={{ width: 48, height: 48 }}
                >
                  <AttachIcon />
                </IconButton>
              </span>
            </Tooltip>
          </>
        ) : null}
        <InputBase
          inputRef={inputRef}
          autoFocus
          fullWidth
          multiline
          maxRows={8}
          placeholder={files.attachments.length ? 'Ask about the attached files…' : 'Ask anything'}
          value={input}
          onChange={(e) => onInput(e.target.value)}
          onPaste={files.onPaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSend();
            }
          }}
          inputProps={{ 'aria-label': 'Ask Tovus AI', maxLength: MAX_QUESTION, dir: 'auto' }}
          sx={{ px: 1, py: 1.25, fontSize: { xs: 18, sm: 21 }, lineHeight: 1.5 }}
        />
        <IconButton
          onClick={() => onSend()}
          disabled={!canSend}
          aria-label="send"
          sx={{
            width: 48,
            height: 48,
            bgcolor: 'secondary.main',
            color: 'secondary.contrastText',
            '&:hover': { bgcolor: 'secondary.dark' },
            '&.Mui-disabled': { bgcolor: 'action.disabledBackground' }
          }}
        >
          <SendIcon />
        </IconButton>
      </Box>
    </Paper>
  );

  return (
    <Dialog
      fullScreen
      open={open}
      onClose={onClose}
      className="app-print-hide"
      aria-label="Tovus AI"
      PaperProps={{ ...files.dropProps, sx: { ...AI_FONT_SX, bgcolor: (t) => (t.palette.mode === 'dark' ? 'background.default' : 'background.paper'), backgroundImage: 'none', overflow: 'hidden' } }}
    >
      {files.dragOver ? (
        <Box
          sx={{
            position: 'absolute',
            inset: 12,
            zIndex: 2,
            border: '2px dashed',
            borderColor: files.canAttach ? 'secondary.main' : 'error.main',
            borderRadius: 3,
            bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(0,0,0,0.75)' : 'rgba(255,255,255,0.92)'),
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 1,
            pointerEvents: 'none'
          }}
        >
          <DropIcon sx={{ fontSize: 56, color: files.canAttach ? 'secondary.main' : 'error.main' }} />
          <Typography variant="h6">{files.canAttach ? 'Drop files here' : 'Attachments are not available for your account'}</Typography>
          {files.canAttach ? (
            <Typography variant="body2" color="text.secondary">Images, PDF, Excel, CSV or text, up to {AI_MAX_FILES} files</Typography>
          ) : null}
        </Box>
      ) : null}

      <Box sx={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {panelShown ? <Box sx={{ borderRight: 1, borderColor: 'divider', flexShrink: 0 }}>{chatList}</Box> : null}
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: { xs: 1.5, sm: 2 }, py: 1, flexShrink: 0 }}>
            {panelShown ? null : (
              <>
                <Tooltip title="Show chats">
                  <IconButton size="small" edge="start" onClick={() => (wide ? setPanelHidden(false) : setPanelOpen(true))} aria-label="Saved chats">
                    <PanelIcon />
                  </IconButton>
                </Tooltip>
                <AssistantIcon color="secondary" />
                <Typography sx={{ flexShrink: 0, fontSize: 20, fontWeight: 600 }}>Tovus AI</Typography>
              </>
            )}
            <Chip label={label} variant="outlined" sx={{ fontSize: 15 }} />
            <Box sx={{ flex: 1 }} />
            {started && !panelShown ? (
              <Tooltip title="New chat">
                <IconButton size="small" onClick={newChat} aria-label="New chat"><NewChatIcon /></IconButton>
              </Tooltip>
            ) : null}
            <Tooltip title="Close">
              <IconButton
                onClick={onClose}
                aria-label="close full page"
                sx={{
                  width: 44,
                  height: 44,
                  color: 'text.primary',
                  bgcolor: (t) => (t.palette.mode === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)'),
                  transition: 'background-color .2s, color .2s',
                  '& svg': { transition: 'transform .2s' },
                  '&:hover': { bgcolor: 'error.main', color: 'error.contrastText' },
                  '&:hover svg': { transform: 'rotate(90deg)' }
                }}
              >
                <CrossIcon />
              </IconButton>
            </Tooltip>
          </Box>
          {started ? (
            <>
              <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }} aria-live="polite">
                <Box sx={{ ...COLUMN, py: 2, display: 'flex', flexDirection: 'column', gap: { xs: 3, sm: 5 } }}>
                  {chat.map((m, i) => (
                    <Box key={i} ref={i === lastQuestion ? lastQuestionRef : undefined} sx={{ scrollMarginTop: 16 }}>
                      {m.status ? <StatusNote {...m.status} /> : m.role === 'user' ? <Question message={m} /> : <Answer message={m} onOpenDocument={onOpenDocument} />}
                    </Box>
                  ))}
                  {loading ? (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                      <CircularProgress size={18} color="secondary" />
                      <Typography color="text.secondary">{chat.length ? 'Searching…' : 'Opening chat…'}</Typography>
                    </Box>
                  ) : null}
                </Box>
              </Box>
              <Box sx={{ ...COLUMN, pb: 1.5, pt: 1, flexShrink: 0 }}>
                {composer}
                <Typography color="text.secondary" align="center" sx={{ mt: 0.75, fontSize: 14 }}>
                  AI can make mistakes. Check important figures.
                </Typography>
              </Box>
            </>
          ) : (
            <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex' }}>
              <Box sx={{ ...COLUMN, my: 'auto', py: 3, pb: { xs: 3, sm: 12 } }}>
                <Typography component="h1" align="center" sx={{ fontWeight: 500, mb: { xs: 3, sm: 5 }, fontSize: { xs: 28, sm: 44 } }}>
                  {user?.firstName ? `Hi ${user.firstName}, how can I help?` : 'How can I help?'}
                </Typography>
                {composer}
                <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: { xs: 1, sm: 1.5 }, mt: 3 }}>
                  {READY_QUESTIONS.map((q) => (
                    <Chip
                      key={q}
                      label={q}
                      variant="outlined"
                      onClick={() => onSend(q)}
                      disabled={files.reading}
                      sx={{ height: 'auto', py: { xs: 0.75, sm: 1.25 }, px: { sm: 0.75 }, borderRadius: 6, fontSize: { xs: 16, sm: 17 }, '& .MuiChip-label': { whiteSpace: 'normal' } }}
                    />
                  ))}
                </Box>
              </Box>
            </Box>
          )}
        </Box>
      </Box>
      {wide ? null : (
        <Drawer open={panelOpen} onClose={() => setPanelOpen(false)} sx={{ zIndex: (t) => t.zIndex.modal }}>{chatList}</Drawer>
      )}
    </Dialog>
  );
};

export default TovusAiFullPage;
