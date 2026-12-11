import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch, TextField, Typography
} from '@mui/material';
import dayjs from 'dayjs';
import api from '../../services/api';

/**
 * Budget approval check for sublet contracts (server: utils/projectBudgetGate).
 * Everyone sees a banner while the check is off. The developer also gets the switch:
 * turn it off while a budget is with the approvers (optionally until a date), and on again any time.
 *
 * compact: banner only (used inside a Sub Project's contracts tab).
 */
export default function BudgetGateBanner({ compact = false, onChange }) {
  const [gate, setGate] = useState(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/project-management/budget-gate');
      setGate(res.data?.data || null);
    } catch {
      setGate(null);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = async (enabled) => {
    setSaving(true);
    setError('');
    try {
      const res = await api.put('/project-management/budget-gate', enabled ? { enabled: true, until: until || null, reason } : { enabled: false });
      setGate(res.data?.data || null);
      setDialogOpen(false);
      onChange?.(res.data?.data);
    } catch (e) {
      setError(e.response?.data?.message || 'Could not change the budget approval check');
    } finally {
      setSaving(false);
    }
  };

  if (!gate) return null;
  const canChange = Boolean(gate.canChange) && !compact;
  if (!gate.active && !canChange) return null;

  const untilText = gate.until ? ` until ${dayjs(gate.until).format('D-MMM-YYYY')}` : '';
  const byText = gate.updatedByName ? ` Turned off by ${gate.updatedByName}${gate.updatedAt ? ` on ${dayjs(gate.updatedAt).format('D-MMM-YYYY')}` : ''}.` : '';

  return (
    <>
      <Alert
        severity={gate.active ? 'warning' : 'info'}
        sx={{ mb: 2, alignItems: 'center' }}
        action={canChange ? (
          <FormControlLabel
            sx={{ mr: 0.5 }}
            control={(
              <Switch
                checked={!gate.active}
                disabled={saving}
                onChange={(e) => {
                  if (e.target.checked) save(false);
                  else { setUntil(''); setReason(''); setError(''); setDialogOpen(true); }
                }}
              />
            )}
            label={<Typography variant="body2" fontWeight={600}>Budget approval check</Typography>}
          />
        ) : null}
      >
        {gate.active ? (
          <>
            <b>Budget approval check is off{untilText}.</b> Sub projects can make sublet contracts while the Main Project budget is still in approval.
            A sub project that already has an approved share still cannot go over it. Such contracts are tagged “Before budget approval”.
            {gate.reason ? ` Reason: ${gate.reason}.` : ''}{byText}
          </>
        ) : (
          <>
            <b>Budget approval check is on.</b> Sublet contracts need the Main Project budget approved and a share for the sub project.
            {gate.expired ? ' (The last switch-off reached its auto-off date.)' : ''}
            {' '}Only you (developer) see this switch.
          </>
        )}
      </Alert>

      <Dialog open={dialogOpen} onClose={() => !saving && setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Turn off the budget approval check</DialogTitle>
        <DialogContent>
          <Stack gap={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Sub projects will be able to make sublet contracts while the Main Project budget is still with the approvers,
              or before the sub project is given a share. Sub projects that have an approved share still cannot go over it.
              Every contract made this way is tagged “Before budget approval”.
            </Typography>
            <TextField
              type="date" size="small" label="Turn back on automatically after (optional)" InputLabelProps={{ shrink: true }}
              value={until} onChange={(e) => setUntil(e.target.value)}
              inputProps={{ min: dayjs().format('YYYY-MM-DD') }}
              helperText="Leave empty to keep it off until you turn it on again"
            />
            <TextField
              size="small" label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Budgets are with the approvers; site work cannot wait"
            />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
          <Box sx={{ flex: 1 }} />
          <Button variant="contained" color="warning" onClick={() => save(true)} disabled={saving}>Turn off check</Button>
        </DialogActions>
      </Dialog>
      {error && !dialogOpen && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
    </>
  );
}
