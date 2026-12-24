import React, { useEffect, useState } from 'react';
import { Autocomplete, TextField } from '@mui/material';
import api from '../../services/api';

/** Choose a Tovus user by typing a name. value = { _id, name } or null */
export default function AuditPersonPicker({ label, value, onChange, size = 'small' }) {
  const [typed, setTyped] = useState('');
  const [people, setPeople] = useState([]);
  useEffect(() => {
    if (typed.trim().length < 2) return undefined;
    let here = true;
    const t = setTimeout(() => { api.get('/audit/options/people', { params: { search: typed } }).then((res) => { if (here) setPeople(res.data.data); }).catch(() => {}); }, 300);
    return () => { here = false; clearTimeout(t); };
  }, [typed]);
  return (
    <Autocomplete size={size} options={people} value={value} filterOptions={(x) => x} onChange={(_, v) => onChange(v)} onInputChange={(_, v) => setTyped(v)} getOptionLabel={(o) => o.name || ''}
      isOptionEqualToValue={(a, b) => a._id === b._id} noOptionsText={typed.trim().length < 2 ? 'Type a name' : 'Nobody found'} renderInput={(p) => <TextField {...p} required label={label} />}
      renderOption={(p, o) => <li {...p} key={o._id}>{o.name}{o.job ? ` · ${o.job}` : ''}</li>} />
  );
}
