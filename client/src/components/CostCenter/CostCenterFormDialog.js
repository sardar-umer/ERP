import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, MenuItem, TextField, Typography
} from '@mui/material';
import api from '../../services/api';

/**
 * Procurement → Store → Cost Center create / edit form, shared by the Cost Centers page and by any screen whose
 * cost center dropdown offers "Add new cost center" (it is always created in Procurement; Finance copies follow).
 *
 * - `mode`: 'create' | 'edit'; `costCenter`: the one being edited
 * - `parent`: cost center (or id) to create a sub-cost center under
 * - `prefill`: fields to start a new one with, e.g. { companies: [companyId] } or { name, department, ... }
 * - `costCenters`, `companies`, `projects`, `departments`: lists the page already has; loaded here when left out
 * - `onSaved(savedCostCenter, mode)` after a successful save; `onClose()` on cancel
 */

const ccCompanyList = (cc) => {
  const list = (cc?.companies && cc.companies.length) ? cc.companies : (cc?.company ? [cc.company] : []);
  return list.filter(Boolean);
};
export const ccCompanyIds = (cc) => ccCompanyList(cc).map((c) => String(c?._id || c));
const idOf = (v) => String(v?._id || v || '');

const blankForm = () => ({
  code: '',
  name: '',
  parent: '',
  companies: [],
  project: '',
  department: '',
  departmentName: '',
  location: '',
  manager: '',
  managerName: '',
  budget: 0,
  budgetPeriod: 'Annual',
  isActive: true,
  isDepartmentDefault: false,
  description: '',
  notes: ''
});

const fetchNextCode = async (parentId = '') => {
  try {
    const res = await api.get('/procurement/cost-centers/next-code', { params: { parentId: parentId || undefined } });
    return res.data?.data?.code || res.data?.code || '';
  } catch (err) {
    console.error('Error generating next code:', err);
    return '';
  }
};

export default function CostCenterFormDialog({
  open,
  mode = 'create',
  costCenter = null,
  parent = null,
  prefill = null,
  costCenters: costCentersProp,
  companies: companiesProp,
  projects: projectsProp,
  departments: departmentsProp,
  onClose,
  onSaved
}) {
  const [formData, setFormData] = useState(blankForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState({ costCenters: [], companies: [], projects: [], departments: [] });

  const costCenters = costCentersProp || loaded.costCenters;
  const companies = companiesProp || loaded.companies;
  const projects = projectsProp || loaded.projects;
  const departments = departmentsProp || loaded.departments;

  // Lists the page did not pass in
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const wants = [
      !costCentersProp && ['costCenters', api.get('/procurement/cost-centers', { params: { tree: 'true', limit: 'all' } }), (d) => d?.costCenters || []],
      !companiesProp && ['companies', api.get('/hr/companies'), (d) => d || []],
      !projectsProp && ['projects', api.get('/hr/projects'), (d) => d || []],
      !departmentsProp && ['departments', api.get('/hr/departments'), (d) => d || []]
    ].filter(Boolean);
    if (!wants.length) return undefined;
    Promise.allSettled(wants.map((w) => w[1])).then((results) => {
      if (cancelled) return;
      const next = {};
      results.forEach((r, i) => {
        const [key, , pick] = wants[i];
        next[key] = r.status === 'fulfilled' ? pick(r.value?.data?.data) : [];
      });
      setLoaded((prev) => ({ ...prev, ...next }));
    });
    return () => { cancelled = true; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fill the form each time it opens
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setError('');
    setSaving(false);
    if (mode === 'edit' && costCenter) {
      setFormData({
        code: costCenter.code,
        name: costCenter.name,
        parent: idOf(costCenter.parent),
        companies: ccCompanyIds(costCenter),
        project: idOf(costCenter.project),
        department: idOf(costCenter.department),
        departmentName: costCenter.department?.name || costCenter.departmentName || '',
        location: costCenter.location || '',
        manager: idOf(costCenter.manager),
        managerName: costCenter.managerName || '',
        budget: costCenter.budget || 0,
        budgetPeriod: costCenter.budgetPeriod || 'Annual',
        isActive: costCenter.isActive !== undefined ? costCenter.isActive : true,
        isDepartmentDefault: !!costCenter.isDepartmentDefault,
        description: costCenter.description || '',
        notes: costCenter.notes || ''
      });
      return undefined;
    }
    const parentId = idOf(parent);
    const parentObj = parent && typeof parent === 'object' ? parent : null;
    setFormData({
      ...blankForm(),
      parent: parentId,
      companies: parentObj ? ccCompanyIds(parentObj) : [],
      project: idOf(parentObj?.project),
      department: idOf(parentObj?.department),
      departmentName: parentObj?.departmentName || '',
      location: parentObj?.location || '',
      manager: idOf(parentObj?.manager),
      managerName: parentObj?.managerName || '',
      ...(prefill || {})
    });
    fetchNextCode(parentId).then((code) => {
      if (!cancelled && code) setFormData((prev) => ({ ...prev, code: prev.code || code }));
    });
    return () => { cancelled = true; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Picking a parent: new code under it, and its company / project / department carried over
  const handleParentSelectChange = async (selectedParentId) => {
    const parentCC = costCenters.find((c) => String(c._id) === String(selectedParentId));
    const nextCode = mode === 'create' ? await fetchNextCode(selectedParentId) : '';
    setFormData((prev) => ({
      ...prev,
      parent: selectedParentId,
      code: nextCode || prev.code,
      companies: parentCC ? ccCompanyIds(parentCC) : prev.companies,
      project: idOf(parentCC?.project) || prev.project,
      department: idOf(parentCC?.department) || prev.department,
      departmentName: parentCC?.departmentName || prev.departmentName,
      location: parentCC?.location || prev.location
    }));
  };

  const handleSubmit = async () => {
    try {
      setSaving(true);
      setError('');
      const res = mode === 'create'
        ? await api.post('/procurement/cost-centers', formData)
        : await api.put(`/procurement/cost-centers/${costCenter._id}`, formData);
      onSaved?.(res.data?.data || null, mode);
    } catch (err) {
      setError(err.response?.data?.message || err.response?.data?.errors?.[0]?.msg || 'Failed to save cost center');
    } finally {
      setSaving(false);
    }
  };

  const close = () => { if (!saving) onClose?.(); };

  return (
    <Dialog open={open} onClose={close} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700, borderBottom: (t) => `1px solid ${t.palette.divider}` }}>
        {mode === 'create'
          ? (formData.parent ? 'Add Sub-Cost Center' : 'Create Cost Center')
          : `Edit Cost Center (${costCenter?.code})`}
      </DialogTitle>
      <DialogContent sx={{ pt: 2.5 }}>
        {error ? <Alert severity="error" sx={{ mb: 2, mt: 1 }}>{error}</Alert> : null}
        <Grid container spacing={2} sx={{ mt: 0 }}>
          {/* Code */}
          <Grid item xs={12} sm={4}>
            <TextField
              fullWidth
              size="small"
              label="Code *"
              value={formData.code}
              onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
              disabled={mode === 'edit'}
              placeholder="e.g. TV-001 or VILLA-5"
              required
            />
          </Grid>

          {/* Name */}
          <Grid item xs={12} sm={8}>
            <TextField
              fullWidth
              size="small"
              label="Cost Center Name *"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="e.g. Taj Villas or Villa No 5"
              required
              autoFocus
            />
          </Grid>

          {/* Parent Cost Center */}
          <Grid item xs={12}>
            <TextField
              fullWidth
              select
              size="small"
              label="Parent Cost Center (Optional for Sub-centers)"
              value={formData.parent}
              onChange={(e) => handleParentSelectChange(e.target.value)}
              helperText="Select a parent cost center to nest under it (e.g. Taj Villas → Villa No 5)"
            >
              <MenuItem value="">None (Top-Level Head / Root Cost Center)</MenuItem>
              {costCenters
                .filter((c) => mode !== 'edit' || c._id !== costCenter?._id)
                .map((c) => (
                  <MenuItem key={c._id} value={c._id}>
                    {c.level > 0 ? ' '.repeat(c.level * 3) + '↳ ' : ''}{c.code} — {c.name}
                  </MenuItem>
                ))}
            </TextField>
          </Grid>

          {/* Company & Project */}
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              select
              size="small"
              label="Companies"
              value={formData.companies || []}
              onChange={(e) => {
                const v = e.target.value;
                setFormData({ ...formData, companies: typeof v === 'string' ? v.split(',') : v });
              }}
              SelectProps={{
                multiple: true,
                displayEmpty: true,
                renderValue: (selected) => (selected.length
                  ? companies.filter((c) => selected.includes(String(c._id))).map((c) => c.name).join(', ')
                  : <em>All companies (shared)</em>)
              }}
              InputLabelProps={{ shrink: true }}
              helperText="Pick one or more; leave empty to share with every company"
            >
              {companies.map((comp) => (
                <MenuItem key={comp._id} value={String(comp._id)}>
                  <Checkbox size="small" checked={(formData.companies || []).includes(String(comp._id))} sx={{ p: 0.5, mr: 1 }} />
                  {comp.name} {comp.code ? `(${comp.code})` : ''}
                </MenuItem>
              ))}
            </TextField>
          </Grid>

          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              select
              size="small"
              label="Project"
              value={formData.project}
              onChange={(e) => setFormData({ ...formData, project: e.target.value })}
            >
              <MenuItem value="">None</MenuItem>
              {projects.map((proj) => (
                <MenuItem key={proj._id} value={proj._id}>
                  {proj.name} {proj.code ? `(${proj.code})` : ''}
                </MenuItem>
              ))}
            </TextField>
          </Grid>

          {/* Department & Location */}
          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              select
              size="small"
              label="Department"
              value={formData.department}
              onChange={(e) => {
                const dept = departments.find((d) => (d._id || d.id) === e.target.value);
                setFormData({
                  ...formData,
                  department: e.target.value,
                  departmentName: dept?.name || '',
                  isDepartmentDefault: e.target.value ? formData.isDepartmentDefault : false
                });
              }}
            >
              <MenuItem value="">None</MenuItem>
              {departments.map((dept) => (
                <MenuItem key={dept._id || dept.id} value={dept._id || dept.id}>
                  {dept.name}
                </MenuItem>
              ))}
            </TextField>
          </Grid>

          <Grid item xs={12} sm={6}>
            <TextField
              fullWidth
              size="small"
              label="Location"
              value={formData.location}
              onChange={(e) => setFormData({ ...formData, location: e.target.value })}
              placeholder="e.g. Sector A, Floor 2"
            />
          </Grid>

          <Grid item xs={12}>
            <FormControlLabel
              control={(
                <Checkbox
                  size="small"
                  checked={!!formData.isDepartmentDefault}
                  disabled={!formData.department || formData.isActive === false}
                  onChange={(e) => setFormData({ ...formData, isDepartmentDefault: e.target.checked })}
                />
              )}
              label={(
                <Box>
                  <Typography variant="body2" fontWeight={600}>Default cost center for this department</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Indents, POs, cash approvals and bills raised by this department will pre-fill with it. Only one per department.
                  </Typography>
                </Box>
              )}
            />
          </Grid>

          {/* Budget & Status */}
          <Grid item xs={12} sm={4}>
            <TextField
              fullWidth
              type="number"
              size="small"
              label="Budget (PKR)"
              value={formData.budget}
              onChange={(e) => setFormData({ ...formData, budget: parseFloat(e.target.value) || 0 })}
              inputProps={{ min: 0 }}
            />
          </Grid>

          <Grid item xs={12} sm={4}>
            <TextField
              fullWidth
              select
              size="small"
              label="Budget Period"
              value={formData.budgetPeriod}
              onChange={(e) => setFormData({ ...formData, budgetPeriod: e.target.value })}
            >
              <MenuItem value="Monthly">Monthly</MenuItem>
              <MenuItem value="Quarterly">Quarterly</MenuItem>
              <MenuItem value="Annual">Annual</MenuItem>
            </TextField>
          </Grid>

          <Grid item xs={12} sm={4}>
            <TextField
              fullWidth
              select
              size="small"
              label="Status"
              value={formData.isActive}
              onChange={(e) => setFormData({ ...formData, isActive: e.target.value === 'true' || e.target.value === true })}
            >
              <MenuItem value={true}>Active</MenuItem>
              <MenuItem value={false}>Inactive</MenuItem>
            </TextField>
          </Grid>

          {/* Description & Notes */}
          <Grid item xs={12}>
            <TextField
              fullWidth
              multiline
              rows={2}
              size="small"
              label="Description"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            />
          </Grid>

          <Grid item xs={12}>
            <TextField
              fullWidth
              multiline
              rows={2}
              size="small"
              label="Notes"
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
            />
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions sx={{ p: 2, borderTop: (t) => `1px solid ${t.palette.divider}` }}>
        <Button onClick={close} disabled={saving}>Cancel</Button>
        <Button
          variant="contained"
          onClick={handleSubmit}
          disabled={saving || !formData.code || !formData.name}
          startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {mode === 'create' ? 'Create Cost Center' : 'Save Changes'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
