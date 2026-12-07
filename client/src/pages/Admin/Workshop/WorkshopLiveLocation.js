import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Box, Button, LinearProgress, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { MyLocation as LocationIcon } from '@mui/icons-material';
import workshopApi, { errMsg } from './workshopApi';
import { PageHead, Plate, StatusPill, usePaged } from './workshopUi';

const field = (loc, ...names) => names.map((n) => loc?.[n]).find((x) => x !== undefined && x !== null && x !== '');

/** Vehicles linked to Trakker; ask Trakker for the last position of each. */
export default function WorkshopLiveLocation() {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [loc, setLoc] = useState({});
  const [pageRows, pageRowsPager] = usePaged(rows);

  useEffect(() => {
    workshopApi.vehicles({}).then((r) => setRows(r.data.filter((v) => v.trakkerDeviceId && v.trakkerPhone))).catch((e) => setError(errMsg(e)));
  }, []);

  const get = (v) => {
    setLoc((m) => ({ ...m, [v._id]: { loading: true } }));
    workshopApi.location(v._id)
      .then((r) => setLoc((m) => ({ ...m, [v._id]: { data: r.data.location } })))
      .catch((e) => setLoc((m) => ({ ...m, [v._id]: { error: errMsg(e) } })));
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead title="Live location" sub="Vehicles with a Trakker device · full tracking (trips, idle, overspeed, geofence) comes with the Tracking section"
        actions={rows?.length ? <Button variant="contained" startIcon={<LocationIcon />} onClick={() => rows.forEach(get)}>Get all locations</Button> : null} />
      {error && <Alert severity="error">{error}</Alert>}
      {!rows ? <LinearProgress /> : !rows.length ? (
        <Alert severity="info">No vehicle has a Trakker device yet. Open a vehicle, click Edit and enter its Trakker phone and device ID.</Alert>
      ) : (
        <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Vehicle</TableCell><TableCell>Status</TableCell><TableCell>Device</TableCell><TableCell>Last position</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {pageRows.map((v) => {
                const s = loc[v._id] || {};
                const lat = field(s.data, 'Latitude', 'latitude', 'Lat');
                const lng = field(s.data, 'Longitude', 'longitude', 'Lng', 'Lon');
                const place = field(s.data, 'Location', 'Address', 'location', 'address');
                const time = field(s.data, 'GpsTime', 'DateTime', 'Time', 'LastUpdate');
                return (
                  <TableRow key={v._id}>
                    <TableCell sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/vehicles/${v._id}?tab=location`)}><Plate>{v.plate}</Plate> {v.name}</TableCell>
                    <TableCell><StatusPill status={v.status} /></TableCell>
                    <TableCell>{v.trakkerDeviceId}</TableCell>
                    <TableCell>
                      {s.loading && 'Asking Trakker…'}
                      {s.error && <Typography color="error" variant="body2">{s.error}</Typography>}
                      {s.data && <>{place || (lat ? `${lat}, ${lng}` : 'No position')}{time ? <Typography variant="caption" color="text.secondary" display="block">{String(time)}</Typography> : null}</>}
                    </TableCell>
                    <TableCell align="right">
                      {lat && lng ? <Button size="small" href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noopener noreferrer">Map</Button> : null}
                      <Button size="small" onClick={() => get(v)} disabled={s.loading}>Refresh</Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {pageRowsPager}
        </Box>
      )}
    </Box>
  );
}
