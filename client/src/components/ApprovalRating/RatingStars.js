import React from 'react';
import { Rating } from '@mui/material';
import { keyframes } from '@mui/system';
import { Star as StarIcon, StarBorderRounded as StarBorderIcon } from '@mui/icons-material';
import { GOLD } from './ratingUtils';

const pop = keyframes`
  0% { transform: scale(0.3) rotate(-30deg); opacity: 0; }
  70% { transform: scale(1.18) rotate(6deg); opacity: 1; }
  100% { transform: scale(1) rotate(0); opacity: 1; }
`;

/** Gold stars to half a star; empty stars follow the surface they sit on (onDark for gradients). */
export default function RatingStars({ value, size = 28, onDark = false, animate = true }) {
  return (
    <Rating
      value={value ?? 0}
      precision={0.5}
      readOnly
      icon={<StarIcon sx={{ fontSize: size, color: GOLD, filter: 'drop-shadow(0 2px 4px rgba(245,179,1,0.45))' }} />}
      emptyIcon={<StarBorderIcon sx={{ fontSize: size, color: onDark ? 'rgba(255,255,255,0.35)' : 'action.disabled' }} />}
      sx={{
        '& .MuiRating-icon': animate ? { animation: `${pop} 0.55s cubic-bezier(.2,.8,.2,1.2) both` } : {},
        ...(animate ? [1, 2, 3, 4, 5].reduce((acc, i) => ({
          ...acc,
          [`& .MuiRating-decimal:nth-of-type(${i}) .MuiRating-icon`]: { animationDelay: `${0.08 * i}s` }
        }), {}) : {})
      }}
    />
  );
}

/** Circular progress ring with the rating in the middle */
export function RatingRing({ value, size = 120, stroke = 9, children }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = value == null ? 0 : Math.max(0, Math.min(1, value / 5));
  const id = React.useId().replace(/:/g, '');
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <defs>
          <linearGradient id={`rg${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFE082" />
            <stop offset="100%" stopColor={GOLD} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={`url(#rg${id})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          style={{ transition: 'stroke-dashoffset 1.1s cubic-bezier(.2,.8,.2,1)' }}
        />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        {children}
      </div>
    </div>
  );
}
