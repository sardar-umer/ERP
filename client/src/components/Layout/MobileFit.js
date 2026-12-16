import React, { useEffect } from 'react';
import { GlobalStyles } from '@mui/material';

/**
 * Makes every page fit phones and tablets, from one place.
 *
 * 1. Plain CSS for the shared MUI parts (tabs, step bars, windows, tables, inputs).
 * 2. A small watcher: on screens under 1200px it looks for content that is wider than its box and marks it —
 *      data-fit="wrap"    a row of titles / buttons / filters goes on to the next line
 *      data-fit="column"  a stack whose children are kept to its width
 *      data-fit="scroll"  a table (or anything that can't wrap) slides sideways inside its own box
 *      data-fit-page      a page that adds a wide margin of its own loses it on phones
 *      data-fit-table     a table squeezed into very thin columns gets a readable width (and slides);
 *                         data-fit-cell does the same for one long-text cell
 *    Only things that really don't fit are touched, so pages that already fit look the same.
 *
 * Everything is `@media screen`, so prints and PDFs are not affected.
 * A part that must be left alone: put data-no-fit on it.
 */
const FIT_BELOW = 1200;
const MAX_PASSES = 6;
const MIN_COLUMN = 64; // narrower than this on average = unreadable
const READABLE_COLUMN = 120;
const SKIP = '[data-no-fit], .leaflet-container, .recharts-wrapper, .MuiAppBar-root, .MuiDrawer-root, .tovus-print-root, svg, canvas';

// The hidden copy that the print helper measures must keep its paper layout
const LIVE = ':not(.tovus-print-root *)';
const phone = '@media screen and (max-width:599.95px)';
const small = '@media screen and (max-width:899.95px)';

const styles = {
  // Space around every page (edge-to-edge pages such as Chat and Workshop cancel it with the same variable)
  ':root': { '--page-gutter': '24px' },
  '@media screen': {
    // Tabs that don't fit slide with a finger instead of being cut off
    '.MuiTabs-scroller.MuiTabs-fixed': { overflowX: 'auto !important', scrollbarWidth: 'none' },
    '.MuiTabs-scroller.MuiTabs-fixed::-webkit-scrollbar': { display: 'none' },
    '.MuiTabs-scroller.MuiTabs-fixed .MuiTab-root': { flexShrink: 0 },
    '.MuiTabs-centered': { justifyContent: 'safe center' }
  },
  '@media screen and (max-width:1199.95px)': {
    [`[data-fit="wrap"]${LIVE}`]: { flexWrap: 'wrap !important', rowGap: '8px' },
    [`[data-fit="wrap"]${LIVE} > *, [data-fit="column"]${LIVE} > *`]: { maxWidth: '100%' },
    [`[data-fit="scroll"]${LIVE}`]: { overflowX: 'auto !important', maxWidth: '100%', WebkitOverflowScrolling: 'touch' },
    [`td[data-fit-cell]${LIVE}`]: { minWidth: '200px !important' },
    [`table[data-fit-table]${LIVE}`]: { minWidth: 'var(--fit-table-width) !important' },
    '.MuiTableContainer-root': { overflowX: 'auto !important' }
  },
  '@media (max-width:899.95px)': { ':root': { '--page-gutter': '16px' } },
  '@media (max-width:599.95px)': { ':root': { '--page-gutter': '8px' } },
  [small]: {
    '.MuiStepper-horizontal': { overflowX: 'auto', paddingBottom: 8 },
    '.MuiStepper-horizontal .MuiStep-root': { flexShrink: 0 },
    '.MuiTablePagination-toolbar': { flexWrap: 'wrap', justifyContent: 'flex-end' },
    '.MuiDialogActions-root': { flexWrap: 'wrap', rowGap: '8px' }
  },
  [phone]: {
    // Windows use nearly the whole phone screen
    '.MuiDialog-paper:not(.MuiDialog-paperFullScreen)': {
      margin: '8px !important',
      width: 'calc(100% - 16px) !important',
      maxWidth: 'calc(100% - 16px) !important',
      maxHeight: 'calc(100% - 16px) !important'
    },
    '.MuiDialogContent-root': { paddingLeft: 12, paddingRight: 12 },
    '.MuiPopover-paper, .MuiPickersPopper-root > .MuiPaper-root': { maxWidth: 'calc(100vw - 16px)' },
    '[data-fit-page]': { paddingLeft: '4px !important', paddingRight: '4px !important' },
    // The round assistant / chat buttons: smaller, and the page can scroll clear of them
    '.MuiFab-root': { width: 46, height: 46, minHeight: 46 },
    'main.app-main-print': { paddingBottom: '136px !important' },
    // Column titles stay on one line, so columns are never squeezed to a few letters (the table slides)
    'main .MuiTableCell-head': { whiteSpace: 'nowrap' },
    'main .MuiTableCell-root': { paddingLeft: 10, paddingRight: 10 },
    '.MuiTableCell-body .MuiInputBase-root': { minWidth: 110 },
    // Button names stay on one line (a name wider than the screen may still break)
    '.MuiButton-root': { whiteSpace: 'nowrap', maxWidth: '100%' },
    '.MuiButton-root[data-fit="label"]': { whiteSpace: 'normal' },
    // iPhones zoom the whole page in when a field smaller than 16px is tapped
    'input.MuiInputBase-input, textarea.MuiInputBase-input': { fontSize: '16px !important' }
  }
};

const isScroller = (style) => /auto|scroll/.test(style.overflowX);

/** Nearest box that scrolls or cuts its content: { scrolls, el } */
const clippingParent = (el, root) => {
  for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
    const style = getComputedStyle(p);
    if (isScroller(style)) return { scrolls: true, el: p };
    if (/hidden|clip/.test(style.overflowX)) return { scrolls: false, el: p };
  }
  return { scrolls: false, el: null };
};

/** One look at the page. Returns true when something was marked (its children may need another look). */
const fitOnce = (root) => {
  // Read first, then write, so the browser lays the page out only once per pass
  const tooWide = [...root.querySelectorAll('*')].filter((el) => (
    el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !el.closest(SKIP)
  )).reverse(); // inner boxes first

  const marks = [];
  tooWide.forEach((el) => {
    if (el.dataset.fit === 'scroll' || /^(INPUT|TEXTAREA|SELECT|TABLE|THEAD|TBODY|TFOOT|TR)$/.test(el.tagName)) return;
    const style = getComputedStyle(el);
    if (isScroller(style) || style.textOverflow === 'ellipsis') return;
    if (el.tagName === 'BUTTON') {
      if (!el.dataset.fit && el.matches('.MuiButton-root')) marks.push([el, 'label']);
      return;
    }
    if (clippingParent(el, root).scrolls) return;

    // Rows go on to the next line; in rows that already wrap (and columns) no child may be wider than the screen
    if (/flex/.test(style.display) && !el.dataset.fit && !el.closest('button, [role="button"], .MuiInputBase-root, .MuiTabs-root')) {
      marks.push([el, style.flexDirection.startsWith('row') ? 'wrap' : 'column']);
      return;
    }
    // A table straight inside a page box or card: let that box slide
    const table = [...el.children].find((c) => c.tagName === 'TABLE' && c.offsetWidth > el.clientWidth + 1);
    if (table) marks.push([el, 'scroll']);
  });
  marks.forEach(([el, how]) => { el.dataset.fit = how; });
  return marks.length > 0;
};

/** Tables forced into the screen width with many columns: give them room, their box slides */
const widenSqueezedTables = (root) => {
  const marks = [];
  root.querySelectorAll('table:not([data-fit-table])').forEach((table) => {
    if (table.closest(SKIP) || !table.offsetWidth) return;
    const columns = [...(table.rows[0]?.cells || [])].reduce((n, cell) => n + cell.colSpan, 0);
    if (columns >= 4 && table.offsetWidth / columns < MIN_COLUMN) marks.push([table, columns * READABLE_COLUMN]);
  });
  // Long text in a thin column reads as a tall strip: widen that cell
  const cells = [...root.querySelectorAll('td:not([data-fit-cell])')].filter((td) => (
    td.colSpan === 1 && td.offsetWidth && td.offsetWidth < 130 && td.offsetHeight > 110 && td.textContent.length > 60 && !td.closest(SKIP)
  ));
  cells.forEach((td) => { td.dataset.fitCell = ''; });
  marks.forEach(([table, width]) => {
    table.style.setProperty('--fit-table-width', `${width}px`);
    table.dataset.fitTable = '';
  });
};

/** Anything still sticking out of the screen after wrapping: slide it inside its own box */
const fitLeftovers = (root) => {
  const edge = document.documentElement.clientWidth + 1;
  const out = [...root.querySelectorAll('*')].filter((el) => (
    el instanceof HTMLElement && el.offsetWidth > 0 && !el.closest(SKIP) && el.getBoundingClientRect().right > edge
  )).filter((el) => {
    const clip = clippingParent(el, root);
    return !clip.el;
  });
  const marks = new Set();
  out.forEach((el) => {
    const parent = el.parentElement;
    if (!parent || out.includes(parent) || parent === root || parent.matches('main, body, #root')) return;
    marks.add(parent);
  });
  marks.forEach((el) => { el.dataset.fit = 'scroll'; });
};

/** Phones: the app already leaves a margin around the page, so a page's own wide margin only wastes space */
const trimPageMargin = () => {
  if (window.innerWidth >= 600) return;
  [...(document.querySelector('main')?.children || [])].forEach((page) => {
    if (parseFloat(getComputedStyle(page).paddingLeft) > 12 && !page.closest(SKIP)) page.dataset.fitPage = '';
  });
};

const fitPage = () => {
  trimPageMargin();
  const roots = [
    document.querySelector('main') || document.getElementById('root'),
    ...document.querySelectorAll('.MuiDialog-paper')
  ].filter(Boolean);
  roots.forEach((root) => {
    widenSqueezedTables(root);
    let pass = 0;
    while (pass < MAX_PASSES && fitOnce(root)) pass += 1;
    if (root.matches('main, #root')) fitLeftovers(root);
  });
};

const clearMarks = () => document.querySelectorAll('[data-fit], [data-fit-table], [data-fit-cell], [data-fit-page]').forEach((el) => {
  delete el.dataset.fit;
  delete el.dataset.fitTable;
  delete el.dataset.fitCell;
  delete el.dataset.fitPage;
});

const MobileFit = () => {
  useEffect(() => {
    let timer = null;
    let settleTimer = null;
    let width = window.innerWidth;
    const schedule = (delay = 120) => {
      if (window.innerWidth >= FIT_BELOW) return;
      // One more look once the page has settled (fonts, pictures and opening sections change widths late)
      clearTimeout(settleTimer);
      settleTimer = setTimeout(fitPage, 700);
      if (timer) return;
      timer = setTimeout(() => { timer = null; fitPage(); }, delay);
    };
    const onResize = () => {
      if (window.innerWidth === width) return; // phone address bar showing / hiding
      width = window.innerWidth;
      clearMarks(); // turned the tablet or resized: start again for the new width
      schedule();
    };
    const observer = new MutationObserver(() => schedule());
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    window.addEventListener('resize', onResize);
    schedule();
    return () => {
      clearTimeout(timer);
      clearTimeout(settleTimer);
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return <GlobalStyles styles={styles} />;
};

export default MobileFit;
