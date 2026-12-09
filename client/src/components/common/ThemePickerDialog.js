import React, { useState } from 'react';
import {
  Box,
  Button,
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
import { THEMES } from '../../theme/themes';
import { useAppTheme } from '../../theme/AppThemeContext';

const MODE_OPTIONS = [
  { key: 'light', label: 'Light', icon: <LightModeIcon fontSize="small" /> },
  { key: 'dark', label: 'Dark', icon: <DarkModeIcon fontSize="small" /> },
  { key: 'system', label: 'Follow system', icon: <SystemModeIcon fontSize="small" /> }
];

/** Small picture of the ERP in a theme's colours (light or dark): header, sidebar, cards and buttons. */
const ThemePreview = ({ def, dark }) => {
  const primary = dark ? def.darkPrimary : def.primary;
  const secondary = dark ? def.darkSecondary : def.secondary;
  const bg = dark ? '#0f1318' : def.background.default;
  const paper = dark ? '#171c23' : def.background.paper;
  const line = dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)';
  const bar = dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)';
  return (
    <Box
      sx={{
        height: 92,
        borderRadius: 1.5,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: bg,
        border: `1px solid ${line}`
      }}
    >
      <Box sx={{ height: 14, bgcolor: dark ? paper : primary.main, borderBottom: dark ? `2px solid ${primary.main}` : 'none' }} />
      <Box sx={{ flex: 1, display: 'flex' }}>
        <Box sx={{ width: 30, bgcolor: paper, borderRight: `1px solid ${line}`, p: 0.5 }}>
          <Box sx={{ height: 6, borderRadius: 1, bgcolor: primary.light, opacity: 0.7, mb: 0.5 }} />
          <Box sx={{ height: 4, borderRadius: 1, bgcolor: bar, mb: 0.5 }} />
          <Box sx={{ height: 4, borderRadius: 1, bgcolor: bar }} />
        </Box>
        <Box sx={{ flex: 1, p: 0.75, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          <Box sx={{ height: 22, borderRadius: 1, bgcolor: paper, border: dark ? `1px solid ${line}` : 'none', boxShadow: dark ? 'none' : '0 1px 2px rgba(0,0,0,0.1)' }} />
          <Box sx={{ display: 'flex', gap: 0.5 }}>
            <Box sx={{ height: 10, width: 34, borderRadius: 1, bgcolor: primary.main }} />
            <Box sx={{ height: 10, width: 22, borderRadius: 1, bgcolor: secondary.main }} />
          </Box>
        </Box>
      </Box>
    </Box>
  );
};

const ThemePickerDialog = ({ open, onClose }) => {
  const { themeKey, setThemeKey, mode, setMode, resolvedMode } = useAppTheme();
  const [status, setStatus] = useState(null);
  const dark = resolvedMode === 'dark';

  const handleMode = async (_e, key) => {
    if (!key || key === mode) return;
    setStatus({ type: 'saving', text: 'Saving to your account…' });
    const result = await setMode(key);
    setStatus(result.success
      ? { type: 'ok', text: 'Saved — this follows you to any computer.' }
      : { type: 'error', text: `${result.error || 'Could not save to your account'}. Applied on this browser.` });
  };

  const handlePick = async (key) => {
    if (key === themeKey) return;
    setStatus({ type: 'saving', text: 'Saving to your account…' });
    const result = await setThemeKey(key);
    setStatus(result.success
      ? { type: 'ok', text: 'Saved — this theme follows you to any computer.' }
      : { type: 'error', text: `${result.error || 'Could not save to your account'}. The theme is applied on this browser.` });
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pb: 0.5 }}>
        Choose your theme
        <Typography variant="body2" color="text.secondary">
          Changes the ERP colours for you only. Printed documents and PDFs keep their usual look.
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
                    borderColor: selected ? (dark ? def.darkPrimary.main : def.primary.main) : 'divider',
                    boxShadow: selected ? `0 0 0 3px ${dark ? def.darkPrimary.main : def.primary.main}33` : 'none',
                    transition: 'border-color 0.15s, box-shadow 0.15s, transform 0.15s',
                    '&:hover': { transform: 'translateY(-2px)', borderColor: def.primary.light },
                    '&:focus-visible': { outline: `2px solid ${def.primary.main}`, outlineOffset: 2 }
                  }}
                >
                  <ThemePreview def={def} dark={dark} />
                  <Box sx={{ mt: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                      {def.label}
                    </Typography>
                    {selected ? <CheckIcon fontSize="small" sx={{ color: dark ? def.darkPrimary.main : def.primary.main }} /> : null}
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.3 }}>
                    {def.description}
                  </Typography>
                </Box>
              </Grid>
            );
          })}
        </Grid>
      </DialogContent>
      <DialogActions sx={{ px: 3, justifyContent: 'space-between' }}>
        <Typography
          variant="caption"
          color={status?.type === 'error' ? 'error' : 'text.secondary'}
          aria-live="polite"
        >
          {status?.text || 'Your choice is saved to your account.'}
        </Typography>
        <Button onClick={onClose} variant="contained">Done</Button>
      </DialogActions>
    </Dialog>
  );
};

export default ThemePickerDialog;
