import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ThemeProvider } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import api from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import {
  DEFAULT_MODE,
  DEFAULT_THEME_KEY,
  MODE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  buildAppTheme,
  isModeKey,
  isThemeKey
} from './themes';
import { registerPrintLightSetter } from './printLight';

const AppThemeContext = createContext({
  themeKey: DEFAULT_THEME_KEY,
  mode: DEFAULT_MODE,
  resolvedMode: 'light',
  setThemeKey: async () => ({ success: false }),
  setMode: async () => ({ success: false }),
  savedThemeKey: DEFAULT_THEME_KEY,
  savedMode: DEFAULT_MODE,
  setPreview: () => {},
  clearPreview: () => {}
});

const readStored = (storageKey, isValid, fallback) => {
  try {
    const stored = window.localStorage.getItem(storageKey);
    return isValid(stored) ? stored : fallback;
  } catch {
    return fallback;
  }
};

const store = (storageKey, value) => {
  try {
    window.localStorage.setItem(storageKey, value);
  } catch {
    /* private mode / storage full — still applies for this visit */
  }
};

const savePreferences = async (prefs) => {
  try {
    await api.put('/auth/preferences', prefs);
    return { success: true };
  } catch (err) {
    // Applied here anyway; only saving to the account failed
    return { success: false, error: err?.response?.data?.message || 'Could not save to your account' };
  }
};

/**
 * Holds the chosen colour theme and Light / Dark / System mode. The browser copy (localStorage)
 * gives the look instantly on load; the account copy (user.uiTheme / user.uiMode) follows the user
 * to any computer. While printing, the app switches to light so paper and PDFs never come out dark.
 */
export const AppThemeProvider = ({ children }) => {
  const [themeKey, setThemeKeyState] = useState(() => readStored(THEME_STORAGE_KEY, isThemeKey, DEFAULT_THEME_KEY));
  const [mode, setModeState] = useState(() => readStored(MODE_STORAGE_KEY, isModeKey, DEFAULT_MODE));
  const [printLight, setPrintLight] = useState(false);
  // Theme window: try a theme / mode on the whole app before saving (nothing stored until Save)
  const [preview, setPreviewState] = useState(null);
  const setPreview = useCallback((next) => setPreviewState((cur) => ({ ...(cur || {}), ...next })), []);
  const clearPreview = useCallback(() => setPreviewState(null), []);
  const activeThemeKey = preview?.themeKey && isThemeKey(preview.themeKey) ? preview.themeKey : themeKey;
  const activeMode = preview?.mode && isModeKey(preview.mode) ? preview.mode : mode;
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)', { noSsr: true });

  const chosenMode = activeMode === 'system' ? (systemDark ? 'dark' : 'light') : activeMode;
  const resolvedMode = printLight ? 'light' : chosenMode;

  const setThemeKey = useCallback(async (key, { save = true } = {}) => {
    if (!isThemeKey(key)) return { success: false };
    setThemeKeyState(key);
    store(THEME_STORAGE_KEY, key);
    return save ? savePreferences({ uiTheme: key }) : { success: true };
  }, []);

  const setMode = useCallback(async (key, { save = true } = {}) => {
    if (!isModeKey(key)) return { success: false };
    setModeState(key);
    store(MODE_STORAGE_KEY, key);
    return save ? savePreferences({ uiMode: key }) : { success: true };
  }, []);

  // Printing: Ctrl+P / window.print() and the branded print helper all get the light look
  useEffect(() => {
    const toLight = () => flushSync(() => setPrintLight(true));
    const back = () => setPrintLight(false);
    registerPrintLightSetter((on) => (on ? toLight() : back()));
    window.addEventListener('beforeprint', toLight);
    window.addEventListener('afterprint', back);
    return () => {
      registerPrintLightSetter(null);
      window.removeEventListener('beforeprint', toLight);
      window.removeEventListener('afterprint', back);
    };
  }, []);

  // Lets plain CSS (print.css, older pages) know the current mode
  useEffect(() => {
    document.documentElement.setAttribute('data-color-mode', resolvedMode);
  }, [resolvedMode]);

  const theme = useMemo(() => buildAppTheme(activeThemeKey, resolvedMode), [activeThemeKey, resolvedMode]);
  // themeKey / mode = what is showing now (a preview while the theme window is trying one);
  // savedThemeKey / savedMode = the user's saved choice
  const value = useMemo(
    () => ({
      themeKey: activeThemeKey,
      mode: activeMode,
      resolvedMode,
      setThemeKey,
      setMode,
      savedThemeKey: themeKey,
      savedMode: mode,
      setPreview,
      clearPreview,
      previewing: Boolean(preview)
    }),
    [activeThemeKey, activeMode, resolvedMode, setThemeKey, setMode, themeKey, mode, setPreview, clearPreview, preview]
  );

  return (
    <AppThemeContext.Provider value={value}>
      <ThemeProvider theme={theme}>{children}</ThemeProvider>
    </AppThemeContext.Provider>
  );
};

export const useAppTheme = () => useContext(AppThemeContext);

/** Inside AuthProvider: after login / profile load, apply the theme and mode saved on the user's account. */
export const AppThemeUserSync = () => {
  const { user } = useAuth();
  const { themeKey, mode, setThemeKey, setMode } = useAppTheme();
  const appliedForUser = useRef(null);

  useEffect(() => {
    const userId = user?.id || user?._id;
    if (!userId) {
      appliedForUser.current = null;
      return;
    }
    // Apply the account's choice once per login; later picks in this tab are saved as they happen
    if (appliedForUser.current === String(userId)) return;
    appliedForUser.current = String(userId);
    if (isThemeKey(user?.uiTheme) && user.uiTheme !== themeKey) {
      setThemeKey(user.uiTheme, { save: false });
    }
    if (isModeKey(user?.uiMode) && user.uiMode !== mode) {
      setMode(user.uiMode, { save: false });
    }
  }, [user, themeKey, mode, setThemeKey, setMode]);

  return null;
};
