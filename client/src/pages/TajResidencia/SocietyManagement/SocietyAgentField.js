import React, { useEffect, useMemo, useState } from 'react';
import { Autocomplete, Box, TextField, createFilterOptions } from '@mui/material';
import { PersonAddAlt as NewIcon } from '@mui/icons-material';
import api from '../../../services/api';
import SocietyAgentForm from './SocietyAgentForm';
import { BOOKINGS_URL } from './SocietyPriceList';

// One list for every agent dropdown on the page, so an agent added in one is in all of them at once
const EMPTY = { agents: [], canAdd: false, failed: false };
let known = EMPTY;
let loading = null;
const listeners = new Set();
const tell = (next) => { known = next; listeners.forEach((f) => f(next)); };
const load = () => {
  if (!loading) {
    loading = api.get(`${BOOKINGS_URL}/agents`).then((res) => tell({ ...res.data.data, failed: false })).catch(() => tell({ ...known, failed: true })).finally(() => { loading = null; });
  }
};
const useAgents = () => {
  const [state, setState] = useState(known);
  useEffect(() => {
    listeners.add(setState);
    load();
    return () => { listeners.delete(setState); };
  }, []);
  return state;
};

const matching = createFilterOptions({ stringify: (a) => a.name });

/**
 * The agent dropdown of Society Management: all agents, searchable, with "New agent" on top.
 * value: the agent's id, or its name with `byName` (searches and papers keep the name); onChange gets the same and the agent, '' when emptied.
 * names: names used on records, which may not be agents any more; first: a choice of its own on top, { id, name };
 * current: name of the chosen agent when it is not on the list; stay: a new agent is only added, not chosen; noNew: without "New agent".
 */
export default function SocietyAgentField({ value, onChange, byName, names, first, current, stay, noNew, label = 'Agent', ...props }) {
  const { agents, canAdd, failed } = useAgents();
  const [adding, setAdding] = useState(null); // what was typed when "New agent" was chosen
  const idOf = (a) => (byName ? a.name : a.id);

  const options = useMemo(() => {
    const list = [...(first ? [first] : []), ...agents];
    if (names?.length) {
      const byKey = new Map(list.map((a) => [a.name.toLowerCase(), a]));
      // The spelling on the records wins: they are searched by it
      names.filter(Boolean).forEach((name) => byKey.set(name.toLowerCase(), { ...(byKey.get(name.toLowerCase()) || { id: `name-${name}` }), name }));
      list.splice(0, list.length, ...[...byKey.values()].sort((a, b) => Boolean(a.inactive) - Boolean(b.inactive) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })));
    }
    return list;
  }, [agents, names, first]);

  const empty = value === '' || value === null || value === undefined;
  const chosen = empty ? null : options.find((a) => idOf(a) === value) || { id: value, name: byName ? value : current || '' };
  const all = chosen && !options.includes(chosen) ? [chosen, ...options] : options;

  const added = (agent) => {
    tell({ ...known, agents: [...known.agents, agent].sort((a, b) => Boolean(a.inactive) - Boolean(b.inactive) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })) });
    setAdding(null);
    if (!stay) onChange(idOf(agent), agent);
  };

  return (
    <>
      <Autocomplete fullWidth size="small" options={all} value={chosen} getOptionLabel={(a) => (a.isNew ? '' : `${a.name}${a.inactive ? ' (inactive)' : ''}`)} isOptionEqualToValue={(a, b) => a.id === b.id}
        filterOptions={(list, state) => [...(canAdd && !noNew ? [{ id: 'new-agent', isNew: true, typed: state.inputValue.trim() }] : []), ...matching(list, state)]}
        onChange={(_, a) => (a?.isNew ? setAdding(a.typed) : onChange(a ? idOf(a) : '', a))}
        renderOption={(li, a) => (a.isNew ? (
          <Box component="li" {...li} key={a.id} sx={{ position: 'sticky', top: -8, zIndex: 1, gap: 1, color: 'primary.main', fontWeight: 600, borderBottom: 1, borderColor: 'divider', '&&, &&.Mui-focused': { bgcolor: 'background.paper' }, '&&.Mui-focused': { textDecoration: 'underline' } }}>
            <NewIcon fontSize="small" />New agent{a.typed ? ` “${a.typed}”` : ''}
          </Box>
        ) : <li {...li} key={a.id}>{a.name}{a.inactive ? ' (inactive)' : ''}</li>)}
        noOptionsText={failed ? 'The agents could not be loaded' : 'No such agent'}
        renderInput={(params) => <TextField {...params} label={label} {...props} {...(props.placeholder ? { InputLabelProps: { ...params.InputLabelProps, shrink: true } } : {})} />} />
      {adding !== null ? <SocietyAgentForm name={adding} onSaved={added} onClose={() => setAdding(null)} /> : null}
    </>
  );
}
