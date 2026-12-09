/**
 * Printing and PDF capture always use the light look, even when the user works in dark mode.
 * AppThemeProvider registers the switch; print helpers call ensureLightForPrint() before copying
 * the page, and releaseLightForPrint() when done (the browser's afterprint event also releases it).
 */
let setter = null;

export const registerPrintLightSetter = (fn) => {
  setter = fn;
};

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

export const ensureLightForPrint = async () => {
  if (!setter || document.documentElement.getAttribute('data-color-mode') !== 'dark') return;
  setter(true);
  // let React and the style sheet catch up before anything copies or captures the page
  await nextFrame();
  await nextFrame();
};

export const releaseLightForPrint = () => {
  if (setter) setter(false);
};

/** Runs a capture (html2canvas, print) in the light look, then goes back to the user's mode. */
export const withLightForPrint = async (fn) => {
  await ensureLightForPrint();
  try {
    return await fn();
  } finally {
    releaseLightForPrint();
  }
};
