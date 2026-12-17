import React, { useMemo, useState } from 'react';
import { Autocomplete, TextField, Box, Typography } from '@mui/material';
import { Add as AddIcon } from '@mui/icons-material';

/**
 * Searchable cost center dropdown over a list the page already loaded (Finance or store cost centers).
 * Type any part of the code, name, path, department or description to narrow the list.
 *
 * - `options`: [{ _id, code, name, path?, isActive?, description?, department? }]
 * - `value` / `onChange(id, costCenter)`: the id ('' when none)
 * - `emptyLabel`: text for "no cost center" (e.g. "None", "All cost centers"); shown as the first choice
 * - `extraOptions`: other special choices, e.g. [{ value: 'untagged', label: 'Not tagged only' }]
 * - `onCreateNew` / `createLabel`: adds an "Add new cost center" choice at the top of the list;
 *   picking it closes the list and calls onCreateNew (the page opens its own add dialog)
 */

const CREATE = '__create_new__';
const EMPTY = '__empty__';

const normalize = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ccText = (cc) => (cc.code ? `${cc.code} — ${cc.name || ''}` : (cc.name || ''));

export default function CostCenterPicker({
  options = [],
  value,
  onChange,
  label = 'Cost Center',
  emptyLabel,
  extraOptions = [],
  onCreateNew,
  createLabel = 'Add new cost center',
  required = false,
  error = false,
  helperText,
  disabled = false,
  size = 'small',
  fullWidth = true,
  sx
}) {
  const list = useMemo(() => {
    const special = [
      ...(emptyLabel ? [{ _id: EMPTY, special: true, label: emptyLabel }] : []),
      ...extraOptions.map((x) => ({ _id: x.value, special: true, label: x.label }))
    ];
    const ccs = (options || []).filter(Boolean).map((cc) => ({ ...cc, _id: String(cc._id) }));
    return [...(onCreateNew ? [{ _id: CREATE, special: true, create: true }] : []), ...special, ...ccs];
  }, [options, emptyLabel, extraOptions, onCreateNew]);

  const [open, setOpen] = useState(false);
  const current = String(value || '');
  const selected = useMemo(() => {
    if (!current) return null;
    return list.find((o) => o._id === current) || { _id: current, code: '', name: 'Selected cost center' };
  }, [list, current]);

  const labelOf = (o) => {
    if (!o) return '';
    if (o.create) return '';
    if (o.special) return o.label;
    return `${ccText(o)}${o.isActive === false ? ' (inactive)' : ''}`;
  };

  return (
    <Autocomplete
      fullWidth={fullWidth}
      size={size}
      options={list}
      value={selected}
      disabled={disabled}
      autoHighlight
      openOnFocus
      open={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      isOptionEqualToValue={(o, v) => o._id === v?._id}
      getOptionLabel={labelOf}
      filterOptions={(opts, state) => {
        const q = normalize(state.inputValue);
        // The box shows the picked one's text: list everything until the user types something new
        if (!q || (selected && state.inputValue === labelOf(selected))) return opts;
        return opts.filter((o) => o.create || normalize(
          o.special ? o.label : `${o.code} ${o.name} ${o.path || ''} ${o.department?.name || ''} ${o.description || ''}`
        ).includes(q));
      }}
      noOptionsText="No cost center matches"
      renderOption={(props, o) => {
        if (o.create) {
          return (
            <li {...props} key={CREATE}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'primary.main', fontWeight: 600 }}>
                <AddIcon fontSize="small" /> {createLabel}
              </Box>
            </li>
          );
        }
        if (o.special) {
          return <li {...props} key={o._id}><em>{o.label}</em></li>;
        }
        const sub = [o.path && o.path !== o.name ? o.path : null, o.department?.name].filter(Boolean).join(' · ');
        return (
          <li {...props} key={o._id}>
            <Box>
              <Typography variant="body2" fontWeight={600}>
                {ccText(o)}{o.isActive === false ? ' (inactive)' : ''}
              </Typography>
              {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
            </Box>
          </li>
        );
      }}
      onChange={(_, o) => {
        if (o?.create) {
          // Close the list and leave the box, so it does not pop open again behind the add dialog
          setOpen(false);
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          setTimeout(() => onCreateNew?.(), 0);
          return;
        }
        if (!o || o._id === EMPTY) { onChange?.('', null); return; }
        onChange?.(o._id, o.special ? null : o);
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          required={required}
          error={error}
          helperText={helperText}
          placeholder={emptyLabel || 'Type to search code or name'}
          InputLabelProps={emptyLabel ? { ...params.InputLabelProps, shrink: true } : params.InputLabelProps}
        />
      )}
      sx={sx}
    />
  );
}
