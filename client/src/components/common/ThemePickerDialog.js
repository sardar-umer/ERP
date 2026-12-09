import React, { useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from '@mui/material';
import {
  CheckCircle as CheckIcon,
  LightMode as LightModeIcon,
  DarkMode as DarkModeIcon,
  SettingsBrightness as SystemModeIcon
} from '@mui/icons-material';
import { THEMES, sidebarBackground } from '../../theme/themes';
import { useAppTheme } from '../../theme/AppThemeContext';

const MODE_OPTIONS = [
  { key: 'light', label: 'Light', icon: <LightModeIcon fontSize="small" /> },
  { key: 'dark', label: 'Dark', icon: <DarkModeIcon fontSize="small" /> },
  { key: 'system', label: 'Follow system', icon: <SystemModeIcon fontSize="small" /> }
];

const HEADER_LABEL = { paper: 'Plain top bar', primary: 'Coloured top bar', gradient: 'Gradient top bar' };

/** Small picture of the ERP in a theme (light or dark): top bar, sidebar, cards and buttons. */
const ThemePreview = ({ def, dark }) => {
  const primary = dark ? def.darkPrimary : def.primary;
  const secondary = dark ? def.darkSecondary : def.secondary;
  const bg = dark ? '#0f1318' : def.background.default;
  const paper = dark ? '#171c23' : def.background.paper;
  const line = dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)';
  const bar = dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)';
  const sb = def.sidebar;

  let headerBg = paper;
  if (def.header === 'primary') headerBg = dark && sb ? sb.from : primary.main;
  if (def.header === 'gradient') {
    headerBg = dark && sb
      ? `linear-gradient(90deg, ${sb.from}, ${sb.to})`
      : `linear-gradient(90deg, ${primary.main}, ${secondary.main})`;
  }

  return (
    <Box
      sx={{
        height: 96,
        borderRadius: 1.5,
        overflow: 'hidden',
        display: 'flex',
        bgcolor: bg,
        border: `1px solid ${line}`
      }}
    >
      {/* sidebar */}
      <Box
        sx={{
          width: 34,
          background: sb ? sidebarBackground(sb) : paper,
          borderRight: sb ? 'none' : `1px solid ${line}`,
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <Box sx={{ height: 14, bgcolor: sb ? 'rgba(0,0,0,0.22)' : (dark ? primary.dark : primary.main) }} />
        <Box sx={{ p: 0.5 }}>
          <Box sx={{ height: 6, borderRadius: 1, bgcolor: sb ? 'rgba(255,255,255,0.22)' : primary.light, opacity: sb ? 1 : 0.7, mb: 0.5 }} />
          <Box sx={{ height: 4, borderRadius: 1, bgcolor: sb ? 'rgba(255,255,255,0.14)' : bar, mb: 0.5 }} />
          <Box sx={{ height: 4, borderRadius: 1, bgcolor: sb ? 'rgba(255,255,255,0.14)' : bar, mb: 0.5 }} />
          <Box sx={{ height: 4, borderRadius: 1, bgcolor: sb ? 'rgba(255,255,255,0.14)' : bar }} />
        </Box>
      </Box>
      <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        {/* top bar */}
        <Box sx={{ height: 14, background: headerBg, borderBottom: def.header === 'paper' ? `1px solid ${line}` : 'none' }} />
        <Box sx={{ flex: 1, p: 0.75, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          <Box sx={{ height: 24, borderRadius: 1, bgcolor: paper, border: dark ? `1px solid ${line}` : 'none', boxShadow: dark ? 'none' : '0 1px 2px rgba(0,0,0,0.1)' }} />
          <Box sx={{ display: 'flex', gap: 0.5 }}>
            <Box sx={{ height: 10, width: 34, borderRadius: 1, bgcolor: primary.main }} />
            <Box sx={{ height: 10, width: 22, borderRadius: 1, bgcolor: secondary.main }} />
          </Box>
        </Box>
      </Box>
    </Box>
  );
};

/**
 * Theme window: clicking a theme or mode previews it on the whole app straight away.
 * Save keeps it (and saves it to the account); Cancel or closing goes back to the saved look.
 */
const ThemePickerDialog = ({ open, onClose }) => {
  const {
    themeKey, mode, resolvedMode, savedThemeKey, savedMode,
    setThemeKey, setMode, setPreview, clearPreview
  } = useAppTheme();
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const dark = resolvedMode === 'dark';
  const changed = themeKey !== savedThemeKey || mode !== savedMode;

  const handleCancel = () => {
    clearPreview();
    setStatus(null);
    onClose();
  };

  const handleSave = async () => {
    if (!changed) {
      onClose();
      return;
    }
    setSaving(true);
    const results = [];
    if (themeKey !== savedThemeKey) results.push(await setThemeKey(themeKey));
    if (mode !== savedMode) results.push(await setMode(mode));
    clearPreview();
    setSaving(false);
    const failed = results.find((r) => !r.success);
    if (failed) {
      // Applied on this browser anyway; keep the window open to show why the account copy failed
      setStatus({ type: 'error', text: `${failed.error || 'Could not save to your account'}. Applied on this browser.` });
      return;
    }
    setStatus(null);
    onClose();
  };

  const handleMode = (_e, key) => {
    if (!key) return;
    setStatus(null);
    setPreview({ mode: key });
  };

  const handlePick = (key) => {
    setStatus(null);
    setPreview({ themeKey: key });
  };

  return (
    <Dialog open={open} onClose={handleCancel} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pb: 0.5 }}>
        Choose your theme
        <Typography variant="body2" color="text.secondary">
          Click a theme to try it on the whole ERP, then Save. It changes the look for you only — printed documents and PDFs keep their usual look.
        </Typography>
      </DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', mb: 1 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>Mode</Typography>
          <ToggleButtonGroup value={mode} exclusive size="small" onChange={handleMode} aria-label="Light or dark mode">
            {MODE_OPTIONS.map((m) => (
              <ToggleButton key={m.key} value={m.key} aria-label={m.label} sx={{ gap: 0.75, px: 1.5, textTransform: 'none' }}>
                {m.icon}
                {m.label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          {dark ? (
            <Typography variant="caption" color="text.secondary">
              Dark mode is new: a few pages may still show light patches while we finish them.
            </Typography>
          ) : null}
        </Box>
        <Grid container spacing={2} sx={{ mt: 0 }}>
          {THEMES.map((def) => {
            const selected = def.key === themeKey;
            const isSaved = def.key === savedThemeKey;
            const accent = dark ? def.darkPrimary.main : def.primary.main;
            return (
              <Grid item xs={6} sm={4} md={3} key={def.key}>
                <Box
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected}
                  aria-label={`${def.label} theme`}
                  onClick={() => handlePick(def.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handlePick(def.key);
                    }
                  }}
                  sx={{
                    position: 'relative',
                    p: 1,
                    borderRadius: 2,
                    cursor: 'pointer',
                    border: '2px solid',
                    borderColor: selected ? accent : 'divider',
                    boxShadow: selected ? `0 0 0 3px ${accent}33` : 'none',
                    transition: 'border-color 0.15s, box-shadow 0.15s, transform 0.15s',
                    '&:hover': { transform: 'translateY(-2px)', borderColor: dark ? def.darkPrimary.light : def.primary.light },
                    '&:focus-visible': { outline: `2px solid ${accent}`, outlineOffset: 2 }
                  }}
                >
                  <ThemePreview def={def} dark={dark} />
                  <Box sx={{ mt: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }} noWrap>
                      {def.label}
                    </Typography>
                    {selected ? <CheckIcon fontSize="small" sx={{ color: accent }} /> : null}
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.3 }}>
                    {def.description}
                  </Typography>
                  <Box sx={{ mt: 0.5, display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Typography variant="caption" color="text.disabled" sx={{ lineHeight: 1.3 }}>
                      {def.sidebar ? 'Coloured sidebar' : 'Light sidebar'} · {HEADER_LABEL[def.header] || HEADER_LABEL.paper}
                    </Typography>
                    {isSaved ? <Chip label="Current" size="small" variant="outlined" sx={{ height: 18, fontSize: 10.5 }} /> : null}
                  </Box>
                </Box>
              </Grid>
            );
          })}
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, gap: 1 }}>
        <Typography
          variant="caption"
          color={status?.type === 'error' ? 'error' : 'text.secondary'}
          aria-live="polite"
          sx={{ flex: 1 }}
        >
          {status?.text || (changed
            ? 'Previewing — Save to keep this look, or Cancel to go back.'
            : 'Your choice is saved to your account and follows you to any computer.')}
        </Typography>
        <Button onClick={handleCancel} disabled={saving}>Cancel</Button>
        <Button onClick={handleSave} variant="contained" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default ThemePickerDialog;
