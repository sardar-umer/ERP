/**
 * Colour themes a user can pick in the ERP (saved on User.uiTheme).
 * Must match the keys in client/src/theme/themes.js.
 */
const UI_THEME_KEYS = ['classic', 'emerald', 'royal', 'indigo', 'teal', 'sunset', 'crimson', 'graphite'];

/** Light / Dark / follow the computer's setting (User.uiMode). Must match MODES in client/src/theme/themes.js. */
const UI_MODES = ['light', 'dark', 'system'];

module.exports = { UI_THEME_KEYS, UI_MODES };
