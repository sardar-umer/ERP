import React, { useState } from 'react';
import { Grid } from '@mui/material';
import api from '../../../services/api';
import SocietyAgentField from './SocietyAgentField';
import { FormWindow } from './SocietyCharges';
import { BOOKINGS_URL } from './SocietyPriceList';
import { makeField } from './SocietyWorkParts';

/** New sales agent. onSaved gets { id, name, shortName } */
export default function SocietyAgentForm({ name = '', onSaved, onClose }) {
  const [f, setF] = useState({ name, mobile: '', commissionPercent: '', underId: '' });
  const field = makeField(f, setF);
  const save = async () => {
    const res = await api.post(`${BOOKINGS_URL}/agents`, f);
    onSaved(res.data.data);
  };
  return (
    <FormWindow title="New agent" button="Add agent" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('name', 'Agent name', { sm: 12, required: true, autoFocus: true, inputProps: { maxLength: 100 } })}
        {field('mobile', 'Mobile', { inputProps: { maxLength: 20 } })}
        {field('commissionPercent', 'Commission (%)', { type: 'number', inputProps: { min: 0, max: 100, step: 'any' } })}
        <Grid item xs={12}>
          <SocietyAgentField noNew label="Works under" value={f.underId} onChange={(underId) => setF((v) => ({ ...v, underId }))} helperText="Only if this agent works for another agent or team" />
        </Grid>
      </Grid>
    </FormWindow>
  );
}
