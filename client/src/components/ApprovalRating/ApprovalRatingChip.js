import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ButtonBase, Tooltip, Typography, Box } from '@mui/material';
import { keyframes } from '@mui/system';
import { Star as StarIcon, StarBorderRounded as StarOutlineIcon, WorkspacePremium } from '@mui/icons-material';
import useApprovalRating from './useApprovalRating';
import { useAuth } from '../../contexts/AuthContext';
import { ratingTone, canOpenRating } from './ratingUtils';

const shine = keyframes`
  0% { transform: translateX(-160%) skewX(-20deg); }
  55%, 100% { transform: translateX(320%) skewX(-20deg); }
`;
const blink = keyframes`
  0%, 45%, 100% { filter: brightness(1); opacity: 1; }
  55%, 85% { filter: brightness(1.35) saturate(1.2); opacity: 0.55; }
`;
const pulse = keyframes`
  0%, 100% { transform: scale(1); opacity: 0.55; }
  50% { transform: scale(1.12); opacity: 0; }
`;

/**
 * Five stars filled exactly to the rating: 2.6 → two full stars and 60% of the third.
 */
export function ExactStars({ value, size = 15, filled = '#fff', empty = 'rgba(255,255,255,0.5)' }) {
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center' }} aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = value == null ? 0 : Math.max(0, Math.min(1, value - i));
        return (
          <Box key={i} sx={{ position: 'relative', width: size, height: size, mr: i < 4 ? '1px' : 0 }}>
            <StarOutlineIcon sx={{ position: 'absolute', inset: 0, fontSize: size, color: empty }} />
            <Box sx={{ position: 'absolute', inset: 0, width: `${fill * 100}%`, overflow: 'hidden' }}>
              <StarIcon sx={{ fontSize: size, color: filled, filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.25))' }} />
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

/**
 * Rating badge pinned in the top bar (right side) for everyone who is rated (Manager and above).
 * Three colours: gold ≥ 4 (Outstanding / Excellent), green ≥ 3 (Very good / Good), red below 3 (Bad / Poor,
 * these blink). Grey = not rated yet. Only super admin, developer and director can click it
 * to open the full page; for everyone else it is display-only.
 */
export default function ApprovalRatingChip() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { loading, data } = useApprovalRating();
  const clickable = canOpenRating(user);
  if (loading || !data || data.eligible !== true) return null;

  const r = data.rating;
  const rating = r?.rating ?? null;
  const tone = ratingTone(rating);
  const actions = r?.actions || 0;
  const onGold = tone.text !== '#fff';
  const warn = rating != null && !!tone.blink;
  const title = rating != null
    ? `Your approval rating: ${rating.toFixed(1)} / 5 — ${tone.label}${r.rank ? ` · Rank #${r.rank} of ${data.ratedCount}` : ''}`
    : `Not rated yet: ${actions} of ${data.minActions} approvals in the last ${data.windowDays} days`;

  return (
    <Tooltip title={title}>
      <Box sx={{ position: 'relative', mx: 1, display: 'inline-flex' }}>
        {/* Bad / Poor: a soft ring pulses around the badge */}
        {warn && (
          <Box sx={{
            position: 'absolute', inset: -3, borderRadius: 26, border: `2px solid ${tone.main}`,
            animation: `${pulse} 1.2s ease-in-out infinite`, pointerEvents: 'none'
          }} />
        )}
        <ButtonBase
          component={clickable ? 'button' : 'div'}
          onClick={clickable ? () => navigate('/profile/approval-rating') : undefined}
          disableRipple={!clickable}
          tabIndex={clickable ? 0 : -1}
          role={clickable ? undefined : 'status'}
          aria-label="My approval rating"
          sx={{
            cursor: clickable ? 'pointer' : 'default',
            ...(warn ? { animation: `${blink} 1.2s ease-in-out infinite` } : {}),
            position: 'relative',
            overflow: 'hidden',
            height: 44,
            pl: 0.5,
            pr: { xs: 1.25, md: 1.75 },
            gap: 1,
            borderRadius: 22,
            color: tone.text,
            background: tone.badge,
            border: '2px solid rgba(255,255,255,0.85)',
            boxShadow: `0 4px 16px ${tone.glow}`,
            transition: 'transform .15s ease, box-shadow .15s ease',
            '&:hover': clickable ? { transform: 'translateY(-1px) scale(1.03)', boxShadow: `0 8px 22px ${tone.glow}` } : {},
            // light sweep every few seconds
            '&::after': rating != null ? {
              content: '""',
              position: 'absolute',
              top: 0,
              bottom: 0,
              width: '35%',
              background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.55), transparent)',
              animation: `${shine} 5s ease-in-out infinite`,
              pointerEvents: 'none'
            } : {}
          }}
        >
          {/* Score disc */}
          <Box sx={{
            width: 34,
            height: 34,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            bgcolor: '#fff',
            color: tone.main,
            boxShadow: `inset 0 0 0 2px ${tone.ring}, 0 2px 6px rgba(0,0,0,0.2)`,
            flexShrink: 0
          }}>
            <Typography sx={{ fontWeight: 900, fontSize: rating != null ? 15 : 11, lineHeight: 1, letterSpacing: -0.3, color: tone.main }}>
              {rating != null ? rating.toFixed(1) : `${actions}/${data.minActions}`}
            </Typography>
          </Box>

          {/* Stars + label */}
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0.35 }}>
            <ExactStars
              value={rating}
              size={17}
              filled={onGold ? '#6B4A00' : '#fff'}
              empty={onGold ? 'rgba(80,55,0,0.35)' : 'rgba(255,255,255,0.5)'}
            />
            <Box sx={{ display: { xs: 'none', md: 'flex' }, alignItems: 'center', gap: 0.4 }}>
              {rating != null && rating >= 4.5 && <WorkspacePremium sx={{ fontSize: 13, color: '#6B4A00' }} />}
              <Typography sx={{
                fontWeight: 800,
                fontSize: 10.5,
                lineHeight: 1,
                letterSpacing: 0.8,
                textTransform: 'uppercase',
                whiteSpace: 'nowrap',
                color: tone.text,
                textShadow: onGold ? 'none' : '0 1px 2px rgba(0,0,0,0.25)'
              }}>
                {tone.label}
              </Typography>
            </Box>
          </Box>
        </ButtonBase>
      </Box>
    </Tooltip>
  );
}
