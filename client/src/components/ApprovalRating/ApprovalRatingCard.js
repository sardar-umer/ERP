import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, Typography, Chip, Button, LinearProgress, Skeleton, Tooltip, Grid
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  TrendingUp, TrendingDown, TrendingFlat, EmojiEvents, ArrowForward, InfoOutlined
} from '@mui/icons-material';
import { AreaChart, Area, ResponsiveContainer, Tooltip as RTooltip, XAxis } from 'recharts';
import useApprovalRating, { isApprover } from './useApprovalRating';
import RatingStars, { RatingRing } from './RatingStars';
import { FACTORS, GOLD, heroGradient, ratingLabel, scoreColor, canOpenRating } from './ratingUtils';
import { useAuth } from '../../contexts/AuthContext';

const monthName = (ym) => {
  const [y, m] = String(ym).split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en', { month: 'short' });
};

export function FactorBar({ factor, data, compact = false }) {
  const theme = useTheme();
  const Icon = factor.icon;
  const score = data?.score ?? 0;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: compact ? 0.6 : 0.9 }}>
      <Box sx={{
        width: compact ? 30 : 36,
        height: compact ? 30 : 36,
        borderRadius: 2,
        display: 'grid',
        placeItems: 'center',
        bgcolor: alpha(factor.color, theme.palette.mode === 'dark' ? 0.22 : 0.12),
        color: factor.color,
        flexShrink: 0
      }}>
        <Icon sx={{ fontSize: compact ? 17 : 20 }} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
            {factor.label}
            <Typography component="span" variant="caption" sx={{ color: 'text.secondary', ml: 0.75 }}>
              {Math.round((data?.weight || 0) * 100)}%
            </Typography>
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 700, color: scoreColor(score) }}>
            {score.toFixed(1)}
          </Typography>
        </Box>
        <LinearProgress
          variant="determinate"
          value={(score / 5) * 100}
          sx={{
            mt: 0.5,
            height: 7,
            borderRadius: 4,
            bgcolor: alpha(theme.palette.text.primary, 0.08),
            '& .MuiLinearProgress-bar': {
              borderRadius: 4,
              background: `linear-gradient(90deg, ${alpha(factor.color, 0.7)}, ${factor.color})`
            }
          }}
        />
        {!compact && (
          <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 0.4 }} noWrap>
            {factor.detail(data || {})}
          </Typography>
        )}
      </Box>
    </Box>
  );
}

export function ChangeChip({ change, onDark = true }) {
  if (change == null) return null;
  const up = change > 0.04;
  const down = change < -0.04;
  const Icon = up ? TrendingUp : down ? TrendingDown : TrendingFlat;
  const label = up ? `+${change.toFixed(1)} vs last month` : down ? `${change.toFixed(1)} vs last month` : 'Same as last month';
  const color = up ? '#69F0AE' : down ? '#FF8A80' : 'rgba(255,255,255,0.85)';
  return (
    <Chip
      size="small"
      icon={<Icon sx={{ color: `${onDark ? color : 'inherit'} !important`, fontSize: 18 }} />}
      label={label}
      sx={onDark
        ? { bgcolor: 'rgba(255,255,255,0.14)', color: '#fff', fontWeight: 600, backdropFilter: 'blur(4px)' }
        : { fontWeight: 600 }}
    />
  );
}

/** The gradient hero: ring with the number, stars, label, rank and change */
export function RatingHero({ data, big = false }) {
  const r = data?.rating;
  const rating = r?.rating ?? null;
  const trend = data?.trend || [];
  const prev = trend.length > 1 ? trend[trend.length - 2]?.rating : null;
  const change = rating != null && prev != null ? Math.round((rating - prev) * 10) / 10 : null;
  const actions = r?.actions || 0;
  const min = data?.minActions || 10;

  return (
    <Box sx={{
      position: 'relative',
      overflow: 'hidden',
      background: heroGradient(rating),
      color: '#fff',
      p: big ? { xs: 3, md: 4 } : 3,
      height: '100%',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center'
    }}>
      {/* soft light blobs */}
      <Box sx={{ position: 'absolute', width: 260, height: 260, borderRadius: '50%', top: -120, right: -80, background: 'radial-gradient(circle, rgba(255,255,255,0.18), transparent 70%)' }} />
      <Box sx={{ position: 'absolute', width: 200, height: 200, borderRadius: '50%', bottom: -110, left: -60, background: `radial-gradient(circle, ${alpha(GOLD, 0.28)}, transparent 70%)` }} />

      <Box sx={{ position: 'relative', display: 'flex', alignItems: 'center', gap: big ? 4 : 2.5, flexWrap: 'wrap' }}>
        <RatingRing value={rating} size={big ? 150 : 112} stroke={big ? 11 : 9}>
          {rating != null ? (
            <>
              <Typography sx={{ fontSize: big ? 46 : 34, fontWeight: 800, lineHeight: 1, letterSpacing: -1 }}>
                {rating.toFixed(1)}
              </Typography>
              <Typography sx={{ fontSize: 12, opacity: 0.75, fontWeight: 600 }}>out of 5</Typography>
            </>
          ) : (
            <>
              <Typography sx={{ fontSize: big ? 34 : 26, fontWeight: 800, lineHeight: 1 }}>{actions}/{min}</Typography>
              <Typography sx={{ fontSize: 11, opacity: 0.75, fontWeight: 600 }}>actions</Typography>
            </>
          )}
        </RatingRing>

        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography sx={{ fontSize: 12, letterSpacing: 2, textTransform: 'uppercase', opacity: 0.8, fontWeight: 700 }}>
            Approval rating
          </Typography>
          <Typography sx={{ fontSize: big ? 30 : 22, fontWeight: 800, mt: 0.25, mb: 0.5 }}>
            {ratingLabel(rating)}
          </Typography>
          <RatingStars value={r?.stars ?? 0} size={big ? 34 : 26} onDark />
          <Box sx={{ display: 'flex', gap: 1, mt: 1.25, flexWrap: 'wrap' }}>
            {r?.rank && (
              <Chip
                size="small"
                icon={<EmojiEvents sx={{ color: `${GOLD} !important`, fontSize: 18 }} />}
                label={`Rank #${r.rank} of ${data.ratedCount}`}
                sx={{ bgcolor: 'rgba(255,255,255,0.14)', color: '#fff', fontWeight: 700, backdropFilter: 'blur(4px)' }}
              />
            )}
            <ChangeChip change={change} />
            {rating == null && (
              <Chip
                size="small"
                label={`${Math.max(0, min - actions)} more action${min - actions === 1 ? '' : 's'} to get rated`}
                sx={{ bgcolor: 'rgba(255,255,255,0.14)', color: '#fff', fontWeight: 600 }}
              />
            )}
          </Box>
          <Typography sx={{ fontSize: 12, opacity: 0.75, mt: 1.25 }}>
            Based on {actions} action{actions === 1 ? '' : 's'} in the last {data?.windowDays || 90} days
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}

export function TrendSpark({ trend, height = 70 }) {
  const theme = useTheme();
  const points = (trend || []).map((t) => ({ month: monthName(t.month), rating: t.rating }));
  if (!points.some((p) => p.rating != null)) return null;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={points} margin={{ top: 6, right: 4, left: 4, bottom: 0 }}>
        <defs>
          <linearGradient id="arSpark" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={GOLD} stopOpacity={0.45} />
            <stop offset="100%" stopColor={GOLD} stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis dataKey="month" tick={{ fontSize: 10, fill: theme.palette.text.secondary }} axisLine={false} tickLine={false} />
        <RTooltip
          formatter={(v) => (v == null ? 'Not rated' : `${v} ★`)}
          contentStyle={{ background: theme.palette.background.paper, border: `1px solid ${theme.palette.divider}`, borderRadius: 8, fontSize: 12 }}
        />
        <Area type="monotone" dataKey="rating" stroke={GOLD} strokeWidth={2.5} fill="url(#arSpark)" connectNulls dot={{ r: 2.5, fill: GOLD }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/**
 * Approval rating card for dashboards / profile. Hidden for people who do not approve anything.
 */
export default function ApprovalRatingCard({ userId, sx }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canOpen = canOpenRating(user);
  const { loading, data } = useApprovalRating(userId);

  if (loading) {
    return <Skeleton variant="rounded" height={230} sx={{ borderRadius: 4, ...sx }} />;
  }
  if (!isApprover(data)) return null;

  const r = data.rating;
  return (
    <Card sx={{
      borderRadius: 4,
      overflow: 'hidden',
      border: `1px solid ${alpha(theme.palette.text.primary, 0.08)}`,
      boxShadow: theme.palette.mode === 'dark' ? '0 8px 30px rgba(0,0,0,0.45)' : '0 10px 30px rgba(40,53,147,0.12)',
      ...sx
    }}>
      <Grid container>
        <Grid item xs={12} lg={5}>
          <RatingHero data={data} />
        </Grid>
        <Grid item xs={12} lg={7}>
          <Box sx={{ p: 2.5, height: '100%', display: 'flex', flexDirection: 'column' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 0.5 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>What makes up your rating</Typography>
              <Tooltip title="Attendance and leaves are never part of this rating. Only working hours count towards approval time.">
                <InfoOutlined sx={{ fontSize: 18, color: 'text.secondary', cursor: 'help' }} />
              </Tooltip>
            </Box>
            {r ? FACTORS.map((f) => (
              <FactorBar key={f.key} factor={f} data={r.factors[f.key]} compact />
            )) : (
              <Typography variant="body2" color="text.secondary" sx={{ my: 2 }}>
                Documents are waiting on you, but you have not acted on any in the last {data.windowDays} days yet.
              </Typography>
            )}
            <Box sx={{ mt: 'auto', pt: 1, display: 'flex', alignItems: 'flex-end', gap: 2 }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <TrendSpark trend={data.trend} height={56} />
              </Box>
              {canOpen && (
              <Button
                variant="contained"
                endIcon={<ArrowForward />}
                onClick={() => navigate(userId ? `/approval-ratings/${userId}` : '/profile/approval-rating')}
                sx={{
                  borderRadius: 3,
                  textTransform: 'none',
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  background: 'linear-gradient(135deg, #283593, #6A1B9A)',
                  boxShadow: '0 6px 16px rgba(106,27,154,0.35)'
                }}
              >
                Full details
              </Button>
              )}
            </Box>
          </Box>
        </Grid>
      </Grid>
    </Card>
  );
}
