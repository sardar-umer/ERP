import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, LinearProgress, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { Add as AddIcon, FileDownload as ExportIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import VehicleFormDialog from './VehicleFormDialog';
import { attentionPill } from './WorkshopVehicles';
import { PageHead, Plate, Section, StatusPill, Tiles, conditionPill, nf } from './workshopUi';

const GROUPS = ['SGC Squad Vehicles', 'SGC Admin Vehicles (26-11-26)', 'Employee / Out Station'];

/** SGC Personal Squad vehicles, grouped as in the squad sheet. Needs the admin › workshop_personal_squad permission. */
export default function WorkshopPersonalSquad() {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(false);

  useEffect(() => {
    workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {});
    workshopApi.vehicles({ category: 'squad' }).then((r) => setRows(r.data)).catch((e) => setError(errMsg(e, 'Could not load Personal Squad')));
  }, []);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows || []).filter((v) => !q || [v.plate, v.name, v.make, v.model, v.colour, v.squad?.ownership, v.group].some((x) => String(x || '').toLowerCase().includes(q)));
  }, [rows, search]);
  const groups = useMemo(() => [...GROUPS, ...new Set(list.map((v) => v.group || 'Other').filter((g) => !GROUPS.includes(g)))], [list]);

  if (meta && !meta.canSeeSquad) return <Box sx={{ p: 3 }}><Alert severity="warning">You do not have access to Personal Squad. Ask an administrator to tick “Workshop Personal Squad” on your role.</Alert></Box>;
  if (error) return <Box sx={{ p: 3 }}><Alert severity="error">{error}</Alert></Box>;
  if (!rows) return <Box sx={{ p: 3 }}><LinearProgress /></Box>;

  const cond = (k) => rows.filter((v) => String(v.squad?.condition || '').toLowerCase().startsWith(k)).length;
  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet(list.map((v) => ({
      Group: v.group, Sr: v.squad?.sr ?? '', 'Vehicle no.': v.plate, 'Reg (city)': v.squad?.regCity || '', Class: v.squad?.cls || '', Model: v.year || '', Colour: v.colour,
      Make: v.make, 'Running (KM)': v.reading, Ownership: v.squad?.ownership || '', Condition: v.squad?.condition || '', Status: v.status, Remarks: [v.squad?.sheetRemarks, v.remarks].filter(Boolean).join(' · ')
    })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Personal Squad'); XLSX.writeFile(wb, 'personal-squad.xlsx');
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Personal Squad"
        sub="SGC vehicles from the Personal Squad sheet · visible only to roles with the Personal Squad permission"
        actions={[
          <TextField key="s" size="small" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />,
          <Button key="x" startIcon={<ExportIcon />} onClick={exportXlsx}>Excel</Button>,
          meta?.canCreate && <Button key="a" variant="contained" startIcon={<AddIcon />} onClick={() => setForm(true)}>Add vehicle</Button>
        ].filter(Boolean)}
      />
      <Tiles items={[
        ['Personal Squad vehicles', rows.length, 'all groups'],
        ...GROUPS.map((g) => [g.replace(' (26-11-26)', ''), rows.filter((v) => v.group === g).length, '']),
        ['Condition', `${cond('good')} good`, `${cond('avg') + cond('average')} average · ${cond('below')} below average`, cond('below') ? 'due' : 'ok']
      ]} />
      {groups.map((g) => {
        const items = list.filter((v) => (v.group || 'Other') === g).sort((a, b) => (a.squad?.sr ?? 999) - (b.squad?.sr ?? 999));
        if (!items.length) return null;
        return (
          <Section key={g} title={g} sub={`${items.length} vehicle(s)`}>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell align="right">Sr</TableCell><TableCell>Vehicle no.</TableCell><TableCell>Reg (city)</TableCell><TableCell>Class</TableCell><TableCell align="right">Model</TableCell>
                    <TableCell>Colour</TableCell><TableCell>Make</TableCell><TableCell align="right">Running (KM)</TableCell><TableCell>Ownership</TableCell><TableCell>Condition</TableCell>
                    <TableCell>Remarks</TableCell><TableCell>Status</TableCell><TableCell>Service</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {items.map((v) => (
                    <TableRow key={v._id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/vehicles/${v._id}`)}>
                      <TableCell align="right">{v.squad?.sr ?? '—'}</TableCell>
                      <TableCell><Plate>{v.plate}</Plate></TableCell>
                      <TableCell>{v.squad?.regCity || '—'}</TableCell>
                      <TableCell>{v.squad?.cls || '—'}</TableCell>
                      <TableCell align="right">{v.year || '—'}</TableCell>
                      <TableCell>{v.colour || '—'}</TableCell>
                      <TableCell>{v.make || '—'}</TableCell>
                      <TableCell align="right">{v.reading ? nf(v.reading) : '—'}</TableCell>
                      <TableCell>{v.squad?.ownership || '—'}</TableCell>
                      <TableCell>{conditionPill(v.squad?.condition)}</TableCell>
                      <TableCell sx={{ maxWidth: 260 }}><Typography variant="caption" color={v.remarks ? 'warning.dark' : 'text.secondary'}>{[v.squad?.sheetRemarks, v.remarks].filter(Boolean).join(' · ') || '—'}</Typography></TableCell>
                      <TableCell><StatusPill status={v.status} /></TableCell>
                      <TableCell>{attentionPill(v)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
          </Section>
        );
      })}
      <VehicleFormDialog open={form} meta={meta} defaultCategory="squad" onClose={() => setForm(false)} onSaved={(v) => navigate(`/admin/workshop/vehicles/${v._id}`)} />
    </Box>
  );
}
