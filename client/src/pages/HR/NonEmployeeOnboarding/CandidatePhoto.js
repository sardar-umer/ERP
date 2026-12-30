import React from 'react';
import { Avatar, Box } from '@mui/material';
import { getImageUrl } from '../../../utils/imageService';
import { getNewHiringPhoto } from '../../../utils/newHiringEmployees';

/** Candidate's photo (click to open it full size); a plain person icon when there is none. */
const CandidatePhoto = ({ employee, src, size = 48, sx }) => {
  const url = src || getImageUrl(getNewHiringPhoto(employee));
  const name = employee?.name || [employee?.firstName, employee?.lastName].filter(Boolean).join(' ').trim();
  const avatar = (
    <Avatar
      variant="rounded"
      src={url || undefined}
      alt={name ? `Photo of ${name}` : 'Candidate photo'}
      sx={{ width: size, height: size * 1.2, mx: 'auto', ...sx }}
    />
  );
  if (!url) return avatar;
  return (
    <Box
      component="a"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title="Open photo"
      onClick={(e) => e.stopPropagation()}
      sx={{ display: 'inline-block' }}
    >
      {avatar}
    </Box>
  );
};

export default CandidatePhoto;
