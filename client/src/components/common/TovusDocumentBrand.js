import React, { useEffect, useRef } from 'react';
import { Box, GlobalStyles, Typography } from '@mui/material';
import { fitTovusContent, resetTovusFit } from '../../utils/tovusPrintBrand';
import dayjs from 'dayjs';

/**
 * Tovus ERP branding for printable documents (indent, PO, GRN, bills, …) — the on-screen version of
 * the slim header / one-line footer that utils/tovusPrintBrand prints on every page.
 *
 *  <TovusDocHeader title="Purchase Request Form" docNumber="IND-…" companyName="…" />
 *  …document body…
 *  <TovusDocFooter company={companyDoc} docRef="IND-…" />
 *
 * Colours are forced to print (print-color-adjust: exact) so the brand shows on paper / PDF.
 */

export const TOVUS_NAVY = '#10546c';
export const TOVUS_ORANGE = '#da6c20';
export const TOVUS_WEBSITE = 'www.tovus.net';
export const TOVUS_OWNER_TAGLINE = 'A Product of Sardar Group of Companies';
export const TOVUS_LOGO_SRC = `${process.env.PUBLIC_URL || ''}/images/tovus-erp-logo.png`;

const printExact = {
  WebkitPrintColorAdjust: 'exact',
  printColorAdjust: 'exact'
};

/** "TOVUS ERP" wordmark in brand colours. */
export const TovusWordmark = ({ fontSize = '0.95rem' }) => (
  <Typography component="span" sx={{ fontWeight: 800, letterSpacing: 0.6, fontSize, lineHeight: 1.2, ...printExact }}>
    <Box component="span" sx={{ color: TOVUS_NAVY }}>TOVUS</Box>{' '}
    <Box component="span" sx={{ color: TOVUS_ORANGE }}>ERP</Box>
  </Typography>
);

/**
 * Slim document header (same look as the printed Tovus header): small logo left, document title,
 * number and issuing company right, thin navy rule with an orange end.
 */
export const TovusDocHeader = ({ title, docNumber, companyName, sx = {} }) => (
  <Box className="tv-doc-header" sx={{ mb: 2.5, '@media print': { mb: 2 }, ...printExact, ...sx }}>
    <Box sx={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 2, pb: 0.75 }}>
      <Box
        component="img"
        src={TOVUS_LOGO_SRC}
        alt="Tovus ERP"
        sx={{ height: { xs: 26, sm: 30 }, width: 'auto', display: 'block', '@media print': { height: 26 } }}
      />
      <Box sx={{ textAlign: 'right', minWidth: 0 }}>
        <Typography component="div" sx={{ fontWeight: 700, color: TOVUS_NAVY, fontSize: { xs: '1rem', sm: '1.1rem' }, lineHeight: 1.2, '@media print': { fontSize: '14px' } }}>
          {title}
        </Typography>
        {docNumber && (
          <Typography component="div" sx={{ fontSize: '0.75rem', color: '#555', lineHeight: 1.35 }}>{docNumber}</Typography>
        )}
        {companyName && (
          <Typography component="div" sx={{ fontSize: '0.72rem', color: '#555', lineHeight: 1.35 }}>{companyName}</Typography>
        )}
      </Box>
    </Box>
    <Box sx={{ display: 'flex', height: '1.5px' }}>
      <Box sx={{ flex: '1 1 auto', bgcolor: TOVUS_NAVY }} />
      <Box sx={{ flex: '0 0 18%', bgcolor: TOVUS_ORANGE }} />
    </Box>
  </Box>
);

/**
 * One-line document footer (same look as the printed Tovus footer): TOVUS ERP · system-generated ·
 * number · printed date, the issuing company on a second line, www.tovus.net on the right.
 * `company` is the populated company document (name, contactInfo { address, phone, email }).
 */
export const TovusDocFooter = ({ company, docRef, pinToPageBottom = false, sx = {} }) => {
  const printedAt = dayjs().format('DD/MM/YYYY hh:mm A');
  const contact = company?.contactInfo || {};
  const companyLine = [company?.name, contact.address, contact.phone, contact.email].filter(Boolean).join('  ·  ');
  const line = { fontSize: '0.68rem', color: '#6b7280', lineHeight: 1.45, '@media print': { fontSize: '8.5px' } };
  return (
    <Box
      className="tv-doc-footer"
      sx={{
        // on screen: pushed to the bottom of the A4 sheet (parent must be a flex column)
        mt: pinToPageBottom ? 'auto' : 3,
        pt: pinToPageBottom ? 3 : 0,
        '@media print': pinToPageBottom
          ? { position: 'fixed', left: 0, right: 0, bottom: 0, mt: 0, pt: 0, px: '12mm', pb: '2mm', bgcolor: '#fff' }
          : { mt: 2 },
        breakInside: 'avoid',
        pageBreakInside: 'avoid',
        ...printExact,
        ...sx
      }}
    >
      <Box sx={{ height: '1px', bgcolor: '#d0d5dd', mb: 0.5 }} />
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="div" sx={line}>
            <TovusWordmark fontSize="inherit" />
            {'  ·  System-generated document'}{docRef ? `  ·  ${docRef}` : ''}{`  ·  Printed ${printedAt}`}
          </Typography>
          {companyLine && <Typography component="div" sx={line}>{companyLine}</Typography>}
        </Box>
        <Typography component="div" sx={{ ...line, fontWeight: 700, color: TOVUS_NAVY, whiteSpace: 'nowrap' }}>
          {TOVUS_WEBSITE}
        </Typography>
      </Box>
    </Box>
  );
};

/**
 * Aligned "Label: value" details grid used under the header of every document
 * (same plain style the user approved on the Indent print). 3 columns on screen ≥ sm and in print.
 *   fields: [{ label, value, upper?, full? (whole row), span? (columns) }]
 * Empty values show `blank` (default '___________').
 */
export const TovusDocDetails = ({ fields = [], columns = 3, blank = '___________', sx = {} }) => (
  <Box
    sx={{
      mt: 2.5,
      mb: 3,
      fontSize: '0.9rem',
      lineHeight: 1.8,
      display: 'grid',
      gridTemplateColumns: { xs: '1fr', sm: `repeat(${columns}, 1fr)` },
      columnGap: 3,
      rowGap: 0.25,
      '@media print': { gridTemplateColumns: `repeat(${columns}, 1fr)`, mt: 2 },
      ...sx
    }}
  >
    {fields.filter(Boolean).map((f) => (
      <Box
        key={f.label}
        sx={{
          gridColumn: f.full ? '1 / -1' : f.span ? { xs: 'auto', sm: `span ${f.span}` } : 'auto',
          ...(f.span && !f.full && { '@media print': { gridColumn: `span ${f.span}` } }),
          minWidth: 0
        }}
      >
        <Typography component="span" fontWeight={600} sx={{ fontSize: 'inherit' }}>{f.label}:</Typography>
        <Typography
          component="span"
          sx={{ ml: 1, fontSize: 'inherit', textTransform: f.upper ? 'uppercase' : 'none', whiteSpace: f.full ? 'pre-wrap' : 'normal' }}
        >
          {f.value === 0 ? '0' : f.value || blank}
        </Typography>
      </Box>
    ))}
  </Box>
);

/**
 * Reusable branded print document (React). Wrap any document body with it:
 *
 *   <TovusPrintDocument title="Purchase Order" docRef={po.poNumber} company={po.company}>
 *     …existing document body (remove its old logo / company / title heading)…
 *   </TovusPrintDocument>
 *
 * It adds the slim Tovus header and footer. The page's Print button should print the body with
 * printTovusElement('.tovus-print-body', { title, docRef, company }) (same print as every document);
 * the browser's own print (Ctrl+P) of the page also works:
 *  - A4 portrait (or `pageSize="A4 landscape"`), @page margin 0 (no browser date/title/URL)
 *  - white page, footer pinned to the bottom edge of every sheet
 *  - a page frame that keeps top / footer space on every page, so nothing is ever cut off
 *  - auto-fit to ONE page just before printing (compact spacing, then the largest zoom that fits),
 *    undone after printing so the screen view is unchanged
 * `fit={false}` turns the auto-fit off (e.g. long reports that should flow over several pages).
 * `footerSpaceMm` must cover the footer height (taller company address → raise it).
 */
const FOOTER_SPACE_MM = 14;

export const TovusPrintDocument = ({
  title,
  docRef,
  company,
  pageSize = 'A4',
  fit = true,
  footerSpaceMm = FOOTER_SPACE_MM,
  sideMm = 12,
  sx = {},
  children
}) => {
  const fitRef = useRef(null);
  const portrait = !/landscape/i.test(pageSize);

  useEffect(() => {
    if (!fit) return undefined;
    const before = () => {
      // the app shell adds ~4mm side padding in print (print.css main.app-main-print)
      fitTovusContent(fitRef.current, {
        pageWidthMm: portrait ? 210 : 297,
        pageHeightMm: portrait ? 297 : 210,
        sideMm: sideMm + 5,
        topMm: 7,
        bottomMm: footerSpaceMm
      });
    };
    const after = () => resetTovusFit(fitRef.current);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [fit, portrait, footerSpaceMm, sideMm]);

  return (
    <Box
      className="tovus-print-doc"
      sx={{
        bgcolor: '#fff',
        color: '#111',
        maxWidth: portrait ? '210mm' : '297mm',
        width: '100%',
        minHeight: { xs: 'auto', sm: portrait ? '297mm' : '210mm' },
        mx: 'auto',
        p: { xs: 2, sm: 4 },
        display: 'flex',
        flexDirection: 'column',
        boxShadow: { sm: '0 1px 4px rgba(0,0,0,0.15)' },
        '@media print': { boxShadow: 'none', p: `0 ${sideMm}mm`, maxWidth: '100%', minHeight: 'auto', display: 'block' },
        ...sx
      }}
    >
      <GlobalStyles
        styles={{
          '@media print': {
            '@page': { size: pageSize, margin: 0 },
            'html, body, #root, #root *:has(.tovus-print-doc)': {
              background: '#fff !important',
              backgroundColor: '#fff !important'
            },
            body: { WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' },
            '.tovus-print-doc table.tv-page': { width: '100%', borderCollapse: 'collapse' },
            '.tovus-print-doc table.tv-page > thead > tr > td, .tovus-print-doc table.tv-page > tbody > tr > td, .tovus-print-doc table.tv-page > tfoot > tr > td':
              { border: '0 !important', padding: '0 !important', background: 'none !important' },
            '.tovus-print-doc .tv-sp-top': { display: 'block !important', height: '7mm' },
            '.tovus-print-doc .tv-sp-bot': { display: 'block !important', height: `${footerSpaceMm}mm` }
          },
          '.tv-fit.tv-dense th, .tv-fit.tv-dense td': { padding: '3px 5px !important', lineHeight: '1.25 !important' },
          '.tv-fit.tv-dense .MuiTableCell-root': { padding: '3px 5px !important' }
        }}
      />
      {/* page frame: thead/tfoot spacers repeat on every printed page (hidden on screen) */}
      <table className="tv-page" style={{ width: '100%', borderCollapse: 'collapse', flex: '1 0 auto' }}>
        <thead>
          <tr>
            <td style={{ padding: 0, border: 0 }}>
              <div className="tv-sp-top" style={{ display: 'none' }} />
            </td>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style={{ padding: 0, border: 0, verticalAlign: 'top' }}>
              <div className="tv-fit" ref={fitRef}>
                <TovusDocHeader title={title} docNumber={docRef} />
                <div className="tovus-print-body">{children}</div>
              </div>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <td style={{ padding: 0, border: 0 }}>
              <div className="tv-sp-bot" style={{ display: 'none' }} />
            </td>
          </tr>
        </tfoot>
      </table>
      <TovusDocFooter company={company} docRef={docRef} pinToPageBottom />
    </Box>
  );
};

export default TovusDocFooter;
