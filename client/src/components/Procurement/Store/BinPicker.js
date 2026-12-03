import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Autocomplete, TextField, Stack, Typography } from '@mui/material';
import storeService from '../../../services/storeService';

/**
 * BinPicker — one searchable field for a Location Master bin of a store.
 *
 * Props:
 *  - storeId            store whose bins are listed
 *  - value              selected bin id ('' / null = none; NO_BIN when allowNoBin and "No bin" is picked)
 *  - onChange(id, opt)  id is '' when cleared
 *  - itemId, projectId  with showStock: show each bin's quantity of the item, holding bins first
 *  - showStock          (issuing / moving out)
 *  - allowNoBin         add a "No bin" option (moving stock that is not in a bin yet)
 *  - autoSuggest        when empty and itemId given: fill the item's default bin (else the bin holding most)
 *  - onBinsLoaded(n)    told how many bins the store has (0 = store not set up with Location Master)
 *  - label, size, disabled, required, helperText
 */
export const NO_BIN = '__no_bin__';

const TTL = 60 * 1000;
const cache = new Map();
const cached = (key, load) => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.promise;
  const promise = load().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { at: Date.now(), promise });
  return promise;
};

/** Forget cached bin quantities (call after saving a GRN / SIN / transfer / move) */
export const clearBinStockCache = () => {
  [...cache.keys()].filter((k) => k.startsWith('bins:') || k.startsWith('suggest:')).forEach((k) => cache.delete(k));
};

/** Load (cached) the pickable bins of a store: active locations with no active location under them */
export const loadStoreBins = (storeId) => cached(`locs:${storeId}`, () => storeService.getStoreLocations(storeId))
  .then((r) => {
    const rows = r?.data || [];
    const byId = new Map(rows.map((x) => [String(x._id), x]));
    const parents = new Set(rows.map((x) => (x.parent ? String(x.parent) : null)).filter(Boolean));
    return rows
      .filter((x) => !parents.has(String(x._id)))
      .map((x) => {
        const path = (x.ancestors || []).map((a) => byId.get(String(a))).filter(Boolean).map((a) => a.name || a.code);
        if (x.name) path.push(x.name);
        return { id: String(x._id), code: x.code, path: path.join(' › ') };
      })
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  });

const BinPicker = ({
  storeId,
  value,
  onChange,
  itemId,
  projectId,
  showStock = false,
  allowNoBin = false,
  autoSuggest = false,
  onBinsLoaded,
  label = 'Bin',
  size = 'small',
  disabled = false,
  required = false,
  helperText
}) => {
  const [bins, setBins] = useState([]);
  const [itemBins, setItemBins] = useState(null);
  const [suggested, setSuggested] = useState('');
  const suggestedFor = useRef('');

  useEffect(() => {
    if (!storeId) { setBins([]); onBinsLoaded && onBinsLoaded(0); return; }
    let alive = true;
    loadStoreBins(storeId)
      .then((list) => { if (alive) { setBins(list); onBinsLoaded && onBinsLoaded(list.length); } })
      .catch(() => { if (alive) { setBins([]); onBinsLoaded && onBinsLoaded(0); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId]);

  useEffect(() => {
    if (!(showStock || allowNoBin) || !storeId || !itemId) { setItemBins(null); return; }
    let alive = true;
    cached(`bins:${storeId}:${itemId}:${projectId || ''}`, () => storeService.getItemBins(storeId, itemId, projectId))
      .then((r) => { if (alive) setItemBins(r?.data || null); })
      .catch(() => { if (alive) setItemBins(null); });
    return () => { alive = false; };
  }, [showStock, allowNoBin, storeId, itemId, projectId]);

  // Suggest once per item when nothing is chosen yet
  useEffect(() => {
    const key = `${storeId}:${itemId}`;
    if (!autoSuggest || !storeId || !itemId || value || !bins.length || suggestedFor.current === key) return;
    suggestedFor.current = key;
    cached(`suggest:${key}`, () => storeService.suggestBin(storeId, itemId))
      .then((r) => {
        const s = r?.data;
        if (s?.location && !value) {
          setSuggested(s.reason === 'default' ? 'Default bin' : 'Suggested — already holds this item');
          onChange && onChange(String(s.location), bins.find((b) => b.id === String(s.location)) || null);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSuggest, storeId, itemId, value, bins]);

  const options = useMemo(() => {
    const qty = new Map((itemBins?.bins || []).map((b) => [String(b.location), b.quantity]));
    let list = bins.map((b) => ({ ...b, qty: qty.get(b.id) || 0 }));
    if (showStock && itemBins) {
      list = list.sort((a, b) => (b.qty > 0) - (a.qty > 0) || a.code.localeCompare(b.code, undefined, { numeric: true }));
    }
    if (allowNoBin) list = [{ id: NO_BIN, code: 'No bin', path: 'Stock not in any bin yet', qty: itemBins?.noBin || 0 }, ...list];
    return list;
  }, [bins, itemBins, showStock, allowNoBin]);

  const selected = options.find((o) => o.id === String(value || '')) || null;
  const showQty = !!itemBins && (showStock || allowNoBin);

  return (
    <Autocomplete
      size={size}
      options={options}
      value={selected}
      disabled={disabled || !storeId}
      onChange={(_, opt) => { setSuggested(''); onChange && onChange(opt ? opt.id : '', opt); }}
      getOptionLabel={(o) => o.code}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      filterOptions={(opts, { inputValue }) => {
        const q = inputValue.trim().toLowerCase();
        const list = q ? opts.filter((o) => o.code.toLowerCase().includes(q) || o.path.toLowerCase().includes(q)) : opts;
        return list.slice(0, 200);
      }}
      renderOption={(props, o) => (
        <li {...props} key={o.id}>
          <Stack sx={{ width: '100%' }}>
            <Typography variant="body2" fontWeight={600}>
              {o.code}{showQty ? ` · ${o.qty || 0}${o.id === NO_BIN ? '' : ' in bin'}` : ''}
            </Typography>
            {o.path && <Typography variant="caption" color="text.secondary">{o.path}</Typography>}
          </Stack>
        </li>
      )}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          required={required}
          placeholder="Type code or name"
          helperText={helperText || suggested || (showStock && itemBins ? `In bins ${itemBins.inBins} · No bin ${itemBins.noBin}` : undefined)}
        />
      )}
    />
  );
};

export default BinPicker;
