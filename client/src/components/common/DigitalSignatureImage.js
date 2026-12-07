import React from 'react';
import { Box, Typography } from '@mui/material';
import { getImageUrl } from '../../utils/imageService';

/**
 * Renders a user's uploaded profile digital signature image when `digitalSignature` path is set.
 * @param {string|{ digitalSignature?: string }} userOrPath — User object or raw `/uploads/...` path
 */
export function DigitalSignatureImage({ userOrPath, alt = 'Signature', sx = {} }) {
  const path = typeof userOrPath === 'string' ? userOrPath : userOrPath?.digitalSignature;
  if (!path || !String(path).trim()) return null;
  return (
    <Box
      component="img"
      src={getImageUrl(path)}
      alt={alt}
      sx={{
        maxHeight: 140,
        maxWidth: 380,
        objectFit: 'contain',
        objectPosition: 'left bottom',
        // Keep signatures clearly visible without making them overly bold.
        filter: 'grayscale(1) contrast(2.7) brightness(0.62) drop-shadow(0 0 0.35px rgba(0,0,0,0.75))',
        display: 'block',
        mx: 'auto',
        // Screen-only filter; some engines omit or flatten filtered images on paper.
        '@media print': {
          maxHeight: 96,
          maxWidth: 280,
          filter: 'none',
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact'
        },
        ...sx
      }}
    />
  );
}

function personLabel(user) {
  if (!user) return '';
  const n = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return n || user.email || '';
}

const looksLikeImagePath = (v) => /^\/?uploads\/|\.(png|jpe?g|gif|webp|svg)$/i.test(String(v || '').trim());

/**
 * Purchase order print / view: on-file signatures of Pre-Audit and the CEO.
 * The CEO signs only by approving — a PO the CEO returned or rejected shows no CEO signature.
 */
export function ProcurementDigitalSignaturesRow({ purchaseOrder }) {
  const po = purchaseOrder || {};
  const ceoSigned = Boolean(po.ceoApprovedAt || po.ceoApprovedBy);
  const ceoSaved = ceoSigned ? String(po.ceoDigitalSignature || '').trim() : '';
  const slots = [
    { label: 'Pre-Audit', user: po.auditApprovedBy, date: po.auditApprovedAt, image: po.auditApprovedBy?.digitalSignature },
    ceoSigned && {
      label: 'CEO',
      user: po.ceoApprovedBy,
      date: po.ceoApprovedAt,
      // Profile signature, else the one saved with the approval (an image path, or a typed name)
      image: po.ceoApprovedBy?.digitalSignature || (looksLikeImagePath(ceoSaved) ? ceoSaved : ''),
      typed: !po.ceoApprovedBy?.digitalSignature && ceoSaved && !looksLikeImagePath(ceoSaved) ? ceoSaved : ''
    }
  ].filter((slot) => slot && (slot.image || slot.typed));
  if (!slots.length) return null;

  return (
    <Box
      sx={{
        mt: 2,
        pt: 2,
        borderTop: '1px dashed',
        borderColor: 'divider',
        '@media print': { mt: 1.5, pt: 1.5, pageBreakInside: 'avoid' }
      }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5, fontWeight: 600 }}>
        Electronic signatures (on file)
      </Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 220px))', gap: 3 }}>
        {slots.map((s) => (
          <Box key={s.label} sx={{ textAlign: 'center' }}>
            <Box sx={{ height: 64, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', overflow: 'hidden' }}>
              {s.image ? (
                <DigitalSignatureImage
                  userOrPath={s.image}
                  alt={`${s.label} signature`}
                  sx={{ maxHeight: 60, maxWidth: '100%', objectPosition: 'center bottom', '@media print': { maxHeight: 52, maxWidth: '100%' } }}
                />
              ) : (
                <Typography variant="body1" sx={{ fontStyle: 'italic', fontFamily: 'cursive' }}>{s.typed}</Typography>
              )}
            </Box>
            <Box sx={{ borderTop: '1px solid', borderColor: 'text.secondary', mt: 0.5, pt: 0.5 }}>
              <Typography variant="caption" display="block" sx={{ fontWeight: 700 }}>
                {s.label}
              </Typography>
              {s.user ? (
                <Typography variant="caption" color="text.secondary" display="block">
                  {personLabel(s.user)}
                </Typography>
              ) : null}
              {s.date ? (
                <Typography variant="caption" color="text.secondary" display="block">
                  {new Date(s.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                </Typography>
              ) : null}
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
