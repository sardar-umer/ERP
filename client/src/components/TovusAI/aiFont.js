// Tovus AI reads like Gemini: Google Sans, with larger text (asked for by the user). Roboto is the fallback.
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Google+Sans:ital,wght@0,400..700;1,400..700&display=swap';

/** Load the font the first time Tovus AI is opened, so other pages do not wait for it */
export const loadAiFont = () => {
  if (document.querySelector(`link[href="${FONT_URL}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONT_URL;
  document.head.appendChild(link);
};

/** sx for a container: everything inside uses the font, except code */
export const AI_FONT_SX = {
  '&, & *:not(code):not(pre)': { fontFamily: '"Google Sans", Roboto, Helvetica, Arial, sans-serif', letterSpacing: 0 }
};

/** sx for the chat text itself */
export const AI_TEXT_SX = { fontSize: { xs: 17, sm: 19 }, lineHeight: 1.55 };
