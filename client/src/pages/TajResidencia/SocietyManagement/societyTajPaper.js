import { openPrintHtml } from '../../../utils/employeeFormPrint';

/** Parts shared by the papers a customer gets: they look like the Taj ERP's own, not like Tovus documents */
export const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const show = (v) => esc(v) || '&nbsp;';
export const whole = (n) => (Math.round(Number(n)) || 0).toLocaleString('en-US');

const image = (name) => `${window.location.origin}${process.env.PUBLIC_URL || ''}/images/${name}`;
/** The pictures have wide empty edges: only the middle is shown */
export const residenciaLogo = () => `<img class="logo" src="${image('tajlogo.jpeg')}" alt="Taj Residencia">`;
export const tajLogo = () => `<span class="crown"><img src="${image('taj-logo.png')}" alt="Taj"></span>`;

/** Dec 01, 2026. Calendar days are stored as UTC midnight */
export const paperDay = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' }) : '');
/** { weekday, day, month, year, time: 10:06:05AM } in Pakistan */
export const paperNow = (d = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Karachi'
  }).formatToParts(new Date(d)).map((p) => [p.type, p.value]));
  return { ...parts, time: `${parts.hour}:${parts.minute}:${parts.second}${parts.dayPeriod}` };
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below1000 = (n) => [
  n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '',
  n % 100 < 20 ? ONES[n % 100] : `${TENS[Math.floor((n % 100) / 10)]} ${ONES[n % 10]}`.trim()
].filter(Boolean).join(' ');
/** "One Million Five Hundred Thousand Only", as on the Taj ERP's challans */
export const millionWords = (amount) => {
  let left = Math.round(Number(amount) || 0);
  if (!left) return 'Zero Only';
  const words = [];
  [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand'], [1, '']].forEach(([size, name]) => {
    const n = Math.floor(left / size);
    if (n) words.push(`${below1000(n)} ${name}`.trim());
    left %= size;
  });
  return `${words.join(' ')} Only`;
};

/**
 * A paper of its own size. A paper that fits on one sheet fills it, so its .foot is at the very bottom; one that is only a
 * little too long is made smaller; a longer one goes on to the next sheets, with the table heading on each.
 */
export const paper = ({ title, css, body, width = 210, height = 297, margin = 12, landscape, pageNo = true }) => `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${esc(title)}</title>
  <style>
    @page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: ${margin}mm;
      ${pageNo ? '@bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8px Arial, Helvetica, sans-serif; color: #333; }' : ''} }
    * { box-sizing: border-box; }
    html, body { margin: 0; background: #fff; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 11px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .paper { width: ${width - 2 * margin}mm; }
    .paper.one { min-height: ${height - 2 * margin - 1}mm; display: flex; flex-direction: column; }
    .paper.one > .foot { margin-top: auto; }
    .foot { break-inside: avoid; }
    table { border-collapse: collapse; width: 100%; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    .num { text-align: right; white-space: nowrap; }
    .logo { height: 19mm; width: auto; display: block; }
    .crown { display: block; overflow: hidden; width: 23mm; height: 17mm; position: relative; }
    .crown img { position: absolute; width: 42mm; height: 26.3mm; left: -9.5mm; top: -3.8mm; }
    ${css}
  </style>
</head>
<body>
  <div class="paper">${body}</div>
  <script>
    window.tovusFit = function () {
      var el = document.querySelector('.paper');
      var full = ${height - 2 * margin - 1} * 96 / 25.4;
      el.classList.remove('one'); el.style.zoom = 1; el.style.width = '';
      var tall = el.getBoundingClientRect().height;
      if (tall <= full) { el.classList.add('one'); return; }
      if (tall <= full * 1.12) {
        var z = Math.floor(full / tall * 98) / 100;
        el.style.zoom = z; el.style.width = (${width - 2 * margin} / z) + 'mm';
      }
    };
    window.tovusFit();
  </script>
</body>
</html>`;

export const printPaper = (html) => openPrintHtml(html);
