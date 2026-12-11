import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, Divider, FormControl, FormHelperText, Grid,
  IconButton, InputLabel, LinearProgress, ListItemText, MenuItem, Paper, Select,
  Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Add as AddIcon, Cancel as CancelIcon,
  Construction as ConstructionIcon, Delete as DeleteIcon,
  Edit as EditIcon, Refresh as RefreshIcon,
  TrendingUp as TrendingIcon, Visibility as ViewIcon,
  FolderSpecial as FolderIcon, PlayCircleFilled as ActiveIcon,
  AssignmentTurnedIn as CompleteIcon, AttachMoney as MoneyIcon,
  DeleteForever as DeleteForeverIcon, CheckCircle as CheckedIcon, AccountBalanceWallet as BudgetIcon
} from '@mui/icons-material';
import dayjs from 'dayjs';
import { usePagination } from '../../hooks/usePagination';
import TablePaginationWrapper from '../../components/TablePaginationWrapper';
import {
  getProjects, getProjectStats, createProject, updateProject, cancelProject, getEmployeeOptions,
  getProjectSectors, addProjectSector
} from '../../services/projectManagementService';
import PermanentDeleteProjectDialog from '../../components/ProjectManagement/PermanentDeleteProjectDialog';
import { ContractTypeTag } from '../../components/ProjectManagement/mainProjectUi';
import { ProjectStatusMenu, ProjectTypeMenu } from '../../components/ProjectManagement/ProjectQuickMenus';
import ProjectBudgetPanel from '../../components/ProjectManagement/ProjectBudgetPanel';
import EmployeePicker from '../../components/ProjectManagement/EmployeePicker';
import BudgetGateBanner from '../../components/ProjectManagement/BudgetGateBanner';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../services/api';
import { normalizeWbsProjectType } from '../../utils/wbsProjectTypes';

// ─── Constants ────────────────────────────────────────────────────────────────
const PROJECT_TYPES = ['INFRASTRUCTURE DEVELOPMENT', 'COMMERCIAL', 'VILLAS'];
const PROJECT_STATUSES = ['Draft', 'Planning', 'Active', 'On Hold', 'Completed', 'Cancelled'];
/** Taj Residencia sectors (from the PM workflow PDF) — every project type is built in these */
const TAJ_SECTORS = [
  'Gardenia', 'Iris', 'Rose', 'Geranium', 'Cosmos', 'Zinnia', 'Blue Bell',
  'Lotus (Exec)', 'Cosmos-II', 'Daffodils', 'Lotus', 'Lavender', 'Tulip',
  'Lily', 'Jasmine', 'Sun Flower', 'Marigold', 'Daisy', 'Orchid'
];
/** Infrastructure Sub Projects can span several sectors / blocks and both sides of the road */
const isInfraType = (type) => ['INFRASTRUCTURE DEVELOPMENT', 'Infrastructure'].includes(type);
const sideLabel = (side) => (side === 'Both' ? 'Both sides' : side ? `${side} side` : '');
/** Sectors of an Infrastructure Sub Project (list, or the joined text of older ones); null when just one */
const multiSectorsOf = (p) => {
  const list = p?.sectors?.length
    ? p.sectors
    : isInfraType(p?.projectType) ? String(p?.sector || '').split(',').map((x) => x.trim()).filter(Boolean) : [];
  return list.length > 1 ? list : null;
};
const SECTORS_BY_TYPE = {
  'INFRASTRUCTURE DEVELOPMENT': TAJ_SECTORS,
  COMMERCIAL: [...TAJ_SECTORS, 'Boulevard Tower', 'Commercial Hub'],
  VILLAS: TAJ_SECTORS
};

/**
 * Sub Project size by type: villas by plot size (Marla / Kanal), commercial by covered area,
 * infrastructure by length or area. presets = one-click common sizes.
 */
const SIZE_BY_TYPE = {
  VILLAS: {
    label: 'Plot size',
    units: ['Marla', 'Kanal'],
    presets: [[4, 'Marla'], [5, 'Marla'], [7, 'Marla'], [10, 'Marla'], [1, 'Kanal'], [2, 'Kanal']]
  },
  COMMERCIAL: { label: 'Covered area', units: ['Sq. ft', 'Sq. yd', 'Marla', 'Kanal'], presets: [] },
  'INFRASTRUCTURE DEVELOPMENT': { label: 'Length / area', units: ['Running ft', 'Meters', 'Km', 'Acres', 'Kanal'], presets: [] }
};
const sizeSpecFor = (type) => SIZE_BY_TYPE[normalizeWbsProjectType(type)] || null;
/** Villas used to keep their plot size in Sector ("5 Marla") — read it back as a size */
const sizeFromLegacySector = (sector) => {
  const m = String(sector || '').trim().match(/^(\d+(?:\.\d+)?)\s*(Marla|Kanal)$/i);
  return m ? { value: m[1], unit: m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase() } : null;
};
export const sizeText = (p) => (Number(p?.sizeValue) > 0 ? `${p.sizeValue} ${p.sizeUnit || ''}`.trim() : '');

const getParentId = (p) => {
  if (!p?.parentProject) return null;
  return String(p.parentProject._id || p.parentProject);
};

/** Main = root portfolio; Sub = anything under a parent (incl. legacy zone/block). */
const getHierarchyLevel = (p) => {
  if (!p) return 'sub';
  return getParentId(p) ? 'sub' : 'main';
};

const DEFAULT_SOCIETY = 'Taj Residencia';

/** How a Main Project's work is contracted; its Sub Projects and every contract follow it */
const CONTRACT_BASES = [
  { value: 'BOQ', label: 'BOQ-wise', text: 'Work is contracted and paid by bill-of-quantity lines: quantity × rate, measured on site.' },
  { value: 'Slab', label: 'Slab-wise', text: 'Work is contracted as stages (slabs) with a fixed amount each, paid as each stage is completed.' }
];

/** How subcontractors are paid — separate from how their work is measured (contract basis) */
const PAYMENT_MODES = [
  { value: 'Cash', label: 'Cash / Bank', text: 'Contractors are paid in money — by bank transfer, cheque or cash, as Finance chooses when paying.' },
  { value: 'Barter', label: 'Barter', text: 'Contractors are paid in property — plots, villas or units — instead of cash.' },
  { value: 'Mixed', label: 'Mixed', text: 'Part money (bank / cash), part property — each contract sets its property share.' }
];

/** Sub Project contract type */
const SUB_CONTRACT_TYPES = ['Barter', 'Labor Rate', 'Finishing'];

const defaultForm = {
  hierarchyLevel: 'main',
  name: '',
  projectType: 'INFRASTRUCTURE DEVELOPMENT',
  description: '',
  society: DEFAULT_SOCIETY,
  sector: '',
  sectors: [],
  sizeValue: '',
  sizeUnit: '',
  street: '',
  side: '',
  address: '',
  isMasterProject: true,
  parentProject: '',
  startDate: '',
  expectedEndDate: '',
  notes: '',
  status: 'Draft',
  contractBasis: '',
  paymentMode: 'Cash',
  contractType: '',
  projectManagerEmployee: null // { _id, name, employeeId, designation } — Sub Projects only
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmt = (v) =>
  new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(Number(v || 0));

const StatCard = ({ label, value, color = 'primary.main', subtitle, icon }) => (
  <Card variant="outlined" sx={{ 
    height: '100%', 
    borderRadius: 2, 
    borderColor: 'divider',
    transition: 'all 0.2s',
    '&:hover': { boxShadow: 2, borderColor: color }
  }}>
    <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
        <Box>
          <Typography variant="body2" color="text.secondary" fontWeight={500} sx={{ mb: 0.5 }}>{label}</Typography>
          <Typography variant="h4" fontWeight={700} color={color}>{value}</Typography>
        </Box>
        <Box sx={{ 
          p: 1.2, 
          borderRadius: 1.5, 
          bgcolor: 'rgba(25, 118, 210, 0.04)', 
          color: color, 
          display: 'flex', 
          alignItems: 'center', 
          justifyContent: 'center' 
        }}>
          {icon}
        </Box>
      </Stack>
      {subtitle && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
          {subtitle}
        </Typography>
      )}
    </CardContent>
  </Card>
);

// ─── Budget cell (Project Registry) ───────────────────────────────────────────
const shortPkr = (v) => {
  const n = Number(v) || 0;
  if (n >= 1e7) return `Rs ${(n / 1e7).toFixed(2)} Cr`;
  if (n >= 1e5) return `Rs ${(n / 1e5).toFixed(1)} Lac`;
  return `Rs ${Math.round(n).toLocaleString('en-PK')}`;
};
const approvedAmountOf = (main) => (main?.approvedBudget?.amount > 0
  ? Number(main.approvedBudget.amount)
  : main?.budgetStatus === 'Approved' ? Number(main.lumpSumBudget) || 0 : 0);
/** Already utilized before the ERP (ongoing projects); total budget = this + the approved remaining amount */
const approvedUtilizedOf = (main) => (main?.approvedBudget?.amount > 0 ? Number(main.approvedBudget.utilized) || 0 : 0);

/**
 * Where a project's budget stands, at a glance. Main: approved amount or where the request is (with whom);
 * Sub: its share of the approved budget, or why it has none. Clicking opens the Main Project's Budget page.
 */
const BudgetCell = ({ project, level, mains, subsOf, onOpen }) => {
  const line = (text, color = 'text.secondary', weight = 600) => (
    <Typography variant="caption" display="block" sx={{ color, fontWeight: weight, lineHeight: 1.35 }}>{text}</Typography>
  );
  let body;
  if (level === 'main') {
    const approved = approvedAmountOf(project);
    const br = project.budgetRequest;
    const withWhom = project.budgetStatus === 'Submitted' ? br?.approvers?.[br.currentStep] : null;
    const requested = (br?.lines || []).reduce((t, l) => t + (Number(l.amount) || 0) + (Number(l.utilized) || 0), 0);
    const missing = approved > 0 ? subsOf(project._id).filter((s) => !(Number(s.allocatedBudget) > 0) && s.status !== 'Completed').length : 0;
    body = (
      <>
        {approved > 0 ? (
          <>
            <Chip size="small" label="Approved" color="success" sx={{ height: 20, fontSize: 11, fontWeight: 800, mb: 0.25 }} />
            {line(shortPkr(approved + approvedUtilizedOf(project)), 'text.primary', 800)}
            {approvedUtilizedOf(project) > 0 && line(`${shortPkr(approvedUtilizedOf(project))} already utilized`)}
            {project.budgetStatus === 'Submitted' && line(`Revision with ${withWhom?.role || 'approvers'}`, 'warning.dark')}
            {project.budgetStatus === 'Draft' && br?.history?.some((h) => h.action === 'Revision started') && line('Revision being prepared', 'info.main')}
          </>
        ) : project.budgetStatus === 'Submitted' ? (
          <>
            <Chip size="small" label="In approval" color="warning" sx={{ height: 20, fontSize: 11, fontWeight: 800, mb: 0.25 }} />
            {line(shortPkr(requested), 'text.primary', 800)}
            {withWhom && line(`With ${withWhom.role}`, 'warning.dark')}
          </>
        ) : br?.returned?.at ? (
          <>
            <Chip size="small" label="Returned" color="error" variant="outlined" sx={{ height: 20, fontSize: 11, fontWeight: 800, mb: 0.25 }} />
            {line(`By ${br.returned.role}`, 'error.main')}
          </>
        ) : br?.lines?.length ? (
          <>
            <Chip size="small" label="Draft" sx={{ height: 20, fontSize: 11, fontWeight: 800, mb: 0.25 }} />
            {line('Not sent for approval')}
          </>
        ) : (
          <Chip size="small" label="Not prepared" color="error" variant="outlined" sx={{ height: 20, fontSize: 11, fontWeight: 800 }} />
        )}
        {missing > 0 && line(`${missing} sub project${missing === 1 ? '' : 's'} not in budget`, 'warning.dark', 700)}
      </>
    );
  } else {
    const main = mains.find((m) => String(m._id) === String(project.parentProject?._id || project.parentProject));
    const share = Number(project.allocatedBudget) || 0;
    const utilized = Number(project.utilizedBudget) || 0;
    body = share > 0 ? (
      <>{line(shortPkr(share + utilized), 'text.primary', 800)}{line(utilized > 0 ? `${shortPkr(utilized)} already utilized` : 'Its share')}</>
    ) : approvedAmountOf(main) > 0 ? (
      <>{line('Not in budget', 'warning.dark', 800)}{line(main?.budgetStatus === 'Submitted' ? 'Revision in approval' : 'Add it with a revision')}</>
    ) : (
      line('Waiting for main budget')
    );
  }
  return (
    <Tooltip title={level === 'main' ? 'Open the budget' : 'Open the Main Project budget'}>
      <Box onClick={onOpen} sx={{ cursor: 'pointer', borderRadius: 1, px: 0.5, mx: -0.5, py: 0.25, '&:hover': { bgcolor: 'action.hover' } }}>{body}</Box>
    </Tooltip>
  );
};

// ─── Create / Edit Dialog (Main Project ↔ Sub Project) ───────────────────────
const ProjectFormDialog = ({
  open,
  onClose,
  onSaved,
  editing,
  allProjects = [],
  defaultLevel = 'main',
  defaultParentId = ''
}) => {
  const [form, setForm] = useState(defaultForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [companies, setCompanies] = useState([]);

  const mainProjects = allProjects.filter((p) => getHierarchyLevel(p) === 'main');

  // Finance company (chart of accounts) the Main Project's IPCs post to
  useEffect(() => {
    if (!open || companies.length) return;
    api.get('/indents/companies').then((res) => setCompanies(res.data?.data || [])).catch(() => setCompanies([]));
  }, [open, companies.length]);
  // Sectors added via "+ Add new sector" — shown for every project type
  const [customSectors, setCustomSectors] = useState([]);
  const [newSectorOpen, setNewSectorOpen] = useState(false);
  const [newSectorName, setNewSectorName] = useState('');
  const [addingSector, setAddingSector] = useState(false);
  const [sectorError, setSectorError] = useState('');
  useEffect(() => {
    if (!open) return;
    getProjectSectors().then((res) => setCustomSectors(res.data?.data || [])).catch(() => {});
  }, [open]);
  const sectorsFor = (type) => {
    const base = SECTORS_BY_TYPE[type] || [];
    if (!base.length) return base;
    const seen = new Set(base.map((s) => s.toLowerCase()));
    return [...base, ...customSectors.filter((s) => !seen.has(s.toLowerCase()))];
  };
  const sectorOptions = sectorsFor(form.projectType);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      const level = getHierarchyLevel(editing);
      // Prefer direct main parent; if legacy zone parent, still keep that parent id so tree stays valid
      setForm({
        ...defaultForm,
        hierarchyLevel: level,
        name: editing.name || '',
        projectType: editing.projectType || 'INFRASTRUCTURE DEVELOPMENT',
        isMasterProject: level === 'main',
        parentProject: editing.parentProject?._id || editing.parentProject || '',
        description: editing.description || '',
        society: editing.society || DEFAULT_SOCIETY,
        ...(() => {
          // Old villa sub projects stored the plot size as their sector — move it into Size
          const legacy = !editing.sizeValue && sizeFromLegacySector(editing.sector);
          return legacy
            ? { sector: '', sizeValue: legacy.value, sizeUnit: legacy.unit }
            : { sector: editing.sector || '', sizeValue: editing.sizeValue || '', sizeUnit: editing.sizeUnit || '' };
        })(),
        // Infrastructure: several sectors / blocks (older ones had a single sector)
        sectors: editing.sectors?.length
          ? editing.sectors
          : String(editing.sector || '').split(',').map((s) => s.trim()).filter(Boolean),
        street: editing.street || '',
        side: editing.side || '',
        address: editing.address || '',
        startDate: editing.startDate ? dayjs(editing.startDate).format('YYYY-MM-DD') : '',
        expectedEndDate: editing.expectedEndDate ? dayjs(editing.expectedEndDate).format('YYYY-MM-DD') : '',
        notes: editing.notes || '',
        status: editing.status || 'Draft',
        companyId: editing.companyId?._id || editing.companyId || '',
        contractBasis: editing.contractBasis || '',
        contractType: editing.contractType || '',
        paymentMode: editing.paymentMode || 'Cash',
        projectManagerEmployee: editing.projectManagerEmployee?._id
          ? {
            _id: editing.projectManagerEmployee._id,
            name: `${editing.projectManagerEmployee.firstName || ''} ${editing.projectManagerEmployee.lastName || ''}`.trim(),
            employeeId: editing.projectManagerEmployee.employeeId || ''
          }
          : null
      });
    } else {
      const level = defaultLevel === 'sub' ? 'sub' : 'main';
      const parentId = level === 'sub'
        ? (defaultParentId || mainProjects[0]?._id || '')
        : '';
      setForm({
        ...defaultForm,
        hierarchyLevel: level,
        isMasterProject: level === 'main',
        parentProject: parentId,
        projectType: level === 'sub' ? (mainProjects.find((m) => String(m._id) === String(parentId))?.projectType || defaultForm.projectType) : '',
        society: DEFAULT_SOCIETY
      });
      // New Sub Projects start with the default Project Manager (Zia Ullah Khan)
      if (level === 'sub') {
        getEmployeeOptions()
          .then((res) => {
            const d = res.data?.data?.defaultManager;
            if (d) setForm((prev) => (prev.projectManagerEmployee ? prev : { ...prev, projectManagerEmployee: d }));
          })
          .catch(() => {});
      }
    }
    setError('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, defaultLevel, defaultParentId]);

  const set = (field) => (e) => setForm((prev) => ({ ...prev, [field]: e.target.value }));
  const parentMain = mainProjects.find((m) => String(m._id) === String(form.parentProject));

  // A Sub Project takes its Main Project's type, so its Sector / Block list follows the Main Project
  const handleParentChange = (e) => {
    const parent = mainProjects.find((m) => String(m._id) === String(e.target.value));
    setForm((prev) => {
      const type = parent?.projectType || prev.projectType;
      const options = sectorsFor(type);
      const spec = sizeSpecFor(type);
      const sizeUnit = spec?.units.includes(prev.sizeUnit) ? prev.sizeUnit : spec?.units[0] || '';
      return {
        ...prev,
        parentProject: e.target.value,
        projectType: type,
        sector: options.includes(prev.sector) ? prev.sector : '',
        sectors: (prev.sectors || []).filter((s) => options.includes(s)),
        side: prev.side === 'Both' && !isInfraType(type) ? '' : prev.side,
        sizeUnit
      };
    });
  };

  const handleProjectTypeChange = (type) => {
    const options = sectorsFor(type);
    setForm((prev) => ({
      ...prev,
      projectType: type,
      sector: options.includes(prev.sector) ? prev.sector : ''
    }));
  };

  const handleAddSector = async () => {
    const name = newSectorName.trim().replace(/\s+/g, ' ');
    if (!name) { setSectorError('Enter a sector name'); return; }
    setAddingSector(true);
    setSectorError('');
    try {
      const res = await addProjectSector(name);
      const saved = res.data?.data || name;
      setCustomSectors((prev) => (prev.some((s) => s.toLowerCase() === saved.toLowerCase()) ? prev : [...prev, saved]));
      // Pick the built-in spelling if it already exists there
      const existing = (SECTORS_BY_TYPE[form.projectType] || []).find((s) => s.toLowerCase() === saved.toLowerCase());
      if (form.hierarchyLevel === 'sub' && isInfraType(form.projectType)) {
        const pick = existing || saved;
        handleSectorsChange([...(form.sectors || []).filter((s) => s.toLowerCase() !== pick.toLowerCase()), pick]);
      } else {
        handleSectorChange(existing || saved);
      }
      setNewSectorOpen(false);
      setNewSectorName('');
    } catch (err) {
      setSectorError(err.response?.data?.message || 'Could not add sector');
    } finally {
      setAddingSector(false);
    }
  };

  const handleSectorChange = (sector) => {
    if (sector === '__add_new__') {
      setNewSectorName('');
      setSectorError('');
      setNewSectorOpen(true);
      return;
    }
    setForm((prev) => ({
      ...prev,
      sector,
      // Prefill name from sector when empty or still matching previous sector
      name: !prev.name.trim() || prev.name === prev.sector ? sector : prev.name
    }));
  };

  // Infrastructure Sub Project: pick several sectors / blocks
  const handleSectorsChange = (values) => {
    const list = typeof values === 'string' ? values.split(',') : values;
    if (list.includes('__add_new__')) {
      setNewSectorName('');
      setSectorError('');
      setNewSectorOpen(true);
      return;
    }
    setForm((prev) => {
      const joined = list.join(', ');
      const prevJoined = (prev.sectors || []).join(', ');
      return {
        ...prev,
        sectors: list,
        sector: joined,
        // Prefill name from the sectors when empty or still matching the previous pick
        name: !prev.name.trim() || prev.name === prevJoined ? joined : prev.name
      };
    });
  };

  const handleSave = async () => {
    const name = (form.name || '').trim();
    if (!name) {
      setError('Project name is required');
      return;
    }
    if (form.hierarchyLevel === 'main' && !PROJECT_TYPES.includes(form.projectType) && !(editing && form.projectType === editing.projectType)) {
      setError('Select the Project Type');
      return;
    }
    if (form.hierarchyLevel === 'main' && !form.contractBasis) {
      setError('Select whether this project is BOQ-wise or Slab-wise');
      return;
    }
    if (form.hierarchyLevel === 'main' && !form.companyId) {
      setError('Select the Finance Company — Sub Projects, contracts and IPCs under this Main Project post to it');
      return;
    }
    if (form.hierarchyLevel === 'sub' && !form.parentProject) {
      setError('Select the Main Project this sub-project belongs to');
      return;
    }
    if (form.hierarchyLevel === 'sub' && form.projectType === 'VILLAS' && !form.contractType) {
      setError('Select the Contract Type');
      return;
    }
    if (form.hierarchyLevel === 'sub' && isInfraType(form.projectType) && !(form.sectors || []).length) {
      setError('Select at least one Sector / Block');
      return;
    }
    if (form.hierarchyLevel === 'sub' && !isInfraType(form.projectType) && !form.sector) {
      setError('Select a Sector / Block');
      return;
    }
    if (form.hierarchyLevel === 'sub' && !form.projectManagerEmployee) {
      setError('Select the Project Manager');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const isMain = form.hierarchyLevel === 'main';
      const payload = {
        name,
        description: form.description,
        society: (form.society || '').trim() || DEFAULT_SOCIETY,
        sector: form.sector || '',
        address: form.address,
        startDate: form.startDate || undefined,
        expectedEndDate: form.expectedEndDate || undefined,
        notes: form.notes,
        isMasterProject: isMain,
        parentProject: isMain ? null : form.parentProject
      };
      if (isMain) {
        // Chosen once on the Main Project; every Sub Project and contract under it follows
        payload.companyId = form.companyId || null;
        payload.projectType = form.projectType;
        payload.contractBasis = form.contractBasis;
        payload.paymentMode = form.paymentMode || 'Cash';
      }
      // Street / side / Project Manager belong to Sub Projects; their type and basis come from the Main Project
      if (!isMain) {
        payload.projectManagerEmployee = form.projectManagerEmployee?._id || null;
        payload.street = (form.street || '').trim();
        payload.side = form.side === 'Both' && !isInfraType(form.projectType) ? '' : form.side || '';
        if (isInfraType(form.projectType)) {
          payload.sectors = form.sectors || [];
          payload.sector = (form.sectors || []).join(', ');
        }
        // Contract Type is for Villa Sub Projects only
        payload.contractType = form.projectType === 'VILLAS' ? form.contractType : '';
        payload.sizeValue = Number(form.sizeValue) > 0 ? Number(form.sizeValue) : null;
        payload.sizeUnit = Number(form.sizeValue) > 0 ? form.sizeUnit || sizeSpecFor(form.projectType)?.units[0] || '' : '';
      }
      if (editing) {
        if (form.status) payload.status = form.status;
        await updateProject(editing._id, payload);
      } else {
        await createProject(payload);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to save project');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ borderBottom: '1px solid', borderColor: 'divider' }}>
        <Stack direction="row" alignItems="center" gap={1}>
          <ConstructionIcon color="primary" />
          <Typography variant="h6" fontWeight={600}>
            {editing
              ? 'Edit Project'
              : form.hierarchyLevel === 'sub'
                ? 'Create Sub Project'
                : 'Create Main Project'}
          </Typography>
        </Stack>
      </DialogTitle>

      <DialogContent sx={{ pt: 3 }}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Grid container spacing={2}>
          {form.hierarchyLevel === 'sub' && (
            <>
              <Grid item xs={12}>
                <Typography variant="subtitle2" color="primary" fontWeight={600} gutterBottom>
                  Parent
                </Typography>
                <Divider sx={{ mb: 2 }} />
              </Grid>
              <Grid item xs={12}>
                <FormControl fullWidth required>
                  <InputLabel>Under Main Project</InputLabel>
                  <Select
                    value={form.parentProject || ''}
                    label="Under Main Project"
                    onChange={handleParentChange}
                  >
                    {mainProjects.length === 0 && (
                      <MenuItem value="" disabled>Create a Main Project first</MenuItem>
                    )}
                    {mainProjects.map((mp) => (
                      <MenuItem key={mp._id} value={mp._id}>{mp.name}</MenuItem>
                    ))}
                    {/* Keep current parent visible when editing a legacy nested sub */}
                    {editing && form.parentProject && !mainProjects.some((m) => String(m._id) === String(form.parentProject)) && (
                      <MenuItem value={form.parentProject}>
                        {editing.parentProject?.name || 'Current parent'}
                      </MenuItem>
                    )}
                  </Select>
                </FormControl>
                {(() => {
                  // Sub Projects take the Main Project's Finance company — show which one, or why IPCs will be blocked
                  const main = mainProjects.find((m) => String(m._id) === String(form.parentProject));
                  if (!main) return null;
                  const mainCompanyId = main.companyId?._id || main.companyId;
                  const companyName = main.companyId?.name || companies.find((c) => String(c._id) === String(mainCompanyId))?.name;
                  return mainCompanyId ? (
                    <Alert severity="info" sx={{ mt: 1 }}>
                      Finance Company: <strong>{companyName || 'set'}</strong> — inherited from {main.name}. Contracts and IPCs here post to it.
                      <Box sx={{ mt: 0.5 }}>
                        Project Type: <strong>{main.projectType || '—'}</strong>
                        {' · '}Contracts: <strong>{main.contractBasis ? (main.contractBasis === 'Slab' ? 'Slab-wise' : 'BOQ-wise') : 'BOQ-wise or Slab-wise (not set on the Main Project)'}</strong>
                        {' · '}Paid in: <strong>{main.paymentMode === 'Barter' ? 'Property (barter)' : main.paymentMode === 'Mixed' ? 'Cash / Bank + property' : 'Cash / Bank'}</strong>
                        {' '}— taken from {main.name}.
                      </Box>
                    </Alert>
                  ) : (
                    <Alert severity="warning" sx={{ mt: 1 }}>
                      {main.name} has no Finance Company yet. Edit that Main Project and select one, or IPCs here cannot be submitted.
                    </Alert>
                  );
                })()}
              </Grid>
            </>
          )}

          <Grid item xs={12}>
            <Typography variant="subtitle2" color="primary" fontWeight={600} gutterBottom sx={{ mt: form.hierarchyLevel === 'sub' ? 1 : 0 }}>
              Project Information
            </Typography>
            <Divider sx={{ mb: 2 }} />
          </Grid>

          <Grid item xs={12} md={form.hierarchyLevel === 'sub' ? 8 : 12}>
            <TextField
              fullWidth
              required
              label="Project Name"
              value={form.name}
              onChange={set('name')}
              placeholder={form.hierarchyLevel === 'main' ? 'e.g. Taj Residencia' : 'e.g. Gardenia / Boulevard Tower / 5 Marla'}
            />
          </Grid>

          {form.hierarchyLevel === 'main' && (
            <Grid item xs={12}>
              <FormControl fullWidth required error={Boolean(error) && !form.companyId}>
                <InputLabel>Finance Company</InputLabel>
                <Select value={form.companyId || ''} label="Finance Company" onChange={set('companyId')}>
                  <MenuItem value="" disabled><em>Select company</em></MenuItem>
                  {companies.map((c) => <MenuItem key={c._id} value={c._id}>{c.name}</MenuItem>)}
                </Select>
                <FormHelperText>All its Sub Projects, contracts, IPCs and client invoices carry this company and post to its accounts</FormHelperText>
              </FormControl>
            </Grid>
          )}

          {form.hierarchyLevel === 'main' && (
            <>
              <Grid item xs={12}>
                <FormControl fullWidth required error={Boolean(error) && !PROJECT_TYPES.includes(form.projectType)}>
                  <InputLabel>Project Type</InputLabel>
                  <Select value={form.projectType || ''} label="Project Type" onChange={(e) => handleProjectTypeChange(e.target.value)}>
                    <MenuItem value="" disabled><em>Select project type</em></MenuItem>
                    {form.projectType && !PROJECT_TYPES.includes(form.projectType) && (
                      <MenuItem value={form.projectType}>{form.projectType} (legacy)</MenuItem>
                    )}
                    {PROJECT_TYPES.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
                  </Select>
                  <FormHelperText>Every Sub Project under it is created with this type</FormHelperText>
                </FormControl>
              </Grid>
              <Grid item xs={12}>
                <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>
                  Contract basis <Box component="span" sx={{ color: 'error.main' }}>*</Box>
                </Typography>
                <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
                  {CONTRACT_BASES.map((b) => {
                    const on = form.contractBasis === b.value;
                    return (
                      <Box
                        key={b.value}
                        role="radio"
                        aria-checked={on}
                        tabIndex={0}
                        onClick={() => setForm((prev) => ({ ...prev, contractBasis: b.value }))}
                        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setForm((prev) => ({ ...prev, contractBasis: b.value }))}
                        sx={{
                          position: 'relative', p: 2, borderRadius: 2, cursor: 'pointer',
                          border: '2px solid', borderColor: on ? 'primary.main' : 'divider',
                          bgcolor: on ? 'rgba(25,118,210,0.05)' : 'background.paper',
                          transition: 'all .15s', '&:hover': { borderColor: 'primary.main' }
                        }}
                      >
                        {on && <CheckedIcon color="primary" sx={{ position: 'absolute', top: 10, right: 10, fontSize: 20 }} />}
                        <ContractTypeTag type={b.value} />
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{b.text}</Typography>
                      </Box>
                    );
                  })}
                </Box>
                <FormHelperText error={Boolean(error) && !form.contractBasis}>
                  All its Sub Projects follow this, and only {form.contractBasis === 'Slab' ? 'Slab-wise' : form.contractBasis === 'BOQ' ? 'BOQ-wise' : 'this kind of'} sublet contracts can be made under it
                </FormHelperText>
              </Grid>
              <Grid item xs={12}>
                <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>
                  Payment mode <Box component="span" sx={{ color: 'error.main' }}>*</Box>
                </Typography>
                <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' } }}>
                  {PAYMENT_MODES.map((m) => {
                    const on = (form.paymentMode || 'Cash') === m.value;
                    return (
                      <Box
                        key={m.value}
                        role="radio"
                        aria-checked={on}
                        tabIndex={0}
                        onClick={() => setForm((prev) => ({ ...prev, paymentMode: m.value }))}
                        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setForm((prev) => ({ ...prev, paymentMode: m.value }))}
                        sx={{
                          position: 'relative', p: 2, borderRadius: 2, cursor: 'pointer',
                          border: '2px solid', borderColor: on ? 'primary.main' : 'divider',
                          bgcolor: on ? 'rgba(25,118,210,0.05)' : 'background.paper',
                          transition: 'all .15s', '&:hover': { borderColor: 'primary.main' }
                        }}
                      >
                        {on && <CheckedIcon color="primary" sx={{ position: 'absolute', top: 10, right: 10, fontSize: 20 }} />}
                        <Typography variant="subtitle2" fontWeight={800}>{m.label}</Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{m.text}</Typography>
                      </Box>
                    );
                  })}
                </Box>
                <FormHelperText>
                  How subcontractors are paid. Work is still measured {form.contractBasis === 'Slab' ? 'slab-wise' : form.contractBasis === 'BOQ' ? 'BOQ-wise' : 'BOQ-wise or slab-wise'}; this only decides money (cash / bank) or property. It can't change once contracts exist.
                </FormHelperText>
              </Grid>
            </>
          )}

          {form.hierarchyLevel === 'sub' && (
            <Grid item xs={12} md={4}>
              <TextField
                fullWidth
                label="Project Type"
                value={form.projectType || ''}
                InputProps={{ readOnly: true }}
                helperText={parentMain ? `From ${parentMain.name}` : 'From the Main Project'}
              />
            </Grid>
          )}

          {editing && (
            <Grid item xs={12} md={6}>
              <FormControl fullWidth>
                <InputLabel>Status</InputLabel>
                <Select value={form.status || 'Draft'} label="Status" onChange={set('status')}>
                  {PROJECT_STATUSES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
          )}

          <Grid item xs={12} md={form.hierarchyLevel === 'sub' ? 6 : 12}>
            <TextField
              fullWidth
              label="Society / Area"
              value={form.society}
              onChange={set('society')}
              placeholder={DEFAULT_SOCIETY}
            />
          </Grid>

          {form.hierarchyLevel === 'sub' && form.projectType === 'VILLAS' && (
            <Grid item xs={12} md={6}>
              <FormControl fullWidth required>
                <InputLabel>Contract Type</InputLabel>
                <Select value={form.contractType || ''} label="Contract Type" onChange={set('contractType')}>
                  {SUB_CONTRACT_TYPES.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
          )}

          {form.hierarchyLevel === 'sub' && isInfraType(form.projectType) && (
            <Grid item xs={12} md={6}>
              <FormControl fullWidth required>
                <InputLabel>Sectors / Blocks</InputLabel>
                <Select
                  multiple
                  value={form.sectors || []}
                  label="Sectors / Blocks"
                  onChange={(e) => handleSectorsChange(e.target.value)}
                  renderValue={(selected) => (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                      {selected.map((s) => <Chip key={s} size="small" label={s} />)}
                    </Box>
                  )}
                  MenuProps={{ PaperProps: { sx: { maxHeight: 360 } } }}
                >
                  {sectorOptions.map((s) => (
                    <MenuItem key={s} value={s}>
                      <Checkbox size="small" checked={(form.sectors || []).includes(s)} />
                      <ListItemText primary={s} />
                    </MenuItem>
                  ))}
                  {/* Keep sectors no longer in the list visible when editing */}
                  {(form.sectors || []).filter((s) => !sectorOptions.includes(s)).map((s) => (
                    <MenuItem key={s} value={s}>
                      <Checkbox size="small" checked />
                      <ListItemText primary={`${s} (legacy)`} />
                    </MenuItem>
                  ))}
                  <Divider />
                  <MenuItem value="__add_new__" sx={{ color: 'primary.main', fontWeight: 600 }}>
                    <AddIcon fontSize="small" sx={{ mr: 1 }} /> Add new sector
                  </MenuItem>
                </Select>
                <FormHelperText>Select every sector / block this work runs through</FormHelperText>
              </FormControl>
            </Grid>
          )}

          {form.hierarchyLevel === 'sub' && !isInfraType(form.projectType) && (
            <Grid item xs={12} md={6}>
              <FormControl fullWidth required>
                <InputLabel>Sector / Block</InputLabel>
                <Select
                  value={form.sector || ''}
                  label="Sector / Block"
                  onChange={(e) => handleSectorChange(e.target.value)}
                >
                  {sectorOptions.length === 0 && (
                    <MenuItem value="" disabled>Select project type first</MenuItem>
                  )}
                  {sectorOptions.map((s) => (
                    <MenuItem key={s} value={s}>{s}</MenuItem>
                  ))}
                  {/* Keep legacy sector visible when editing */}
                  {form.sector && !sectorOptions.includes(form.sector) && (
                    <MenuItem value={form.sector}>{form.sector} (legacy)</MenuItem>
                  )}
                  {sectorOptions.length > 0 && <Divider />}
                  {sectorOptions.length > 0 && (
                    <MenuItem value="__add_new__" sx={{ color: 'primary.main', fontWeight: 600 }}>
                      <AddIcon fontSize="small" sx={{ mr: 1 }} /> Add new sector
                    </MenuItem>
                  )}
                </Select>
              </FormControl>
            </Grid>
          )}

          {/* Shared by the single and multi sector pickers */}
          <Dialog open={newSectorOpen} onClose={() => !addingSector && setNewSectorOpen(false)} maxWidth="xs" fullWidth>
            <DialogTitle>Add new sector / block</DialogTitle>
            <DialogContent>
              <TextField
                autoFocus
                fullWidth
                margin="dense"
                label="Sector / Block name"
                value={newSectorName}
                onChange={(e) => setNewSectorName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddSector(); } }}
                error={!!sectorError}
                helperText={sectorError || 'It will be available in the Sector list for all projects'}
              />
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setNewSectorOpen(false)} disabled={addingSector}>Cancel</Button>
              <Button variant="contained" onClick={handleAddSector} disabled={addingSector}>
                {addingSector ? 'Adding…' : 'Add'}
              </Button>
            </DialogActions>
          </Dialog>

          {form.hierarchyLevel === 'sub' && (
            <>
              <Grid item xs={12} md={6}>
                <TextField
                  fullWidth
                  label="Street"
                  value={form.street}
                  onChange={set('street')}
                  placeholder="e.g. Street 15"
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <FormControl fullWidth>
                  <InputLabel>Side</InputLabel>
                  <Select value={form.side || ''} label="Side" onChange={set('side')}>
                    <MenuItem value="">— Not set —</MenuItem>
                    <MenuItem value="Left">Left</MenuItem>
                    <MenuItem value="Right">Right</MenuItem>
                    {isInfraType(form.projectType) && <MenuItem value="Both">Both</MenuItem>}
                  </Select>
                </FormControl>
              </Grid>
            </>
          )}

          {form.hierarchyLevel === 'sub' && sizeSpecFor(form.projectType) && (() => {
            const spec = sizeSpecFor(form.projectType);
            const unit = spec.units.includes(form.sizeUnit) ? form.sizeUnit : spec.units[0];
            return (
              <Grid item xs={12}>
                <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>{spec.label}</Typography>
                {spec.presets.length > 0 && (
                  <Stack direction="row" gap={1} flexWrap="wrap" sx={{ mb: 1.5 }}>
                    {spec.presets.map(([v, u]) => {
                      const on = Number(form.sizeValue) === v && unit === u;
                      return (
                        <Chip
                          key={`${v}${u}`}
                          label={`${v} ${u}`}
                          color={on ? 'primary' : 'default'}
                          variant={on ? 'filled' : 'outlined'}
                          onClick={() => setForm((prev) => ({ ...prev, sizeValue: String(v), sizeUnit: u }))}
                        />
                      );
                    })}
                  </Stack>
                )}
                <Stack direction="row" gap={1.5}>
                  <TextField
                    label={spec.presets.length ? 'Or enter size' : spec.label}
                    type="number"
                    value={form.sizeValue}
                    onChange={(e) => setForm((prev) => ({ ...prev, sizeValue: e.target.value, sizeUnit: unit }))}
                    inputProps={{ min: 0, step: 'any' }}
                    sx={{ flex: 1 }}
                  />
                  <FormControl sx={{ minWidth: 150 }}>
                    <InputLabel>Unit</InputLabel>
                    <Select label="Unit" value={unit} onChange={set('sizeUnit')}>
                      {spec.units.map((u) => <MenuItem key={u} value={u}>{u}</MenuItem>)}
                    </Select>
                  </FormControl>
                </Stack>
              </Grid>
            );
          })()}

          {form.hierarchyLevel === 'sub' && (
            <Grid item xs={12}>
              <EmployeePicker
                label="Project Manager"
                required
                value={form.projectManagerEmployee}
                onChange={(v) => setForm((prev) => ({ ...prev, projectManagerEmployee: v }))}
              />
            </Grid>
          )}

          <Grid item xs={12}>
            <TextField fullWidth label="Address / Location" value={form.address} onChange={set('address')} />
          </Grid>

          <Grid item xs={12} md={6}>
            <TextField
              fullWidth
              label="Start Date"
              type="date"
              value={form.startDate}
              onChange={set('startDate')}
              InputLabelProps={{ shrink: true }}
            />
          </Grid>
          <Grid item xs={12} md={6}>
            <TextField
              fullWidth
              label="Expected End Date"
              type="date"
              value={form.expectedEndDate}
              onChange={set('expectedEndDate')}
              InputLabelProps={{ shrink: true }}
            />
          </Grid>

          <Grid item xs={12}>
            <TextField
              fullWidth
              multiline
              rows={2}
              label="Description / Scope"
              value={form.description}
              onChange={set('description')}
            />
          </Grid>

          <Grid item xs={12}>
            <TextField fullWidth multiline rows={2} label="Notes" value={form.notes} onChange={set('notes')} />
          </Grid>
        </Grid>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2, borderTop: '1px solid', borderColor: 'divider' }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button
          variant="contained"
          onClick={handleSave}
          disabled={saving}
          startIcon={saving ? <CircularProgress size={16} /> : null}
        >
          {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Project'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

// ─── Main Page ────────────────────────────────────────────────────────────────
const ProjectManagement = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isDeveloper = user?.role === 'developer';
  const [permanentDelete, setPermanentDelete] = useState(null);

  const [projects, setProjects] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [statsLoading, setStatsLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingProject, setEditingProject] = useState(null);
  const [dialogDefaults, setDialogDefaults] = useState({ level: 'main', parentId: '' });
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  // Main Project whose budget is open in the popup ({ _id, name, projectNumber })
  const [budgetFor, setBudgetFor] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [hierarchyProjects, setHierarchyProjects] = useState([]);

  const pagination = usePagination({
    defaultRowsPerPage: 100,
    resetDependencies: [search, statusFilter, typeFilter]
  });
  // Project Registry tree: paged on screen, 100 rows per page by default
  const [registryPage, setRegistryPage] = useState(0);
  const [registryRowsPerPage, setRegistryRowsPerPage] = useState(100);
  useEffect(() => { setRegistryPage(0); }, [search, statusFilter, typeFilter]);
  let registryTotal = 0;

  const loadProjects = useCallback(async () => {
    try {
      setLoading(true);
      const params = pagination.getApiParams();
      if (search) params.search = search;
      if (statusFilter) params.status = statusFilter;
      if (typeFilter) params.projectType = typeFilter;
      const res = await getProjects(params);
      setProjects(res.data?.data?.projects || []);
      if (res.data?.data?.pagination) pagination.setTotal(res.data.data.pagination.total);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load projects');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagination.page, pagination.rowsPerPage, search, statusFilter, typeFilter]);

  const loadStats = useCallback(async () => {
    try {
      setStatsLoading(true);
      const res = await getProjectStats();
      setStats(res.data?.data || null);
    } catch {
      // stats are non-critical
    } finally {
      setStatsLoading(false);
    }
  }, []);

  const loadHierarchyOptions = useCallback(async () => {
    try {
      // Whole registry for the Main → Sub tree (paged on screen)
      const res = await getProjects({ page: 1, limit: 5000 });
      setHierarchyProjects(res.data?.data?.projects || []);
    } catch {
      // parent dropdown can fall back to current page list
    }
  }, []);

  // After a status / type change from the list: reload rows, the stat cards and the parent lists
  const refreshAfterQuickChange = () => { loadProjects(); loadStats(); loadHierarchyOptions(); };

  useEffect(() => { loadProjects(); }, [loadProjects]);
  useEffect(() => { loadStats(); }, [loadStats]);
  useEffect(() => { loadHierarchyOptions(); }, [loadHierarchyOptions]);

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    setDeleting(true);
    try {
      await cancelProject(deleteConfirm._id);
      setSuccess('Project cancelled successfully');
      setDeleteConfirm(null);
      loadProjects();
      loadStats();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to cancel project');
    } finally {
      setDeleting(false);
    }
  };

  const progressColor = (pct) => pct >= 80 ? 'success' : pct >= 40 ? 'warning' : 'error';

  return (
    <Box sx={{ p: { xs: 1.5, sm: 3 }, bgcolor: 'grey.50', minHeight: '100%' }}>
      {/* Header */}
      <Paper
        elevation={0}
        sx={{
          mb: 3,
          p: 2.5,
          borderRadius: 2,
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: 'background.paper',
          borderLeft: '5px solid',
          borderLeftColor: 'primary.main'
        }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={2}>
          <Stack direction="row" alignItems="center" gap={2}>
            <Box sx={{ p: 1.5, bgcolor: 'rgba(25, 118, 210, 0.04)', borderRadius: 2, color: 'primary.main', display: 'flex', alignItems: 'center' }}>
              <ConstructionIcon sx={{ fontSize: 32 }} />
            </Box>
            <Box>
              <Typography variant="h5" fontWeight={700} sx={{ color: 'text.primary' }}>Project Registry</Typography>
              <Typography variant="body2" color="text.secondary">
                Create a Main Project, then add Sub Projects under it for full PM workflow.
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" gap={1.5} alignItems="center">
            <Tooltip title="Refresh Registry">
              <IconButton onClick={() => { loadProjects(); loadStats(); loadHierarchyOptions(); }} disabled={loading}>
                <RefreshIcon />
              </IconButton>
            </Tooltip>
            <Button
              variant="outlined"
              startIcon={<AddIcon />}
              onClick={() => {
                setEditingProject(null);
                setDialogDefaults({ level: 'sub', parentId: '' });
                loadHierarchyOptions();
                setDialogOpen(true);
              }}
              sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 1.5 }}
            >
              New Sub Project
            </Button>
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => {
                setEditingProject(null);
                setDialogDefaults({ level: 'main', parentId: '' });
                loadHierarchyOptions();
                setDialogOpen(true);
              }}
              sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 1.5 }}
            >
              New Main Project
            </Button>
          </Stack>
        </Stack>
      </Paper>

      {/* Budget approval check for sublet contracts: banner while off; developer gets the switch */}
      <BudgetGateBanner />

      {/* Alerts */}
      {error && <Alert severity="error" onClose={() => setError('')} sx={{ mb: 2 }}>{error}</Alert>}
      {success && <Alert severity="success" onClose={() => setSuccess('')} sx={{ mb: 2 }}>{success}</Alert>}

      {/* Stat Cards */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        {statsLoading ? (
          [0, 1, 2, 3].map(i => (
            <Grid item xs={12} sm={6} md={3} key={i}>
              <Card variant="outlined" sx={{ borderRadius: 2 }}><CardContent><Skeleton height={80} /></CardContent></Card>
            </Grid>
          ))
        ) : stats && (
          <>
            <Grid item xs={12} sm={6} md={3}>
              <StatCard 
                label="Total Projects" 
                value={stats.totalProjects} 
                color="primary.main"
                icon={<FolderIcon />}
                subtitle={`${stats.planning || 0} planning`} 
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <StatCard 
                label="Active Projects" 
                value={stats.active || 0} 
                color="success.main"
                icon={<ActiveIcon />}
                subtitle={`${stats.onHold || 0} on hold`} 
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <StatCard 
                label="Completed" 
                value={stats.completed || 0} 
                color="info.main"
                icon={<CompleteIcon />}
                subtitle={`${stats.draft || 0} in draft`} 
              />
            </Grid>
            <Grid item xs={12} sm={6} md={3}>
              <StatCard 
                label="Total Spent" 
                value={fmt(stats.totalSpent)}
                color="warning.main" 
                icon={<MoneyIcon />}
                subtitle="Recorded project expenses" 
              />
            </Grid>
          </>
        )}
      </Grid>

      {/* Filters */}
      <Card variant="outlined" sx={{ mb: 3, borderRadius: 2 }}>
        <CardContent>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} md={5}>
              <TextField fullWidth size="small" placeholder="Search by name, client, society, sector…"
                value={search} onChange={(e) => setSearch(e.target.value)} />
            </Grid>
            <Grid item xs={12} md={3}>
              <FormControl fullWidth size="small">
                <InputLabel>Status</InputLabel>
                <Select value={statusFilter} label="Status" onChange={(e) => setStatusFilter(e.target.value)}>
                  <MenuItem value="">All Statuses</MenuItem>
                  {PROJECT_STATUSES.map(s => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} md={3}>
              <FormControl fullWidth size="small">
                <InputLabel>Type</InputLabel>
                <Select value={typeFilter} label="Type" onChange={(e) => setTypeFilter(e.target.value)}>
                  <MenuItem value="">All Types</MenuItem>
                  {PROJECT_TYPES.map(t => <MenuItem key={t} value={t}>{t}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} md={1}>
              <Button fullWidth size="small" variant="outlined"
                onClick={() => { setSearch(''); setStatusFilter(''); setTypeFilter(''); }}>
                Clear
              </Button>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Projects Table */}
      <Card variant="outlined" sx={{ borderRadius: 2 }}>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          <TableContainer sx={{ borderRadius: 2 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>#</TableCell>
                  <TableCell sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>Project Directory</TableCell>
                  <TableCell sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>Type</TableCell>
                  <TableCell sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>Status</TableCell>
                  <TableCell sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>Budget</TableCell>
                  <TableCell sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>Progress</TableCell>
                  <TableCell sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>Actual Spent</TableCell>
                  <TableCell sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>Expected Timeline</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, color: 'text.secondary', bgcolor: 'grey.50', py: 1.5 }}>Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 9 }).map((__, j) => (
                        <TableCell key={j}><Skeleton /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : projects.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} align="center" sx={{ py: 6 }}>
                      <TrendingIcon sx={{ fontSize: 48, color: 'grey.300', mb: 1, display: 'block', mx: 'auto' }} />
                      <Typography color="text.secondary">No projects found</Typography>
                      <Button
                        variant="outlined"
                        startIcon={<AddIcon />}
                        sx={{ mt: 2 }}
                        onClick={() => {
                          setEditingProject(null);
                          setDialogDefaults({ level: 'main', parentId: '' });
                          setDialogOpen(true);
                        }}
                      >
                        Create your first Main Project
                      </Button>
                    </TableCell>
                  </TableRow>
                ) : (
                  (() => {
                    // Prefer full hierarchy list so Main → Sub nesting stays intact.
                    const raw = hierarchyProjects.length ? hierarchyProjects : projects;
                    const q = (search || '').trim().toLowerCase();
                    const matchesFilter = (p) => {
                      if (statusFilter && p.status !== statusFilter) return false;
                      if (typeFilter && p.projectType !== typeFilter) return false;
                      if (!q) return true;
                      return [p.name, p.projectNumber, p.society, p.sector, p.street, p.projectType]
                        .filter(Boolean)
                        .some((v) => String(v).toLowerCase().includes(q));
                    };

                    // Keep ancestors of matches so the tree still makes sense when filtering.
                    const byIdAll = new Map(raw.map((p) => [String(p._id), p]));
                    const keep = new Set();
                    raw.forEach((p) => {
                      if (!matchesFilter(p)) return;
                      keep.add(String(p._id));
                      let parentId = getParentId(p);
                      while (parentId && byIdAll.has(parentId)) {
                        keep.add(parentId);
                        parentId = getParentId(byIdAll.get(parentId));
                      }
                    });
                    const source = raw.filter((p) => keep.has(String(p._id)));

                    const byId = new Map(source.map((p) => [String(p._id), p]));
                    const childrenByParent = new Map();
                    const roots = [];

                    source.forEach((p) => {
                      const parentId = getParentId(p);
                      if (parentId && byId.has(parentId)) {
                        if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
                        childrenByParent.get(parentId).push(p);
                      } else {
                        roots.push(p);
                      }
                    });

                    const sortNodes = (nodes) => [...nodes].sort((a, b) => {
                      const la = getHierarchyLevel(a) === 'main' ? 0 : 1;
                      const lb = getHierarchyLevel(b) === 'main' ? 0 : 1;
                      if (la !== lb) return la - lb;
                      return String(a.name || '').localeCompare(String(b.name || ''));
                    });

                    const levelChip = (level) => (
                      level === 'main'
                        ? { label: 'Main', color: 'primary' }
                        : { label: 'Sub', color: 'default' }
                    );

                    const renderRow = (project, depth = 0) => {
                      const pct = project.overallProgress || 0;
                      const level = getHierarchyLevel(project);
                      const chip = levelChip(level);
                      const borderColor = level === 'main' ? '#1976d2' : 'transparent';

                      return (
                        <TableRow
                          key={project._id}
                          hover
                          sx={{
                            '& td': { py: 1.3 },
                            borderLeft: borderColor !== 'transparent' ? `4px solid ${borderColor}` : 'none',
                            bgcolor: level === 'main'
                              ? 'rgba(25, 118, 210, 0.03)'
                              : depth > 0
                              ? 'rgba(0, 0, 0, 0.01)'
                              : 'inherit'
                          }}
                        >
                          <TableCell>
                            <Typography variant="caption" color="text.secondary" fontFamily="monospace" fontWeight={500}>
                              {project.projectNumber}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <Box sx={{ pl: depth * 2.5 }}>
                              <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap">
                                {depth > 0 && (
                                  <Typography color="text.disabled" sx={{ fontSize: '0.75rem', fontFamily: 'monospace', fontWeight: 700 }}>
                                    └─
                                  </Typography>
                                )}
                                <Typography
                                  variant="body2"
                                  fontWeight={level === 'main' ? 700 : 500}
                                  color={level === 'main' ? 'primary.main' : 'text.primary'}
                                >
                                  {project.name}
                                </Typography>
                                <Chip
                                  label={chip.label}
                                  size="small"
                                  color={chip.color}
                                  sx={{ height: 18, fontSize: '0.65rem', fontWeight: 600, borderRadius: 1 }}
                                />
                              </Stack>
                              {(project.sector || project.society || project.street || project.side) && (
                                <Typography variant="caption" color="text.secondary" display="block" sx={{ pl: depth > 0 ? 2.5 : 0 }}>
                                  {[
                                    [project.society, multiSectorsOf(project) ? '' : project.sector].filter(Boolean).join(' — '),
                                    sizeText(project),
                                    project.street,
                                    sideLabel(project.side)
                                  ].filter(Boolean).join(' · ')}
                                </Typography>
                              )}
                              {multiSectorsOf(project) && (
                                <Stack direction="row" gap={0.5} flexWrap="wrap" sx={{ pl: depth > 0 ? 2.5 : 0, mt: 0.5 }}>
                                  {multiSectorsOf(project).map((sec) => (
                                    <Chip key={sec} label={sec} size="small" variant="outlined"
                                      sx={{ height: 20, fontSize: '0.7rem', borderRadius: 1 }} />
                                  ))}
                                </Stack>
                              )}
                            </Box>
                          </TableCell>
                          <TableCell>
                            {level === 'main' ? (
                              <ProjectTypeMenu project={project} onChanged={refreshAfterQuickChange} />
                            ) : (
                              <Stack gap={0.5} alignItems="flex-start">
                                <Typography variant="body2">{project.projectType || '—'}</Typography>
                                {project.contractBasis && <ContractTypeTag type={project.contractBasis} />}
                                {project.contractType && <Chip size="small" variant="outlined" label={project.contractType} />}
                              </Stack>
                            )}
                          </TableCell>
                          <TableCell>
                            <ProjectStatusMenu
                              project={project}
                              onChanged={refreshAfterQuickChange}
                              subCount={level === 'main' && hierarchyProjects.length
                                ? hierarchyProjects.filter((h) => String(h.parentProject?._id || h.parentProject) === String(project._id) && h.status !== 'Cancelled').length
                                : undefined}
                            />
                          </TableCell>
                          <TableCell sx={{ minWidth: 150 }}>
                            <BudgetCell
                              project={project}
                              level={level}
                              mains={hierarchyProjects.length ? hierarchyProjects : projects}
                              subsOf={(mainId) => (hierarchyProjects.length ? hierarchyProjects : projects)
                                .filter((h) => String(h.parentProject?._id || h.parentProject) === String(mainId) && h.status !== 'Cancelled')}
                              onOpen={() => setBudgetFor(level === 'main'
                                ? project
                                : (hierarchyProjects.find((h) => String(h._id) === getParentId(project)) || { _id: getParentId(project), name: project.parentProject?.name || 'Main Project' }))}
                            />
                          </TableCell>
                          <TableCell sx={{ minWidth: 130 }}>
                            <Stack spacing={0.5}>
                              <Typography variant="caption">{pct}%</Typography>
                              <LinearProgress
                                variant="determinate"
                                value={pct}
                                color={progressColor(pct)}
                                sx={{ height: 6, borderRadius: 3 }}
                              />
                            </Stack>
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2">
                              {fmt(project.totalActualSpent)}
                            </Typography>
                          </TableCell>
                          <TableCell sx={{ minWidth: 110 }}>
                            {project.startDate && (
                              <Typography variant="caption" display="block">
                                Start: {dayjs(project.startDate).format('DD MMM YY')}
                              </Typography>
                            )}
                            {project.expectedEndDate && (
                              <Typography variant="caption" display="block" color={
                                dayjs(project.expectedEndDate).isBefore(dayjs()) && project.status === 'Active'
                                  ? 'error.main' : 'text.secondary'
                              }>
                                End: {dayjs(project.expectedEndDate).format('DD MMM YY')}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="right">
                            <Stack direction="row" spacing={0.5} justifyContent="flex-end" alignItems="center">
                              {level === 'main' && (
                                <Tooltip title="Add Sub Project under this Main Project">
                                  <Button
                                    size="small"
                                    disableElevation
                                    startIcon={<AddIcon sx={{ fontSize: '16px !important' }} />}
                                    sx={{
                                      // Soft tinted pill, same height as the icon buttons beside it
                                      height: 30, px: 1.5, borderRadius: 999, whiteSpace: 'nowrap',
                                      textTransform: 'none', fontSize: 13, fontWeight: 700, letterSpacing: 0.1,
                                      color: 'primary.main', bgcolor: 'rgba(25,118,210,0.08)',
                                      border: '1px solid rgba(25,118,210,0.18)',
                                      '& .MuiButton-startIcon': { mr: 0.5 },
                                      transition: 'background-color .15s, color .15s, box-shadow .15s',
                                      '&:hover': { bgcolor: 'primary.main', color: 'primary.contrastText', borderColor: 'primary.main', boxShadow: '0 4px 10px rgba(25,118,210,0.25)' }
                                    }}
                                    onClick={() => {
                                      setEditingProject(null);
                                      setDialogDefaults({ level: 'sub', parentId: project._id });
                                      loadHierarchyOptions();
                                      setDialogOpen(true);
                                    }}
                                  >
                                    Sub project
                                  </Button>
                                </Tooltip>
                              )}
                              {level === 'main' && (
                                <Tooltip title="Budget">
                                  <IconButton size="small" sx={{ color: '#0f766e' }} onClick={() => setBudgetFor(project)}>
                                    <BudgetIcon fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              )}
                              <Tooltip title="View Detail">
                                <IconButton size="small" color="primary"
                                  onClick={() => {
                                    localStorage.setItem('pmLastProjectId', project._id);
                                    if (getParentId(project)) {
                                      localStorage.setItem('pmLastSubProjectId', project._id);
                                    }
                                    navigate(`/general/project-management/${project._id}`);
                                  }}>
                                  <ViewIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title="Edit">
                                <IconButton size="small"
                                  onClick={() => {
                                    setEditingProject(project);
                                    setDialogDefaults({ level: 'main', parentId: '' });
                                    loadHierarchyOptions();
                                    setDialogOpen(true);
                                  }}>
                                  <EditIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title="Cancel Project">
                                <IconButton size="small" color="error"
                                  onClick={() => setDeleteConfirm(project)}>
                                  <DeleteIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              {isDeveloper && (
                                <Tooltip title={level === 'main' ? 'Delete permanently with all Sub Projects (Developer)' : 'Delete permanently (Developer)'}>
                                  <IconButton size="small" color="error"
                                    onClick={() => setPermanentDelete(project)}>
                                    <DeleteForeverIcon fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              )}
                            </Stack>
                          </TableCell>
                        </TableRow>
                      );
                    };

                    const rows = [];
                    const walk = (nodes, depth) => {
                      sortNodes(nodes).forEach((node) => {
                        rows.push(renderRow(node, depth));
                        const kids = childrenByParent.get(String(node._id)) || [];
                        if (kids.length) walk(kids, depth + 1);
                      });
                    };
                    walk(roots, 0);

                    registryTotal = rows.length;
                    const start = registryPage * registryRowsPerPage;
                    // Page past the end (e.g. after filtering) → show the last page
                    if (start >= rows.length && rows.length) {
                      const last = Math.max(0, Math.ceil(rows.length / registryRowsPerPage) - 1);
                      return rows.slice(last * registryRowsPerPage, last * registryRowsPerPage + registryRowsPerPage);
                    }
                    return rows.slice(start, start + registryRowsPerPage);
                  })()
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {!loading && hierarchyProjects.length > 0 && registryTotal > 0 && (
            <TablePaginationWrapper
              page={Math.min(registryPage, Math.max(0, Math.ceil(registryTotal / registryRowsPerPage) - 1))}
              rowsPerPage={registryRowsPerPage}
              total={registryTotal}
              onPageChange={(_e, p) => setRegistryPage(p)}
              onRowsPerPageChange={(e) => { setRegistryRowsPerPage(parseInt(e.target.value, 10)); setRegistryPage(0); }}
              rowsPerPageOptions={[100, 250, 500]}
            />
          )}
          {!loading && !hierarchyProjects.length && projects.length > 0 && (
            <TablePaginationWrapper
              page={pagination.page}
              rowsPerPage={pagination.rowsPerPage}
              total={pagination.total}
              onPageChange={pagination.handleChangePage}
              onRowsPerPageChange={pagination.handleChangeRowsPerPage}
              rowsPerPageOptions={[100, 250, 500]}
            />
          )}
        </CardContent>
      </Card>

      {/* Budget of a Main Project, worked on right here: prepare, send, approve, revise, print */}
      <Dialog
        open={Boolean(budgetFor)} onClose={() => setBudgetFor(null)} maxWidth="lg" fullWidth scroll="paper"
        PaperProps={{ sx: { borderRadius: 3, bgcolor: 'grey.100', maxHeight: 'calc(100% - 32px)' } }}
      >
        {budgetFor && (
          <>
            <Stack direction="row" alignItems="center" gap={1.5} sx={{ px: 3, py: 1.75, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
              <Box sx={{ width: 36, height: 36, borderRadius: 2, display: 'grid', placeItems: 'center', bgcolor: 'rgba(15,118,110,0.1)', color: '#0f766e' }}>
                <BudgetIcon fontSize="small" />
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="h6" fontWeight={800} noWrap>{budgetFor.name} — Budget</Typography>
                {budgetFor.projectNumber && <Typography variant="caption" color="text.secondary">{budgetFor.projectNumber}</Typography>}
              </Box>
              <Button size="small" onClick={() => navigate(`/general/project-management/${budgetFor._id}`)} sx={{ textTransform: 'none' }}>Open project</Button>
              <IconButton onClick={() => setBudgetFor(null)}><CancelIcon /></IconButton>
            </Stack>
            <DialogContent sx={{ p: { xs: 1.5, sm: 2.5 } }}>
              <ProjectBudgetPanel key={budgetFor._id} project={budgetFor} onRefresh={refreshAfterQuickChange} />
            </DialogContent>
          </>
        )}
      </Dialog>

      {/* Create / Edit Dialog */}
      <ProjectFormDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onSaved={() => {
          loadProjects();
          loadStats();
          loadHierarchyOptions();
          setSuccess(editingProject ? 'Project updated' : 'Project created');
        }}
        editing={editingProject}
        allProjects={hierarchyProjects.length ? hierarchyProjects : projects}
        defaultLevel={dialogDefaults.level}
        defaultParentId={dialogDefaults.parentId}
      />

      {/* Cancel Confirmation */}
      <Dialog open={!!deleteConfirm} onClose={() => setDeleteConfirm(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel Project?</DialogTitle>
        <DialogContent>
          <Typography>
            Are you sure you want to cancel <strong>{deleteConfirm?.name}</strong>?
            This will mark the project as Cancelled and cannot be undone easily.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteConfirm(null)} disabled={deleting}>Keep Project</Button>
          <Button variant="contained" color="error" onClick={handleDelete} disabled={deleting}
            startIcon={deleting ? <CircularProgress size={16} /> : <DeleteIcon />}>
            {deleting ? 'Cancelling…' : 'Yes, Cancel Project'}
          </Button>
        </DialogActions>
      </Dialog>

      <PermanentDeleteProjectDialog
        project={permanentDelete}
        onClose={() => setPermanentDelete(null)}
        onDeleted={(message) => {
          setPermanentDelete(null);
          setSuccess(message);
          loadProjects();
          loadStats();
          loadHierarchyOptions();
        }}
      />
    </Box>
  );
};

export default ProjectManagement;
