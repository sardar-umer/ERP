import React, { useEffect, useMemo, useState } from 'react';
import { Autocomplete, Stack, TextField, Typography } from '@mui/material';
import { getUsersForAssignment } from '../../services/projectManagementService';
import { useAuth } from '../../contexts/AuthContext';

const idOf = (u) => String(u?._id || u?.id || u || '');
const personName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim() || u?.email || '';
const optionLabel = (u) => `${personName(u)}${u?.position ? ` — ${u.position}` : ''}`;

/** The approver can change until they have signed (rejected by a later desk: they already signed) */
export const approverChangeable = (inv) => !inv?.approverApprovedAt
  && (['Draft', undefined, null, ''].includes(inv?.approvalStatus)
    || (inv?.approvalStatus === 'Rejected' && inv?.returnedFromStatus === 'Pending Approver'));

/**
 * One person who approves and signs an IPC before it reaches Pre-Audit. `value` = user id.
 * `recordOnly` = an advance given before Tovus, which ends with the approver.
 * The signed-in user and `initiator` are left out: an initiator can't approve their own IPC.
 */
export default function IpcApproverPicker({ value, onChange, initiator = null, size = 'medium', recordOnly = false }) {
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    getUsersForAssignment()
      .then((res) => { if (live) setUsers(res.data?.data?.users || []); })
      .catch(() => { if (live) setFailed(true); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  const options = useMemo(() => {
    const out = [idOf(user), idOf(initiator)].filter(Boolean);
    return users.filter((u) => !out.includes(idOf(u)))
      .sort((a, b) => personName(a).localeCompare(personName(b)));
  }, [users, user, initiator]);
  const selected = options.find((u) => idOf(u) === idOf(value)) || null;

  let hint = recordOnly
    ? 'e.g. the project manager. They confirm and sign that this advance was given.'
    : 'e.g. the project manager. They approve and sign before the IPC goes to Pre-Audit.';
  if (failed) hint = 'The list of users could not be loaded — close and open this form again';
  else if (selected && !selected.digitalSignature) hint = `${personName(selected)} has no digital signature on their profile yet — they must upload one before they can sign.`;

  return (
    <Autocomplete
      size={size}
      options={options}
      loading={loading}
      value={selected}
      onChange={(_, u) => onChange(u ? idOf(u) : '')}
      isOptionEqualToValue={(a, b) => idOf(a) === idOf(b)}
      getOptionLabel={optionLabel}
      renderOption={(props, u) => (
        <li {...props} key={idOf(u)}>
          <Stack direction="row" justifyContent="space-between" sx={{ width: '100%' }} gap={1}>
            <span>{optionLabel(u)}</span>
            {!u.digitalSignature && <Typography variant="caption" color="warning.main">No signature on profile</Typography>}
          </Stack>
        </li>
      )}
      renderInput={(params) => (
        <TextField {...params} required label="Approver" helperText={hint} error={failed} />
      )}
    />
  );
}
