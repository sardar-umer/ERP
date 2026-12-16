import React, { useRef, useState } from 'react';
import {
  Avatar, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  IconButton, InputBase, List, ListItem, ListItemButton, ListItemText, Menu, MenuItem, Tooltip, Typography
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { AI_FONT_SX } from './aiFont';
import { Close as ClearIcon, MoreHoriz as MoreIcon, SmartToy as AssistantIcon } from '@mui/icons-material';
import { getImageUrl } from '../../utils/imageService';
import { NewChatIcon, PanelIcon, SearchIcon, SettingsIcon } from './icons';

const PANEL_WIDTH = 340;
const ROW = { minHeight: 48, py: 0, px: 2, borderRadius: '24px' };
const TEXT = { fontSize: 17, lineHeight: '24px' };
const dark = (t) => t.palette.mode === 'dark';
const panelBg = (t) => (dark(t) ? t.palette.background.paper : alpha(t.palette.primary.main, 0.06));
const tint = (amount) => (t) => alpha(t.palette.primary.main, dark(t) ? amount + 0.08 : amount);

/** Left panel of the full-page Tovus AI: New chat, search, the user's saved chats (newest first) and the user */
const ChatList = ({ chats, error, activeId, onNew, onOpen, onRename, onDelete, onRetry, onHide, onTest, onSettings, user }) => {
  const [menu, setMenu] = useState(null); // { anchor, chat }, kept while the menu closes
  const [menuOpen, setMenuOpen] = useState(false);
  const renameNextRef = useRef(null); // chat to rename once the menu has closed
  const [renaming, setRenaming] = useState(null); // { id, title }
  const [deleting, setDeleting] = useState(null); // chat
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [search, setSearch] = useState('');
  const [settingsAnchor, setSettingsAnchor] = useState(null);
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() || user?.email || 'You';

  const saveName = () => {
    if (!renaming) return;
    const title = renaming.title.trim();
    const before = chats?.find((c) => c._id === renaming.id)?.title;
    setRenaming(null);
    if (title && title !== before) onRename(renaming.id, title);
  };

  const words = search.trim().toLowerCase();
  const shown = (chats || []).filter((c) => !words || c.title.toLowerCase().includes(words));

  return (
    <Box sx={{ ...AI_FONT_SX, width: PANEL_WIDTH, maxWidth: '85vw', height: '100%', display: 'flex', flexDirection: 'column', bgcolor: panelBg }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, pl: 2.5, pr: 1.5, pt: 2, pb: 2 }}>
        <Box sx={{ width: 40, height: 40, borderRadius: '12px', display: 'grid', placeItems: 'center', bgcolor: 'secondary.main', color: 'secondary.contrastText' }}>
          <AssistantIcon sx={{ fontSize: 24 }} />
        </Box>
        <Typography sx={{ flex: 1, fontSize: 22, fontWeight: 600, lineHeight: '28px' }}>Tovus AI</Typography>
        <Tooltip title="Hide panel">
          <IconButton aria-label="hide panel" onClick={onHide}><PanelIcon /></IconButton>
        </Tooltip>
      </Box>
      <Box sx={{ px: 1.5, pb: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Button
          fullWidth
          variant="contained"
          disableElevation
          startIcon={<NewChatIcon />}
          onClick={onNew}
          sx={{ ...ROW, ...TEXT, fontWeight: 500, '& .MuiButton-startIcon > svg': { fontSize: 22 } }}
        >
          New chat
        </Button>
        <InputBase
          fullWidth
          placeholder="Search chats"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && search) { e.stopPropagation(); setSearch(''); } }}
          inputProps={{ 'aria-label': 'Search chats', dir: 'auto' }}
          startAdornment={<SearchIcon sx={{ fontSize: 22, mr: 1.25, color: 'text.secondary' }} />}
          endAdornment={search ? <IconButton size="small" edge="end" aria-label="clear search" onClick={() => setSearch('')}><ClearIcon sx={{ fontSize: 20 }} /></IconButton> : null}
          sx={{
            ...ROW,
            fontSize: 17,
            border: 1,
            borderColor: 'divider',
            bgcolor: (t) => (dark(t) ? 'rgba(255,255,255,0.05)' : t.palette.background.paper),
            '&.Mui-focused': { borderColor: 'primary.main' }
          }}
        />
      </Box>
      <Typography color="text.secondary" sx={{ fontSize: 15, fontWeight: 500, px: 3.5, pb: 1 }}>{words ? 'Results' : 'Your chats'}</Typography>
      <Box component="nav" aria-label="Saved chats" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 1.5, pb: 1 }}>
        {error ? (
          <Box sx={{ px: 2 }}>
            <Typography color="text.secondary" sx={TEXT}>Your chats could not be loaded.</Typography>
            <Button size="small" onClick={onRetry}>Try again</Button>
          </Box>
        ) : null}
        {!chats && !error ? <Box sx={{ textAlign: 'center', pt: 2 }}><CircularProgress size={20} /></Box> : null}
        {chats && !shown.length ? (
          <Typography color="text.secondary" sx={{ ...TEXT, px: 2 }}>{words ? 'No chat with this name.' : 'Your chats will be saved here.'}</Typography>
        ) : null}
        {shown.length ? (
          <List disablePadding>
            {shown.map((chat) => (renaming?.id === chat._id ? (
              <ListItem key={chat._id} disablePadding>
                <InputBase
                  autoFocus
                  fullWidth
                  value={renaming.title}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setRenaming({ id: chat._id, title: e.target.value })}
                  onBlur={saveName}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveName();
                    if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); }
                  }}
                  inputProps={{ 'aria-label': 'Chat name', maxLength: 100, dir: 'auto' }}
                  sx={{ ...ROW, ...TEXT, border: 1, borderColor: 'secondary.main' }}
                />
              </ListItem>
            ) : (
              <ListItem
                key={chat._id}
                disablePadding
                // with a mouse, "…" appears only on the row being pointed at
                sx={{
                  mb: 0.25,
                  '@media (hover: hover)': {
                    '& .chat-options': { opacity: 0 },
                    '&:hover .chat-options, & .chat-options:focus-visible': { opacity: 1 }
                  }
                }}
                secondaryAction={(
                  <IconButton className="chat-options" size="small" edge="end" aria-label={`Options for ${chat.title}`} onClick={(e) => { setMenu({ anchor: e.currentTarget, chat }); setMenuOpen(true); }}>
                    <MoreIcon />
                  </IconButton>
                )}
              >
                <ListItemButton
                  selected={chat._id === activeId}
                  aria-current={chat._id === activeId ? 'true' : undefined}
                  onClick={() => onOpen(chat._id)}
                  sx={{
                    ...ROW,
                    '&:hover': { bgcolor: tint(0.07) },
                    '&.Mui-selected, &.Mui-selected:hover': { bgcolor: tint(0.16) }
                  }}
                >
                  <ListItemText sx={{ my: 0 }} primary={chat.title} primaryTypographyProps={{ noWrap: true, dir: 'auto', title: chat.title, ...TEXT, fontWeight: chat._id === activeId ? 600 : 400 }} />
                </ListItemButton>
              </ListItem>
            )))}
          </List>
        ) : null}
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, pl: 2.5, pr: 1.5, py: 1.5, borderTop: 1, borderColor: 'divider' }}>
        <Avatar src={getImageUrl(user?.profileImage)} alt="" sx={{ width: 40, height: 40, fontSize: 18, bgcolor: 'primary.main', color: 'primary.contrastText' }}>{name.charAt(0).toUpperCase()}</Avatar>
        <Typography noWrap sx={{ flex: 1, fontSize: 18, fontWeight: 500 }}>{name}</Typography>
        <Tooltip title="Settings">
          <IconButton aria-label="Tovus AI settings" onClick={(e) => setSettingsAnchor(e.currentTarget)}><SettingsIcon /></IconButton>
        </Tooltip>
      </Box>
      <Menu anchorEl={settingsAnchor} open={Boolean(settingsAnchor)} onClose={() => setSettingsAnchor(null)} PaperProps={{ sx: AI_FONT_SX }}>
        {onTest ? <MenuItem onClick={() => { setSettingsAnchor(null); onTest(); }}>Test the Grok connection</MenuItem> : null}
        <MenuItem onClick={() => { setSettingsAnchor(null); onSettings(); }}>ERP settings</MenuItem>
      </Menu>

      {/* An open menu holds the focus, so the name box appears only after the menu has closed */}
      <Menu
        anchorEl={menu?.anchor}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        disableRestoreFocus
        PaperProps={{ sx: AI_FONT_SX }}
        TransitionProps={{
          onExited: () => {
            const chat = renameNextRef.current;
            renameNextRef.current = null;
            if (chat) setRenaming({ id: chat._id, title: chat.title });
          }
        }}
      >
        <MenuItem onClick={() => { renameNextRef.current = menu.chat; setMenuOpen(false); }}>Rename</MenuItem>
        <MenuItem sx={{ color: 'error.main' }} onClick={() => { setDeleting(menu.chat); setConfirmOpen(true); setMenuOpen(false); }}>Delete</MenuItem>
      </Menu>
      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} maxWidth="xs" fullWidth PaperProps={{ sx: AI_FONT_SX }}>
        <DialogTitle>Delete this chat?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ overflowWrap: 'anywhere' }}>“{deleting?.title}” will be deleted. It cannot be brought back.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={() => setConfirmOpen(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => { setConfirmOpen(false); onDelete(deleting._id); }}>Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default ChatList;
