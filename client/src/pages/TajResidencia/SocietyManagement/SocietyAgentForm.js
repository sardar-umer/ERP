import React, { useState } from 'react';
import { Autocomplete, Grid, TextField } from '@mui/material';
import api from '../../../services/api';
import { FormWindow } from './SocietyCharges';
import { BOOKINGS_URL } from './SocietyPriceList';
import { makeField } from './SocietyWorkParts';

/** New sales agent. onSaved gets { id, name, shortName } */
export default function SocietyAgentForm({ agents, onSaved, onClose }) {
  const [f, setF] = useState({ name: '', mobile: '', commissionPercent: '' });
  const [under, setUnder] = useState(null);
  const field = makeField(f, setF);
  const save = async () => {
    const res = await api.post(`${BOOKINGS_URL}/agents`, { ...f, underId: under?.id ?? null });
    onSaved(res.data.data);
  };
  return (
    <FormWindow title="New agent" button="Add agent" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('name', 'Agent name', { sm: 12, required: true, autoFocus: true, inputProps: { maxLength: 100 } })}
        {field('mobile', 'Mobile', { inputProps: { maxLength: 20 } })}
        {field('commissionPercent', 'Commission (%)', { type: 'number', inputProps: { min: 0, max: 100, step: 'any' } })}
        <Grid item xs={12}>
          <Autocomplete size="small" options={agents.filter((a) => !a.inactive)} value={under} onChange={(_, a) => setUnder(a)} getOptionLabel={(a) => a.name}
            isOptionEqualToValue={(a, b) => a.id === b.id} renderOption={(props, a) => <li {...props} key={a.id}>{a.name}</li>}
            renderInput={(params) => <TextField {...params} label="Works under" helperText="Only if this agent works for another agent or team" />} />
        </Grid>
      </Grid>
    </FormWindow>
  );
}
