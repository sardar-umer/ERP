import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ButtonBase, Tooltip, Typography } from '@mui/material';
import { Star as StarIcon } from '@mui/icons-material';
import useApprovalRating, { isApprover } from './useApprovalRating';
import { GOLD, ratingLabel } from './ratingUtils';

/** Small gold star chip in the top bar: the user's approval rating, one click to the full page. Approvers only. */
export default function ApprovalRatingChip() {
  const navigate = useNavigate();
  const { loading, data } = useApprovalRating();
  if (loading || !isApprover(data)) return null;

  const r = data.rating;
  const rating = r?.rating;
  const title = rating != null
    ? `Your approval rating: ${rating.toFixed(1)} / 5 (${ratingLabel(rating)})${r.rank ? ` · Rank #${r.rank} of ${data.ratedCount}` : ''}`
    : `Approval rating: ${r?.actions || 0} of ${data.minActions} actions needed to be rated`;

  return (
    <Tooltip title={title}>
      <ButtonBase
        onClick={() => navigate('/profile/approval-rating')}
        aria-label="My approval rating"
        sx={{
          mx: 0.75,
          px: 1.25,
          py: 0.5,
          gap: 0.5,
          borderRadius: 5,
          color: 'inherit',
          border: '1px solid',
          borderColor: 'rgba(245,179,1,0.55)',
          background: 'linear-gradient(135deg, rgba(245,179,1,0.18), rgba(245,179,1,0.05))',
          transition: 'transform .15s ease, box-shadow .15s ease',
          '&:hover': { transform: 'translateY(-1px)', boxShadow: '0 4px 14px rgba(245,179,1,0.35)' }
        }}
      >
        <StarIcon sx={{ color: GOLD, fontSize: 20, filter: 'drop-shadow(0 1px 2px rgba(245,179,1,0.5))' }} />
        <Typography sx={{ fontWeight: 800, fontSize: 14 }}>
          {rating != null ? rating.toFixed(1) : '—'}
        </Typography>
      </ButtonBase>
    </Tooltip>
  );
}
