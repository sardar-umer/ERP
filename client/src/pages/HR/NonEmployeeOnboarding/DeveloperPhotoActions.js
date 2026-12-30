import React, { useRef, useState } from 'react';
import { Box, Button } from '@mui/material';
import toast from 'react-hot-toast';
import nonEmployeeService from '../../../services/nonEmployeeService';
import { getNewHiringPhoto } from '../../../utils/newHiringEmployees';

/** Developer only: change or remove a candidate's photo at any stage, even after approval. */
const DeveloperPhotoActions = ({ recordId, index, employee, onSaved }) => {
  const inputRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const hasPhoto = Boolean(getNewHiringPhoto(employee));

  const save = async (file) => {
    setSaving(true);
    try {
      const res = await nonEmployeeService.setCandidatePhoto(recordId, index, file);
      onSaved(res.data.data);
      toast.success(file ? 'Photo saved' : 'Photo removed');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to save the photo');
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    if (window.confirm(`Remove the photo of ${employee?.name || 'this candidate'}?`)) save(null);
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', mt: 0.5 }}>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept="image/jpeg,image/png,image/webp"
        aria-label={`New photo of candidate ${index + 1}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) save(file);
        }}
      />
      <Button size="small" disabled={saving} onClick={() => inputRef.current?.click()} sx={{ minWidth: 0, py: 0 }}>
        {hasPhoto ? 'Change' : 'Add photo'}
      </Button>
      {hasPhoto && (
        <Button size="small" color="error" disabled={saving} onClick={remove} sx={{ minWidth: 0, py: 0 }}>
          Remove
        </Button>
      )}
    </Box>
  );
};

export default DeveloperPhotoActions;
