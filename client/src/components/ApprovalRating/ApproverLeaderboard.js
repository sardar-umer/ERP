import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Grid, Typography, Avatar, Chip, Table, TableHead, TableRow, TableCell, TableBody,
  TableSortLabel, TextField, InputAdornment, IconButton, Tooltip, Skeleton, Alert, Button
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import {
  Search, Refresh, EmojiEvents, TrendingUp, TrendingDown, TrendingFlat, WarningAmber, Groups, Star as StarIcon,
  ChevronRight, ExpandMore, ExpandLess
} from '@mui/icons-material';
import moment from 'moment';
import api from '../../services/api';
import { getImageUrl } from '../../utils/imageService';
import RatingStars from './RatingStars';
import { GOLD, formatHours, ratingLabel, ratingColor, ratingTone, scoreColor, RATING_BANDS } from './ratingUtils';

const MEDALS = {
  1: { color: '#F5B301', ring: 'linear-gradient(135deg, #FFE082, #F5B301 60%, #C98A00)', label: '1st' },
  2: { color: '#B0BEC5', ring: 'linear-gradient(135deg, #ECEFF1, #B0BEC5 60%, #78909C)', label: '2nd' },
  3: { color: '#D7884A', ring: 'linear-gradient(135deg, #FFCC99, #D7884A 60%, #A0522D)', label: '3rd' }
};

const initials = (name) => String(name || '?').split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

function PersonAvatar({ person, size = 40, ring }) {
  const avatar = (
    <Avatar
      src={person.profileImage ? getImageUrl(person.profileImage) : undefined}
      sx={{ width: size, height: size, fontWeight: 700, fontSize: size * 0.36, bgcolor: '#3949AB', color: '#fff' }}
    >
      {initials(person.name)}
    </Avatar>
  );
  if (!ring) return avatar;
  return <Box sx={{ p: '3px', borderRadius: '50%', background: ring, display: 'inline-flex' }}>{avatar}</Box>;
}

function Change({ value }) {
  if (value == null) return <Typography variant="caption" color="text.disabled">—</Typography>;
  const up = value > 0.04;
  const down = value < -0.04;
  const Icon = up ? TrendingUp : down ? TrendingDown : TrendingFlat;
  const color = up ? '#2E7D32' : down ? '#C62828' : 'text.secondary';
  return (
    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, color, fontWeight: 700, fontSize: 13 }}>
      <Icon sx={{ fontSize: 18 }} />
      {up ? `+${value.toFixed(1)}` : down ? value.toFixed(1) : '0.0'}
    </Box>
  );
}

/** One podium place */
function PodiumCard({ person, place, onOpen }) {
  const theme = useTheme();
  const medal = MEDALS[place];
  const first = place === 1;
  return (
    <Card
      onClick={() => onOpen(person)}
      sx={{
        cursor: 'pointer',
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 4,
        textAlign: 'center',
        mt: { xs: 0, md: first ? 0 : 3 },
        border: `1px solid ${alpha(medal.color, 0.5)}`,
        background: theme.palette.mode === 'dark'
          ? `linear-gradient(180deg, ${alpha(medal.color, 0.22)} 0%, ${theme.palette.background.paper} 70%)`
          : `linear-gradient(180deg, ${alpha(medal.color, 0.2)} 0%, #fff 70%)`,
        boxShadow: first ? `0 14px 34px ${alpha(medal.color, 0.35)}` : `0 8px 22px ${alpha(medal.color, 0.2)}`,
        transition: 'transform .2s ease, box-shadow .2s ease',
        '&:hover': { transform: 'translateY(-4px)', boxShadow: `0 18px 40px ${alpha(medal.color, 0.4)}` }
      }}
    >
      <CardContent sx={{ p: first ? 3 : 2.5 }}>
        <Box sx={{ position: 'relative', display: 'inline-block', mb: 1 }}>
          <PersonAvatar person={person} size={first ? 84 : 68} ring={medal.ring} />
          <Box sx={{
            position: 'absolute', bottom: -6, left: '50%', transform: 'translateX(-50%)',
            px: 1, py: 0.1, borderRadius: 3, background: medal.ring, color: '#3E2723',
            fontWeight: 900, fontSize: 12, boxShadow: '0 2px 6px rgba(0,0,0,0.25)'
          }}>
            {medal.label}
          </Box>
        </Box>
        {first && <EmojiEvents sx={{ position: 'absolute', top: 12, right: 12, color: GOLD, fontSize: 30 }} />}
        <Typography sx={{ fontWeight: 800, fontSize: first ? 18 : 16, mt: 1 }} noWrap>{person.name}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>
          {person.position || person.department || '—'}
        </Typography>
        <Typography sx={{ fontSize: first ? 40 : 32, fontWeight: 900, lineHeight: 1.1, mt: 1, color: medal.color === '#B0BEC5' ? 'text.primary' : medal.color }}>
          {person.rating.toFixed(1)}
        </Typography>
        <RatingStars value={person.stars} size={first ? 24 : 20} />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          {person.actions} actions
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          avg {formatHours(person.factors.speed.avgHours)}
        </Typography>
      </CardContent>
    </Card>
  );
}

function SummaryTile({ icon: Icon, label, value, sub, color }) {
  const theme = useTheme();
  return (
    <Box sx={{
      p: 2, borderRadius: 3, height: '100%',
      bgcolor: alpha(color, theme.palette.mode === 'dark' ? 0.15 : 0.07),
      border: `1px solid ${alpha(color, 0.25)}`
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color }}>
        <Icon sx={{ fontSize: 20 }} />
        <Typography variant="caption" sx={{ fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase' }}>{label}</Typography>
      </Box>
      <Typography sx={{ fontSize: 28, fontWeight: 900, lineHeight: 1.2, mt: 0.5 }}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Box>
  );
}

/** Why someone needs attention, in plain words */
const attentionReasons = (p) => {
  const reasons = [];
  const f = p.factors;
  if (f.backlog.overdue >= 3) reasons.push(`${f.backlog.overdue} overdue on desk`);
  if (f.speed.avgHours != null && f.speed.avgHours > 18) reasons.push(`avg ${formatHours(f.speed.avgHours)}`);
  if (f.quality.overturnPct >= 10) reasons.push(`${f.quality.overturnPct}% overturned`);
  if (f.reasons.rejections && f.reasons.withReason < f.reasons.rejections) reasons.push('rejections without reason');
  return reasons;
};

const COLUMNS = [
  { key: 'rank', label: '#', sort: (p) => p.rank ?? 9999 },
  { key: 'name', label: 'Approver', sort: (p) => p.name.toLowerCase() },
  { key: 'rating', label: 'Rating', sort: (p) => p.rating ?? -1 },
  { key: 'change', label: 'vs last month', sort: (p) => p.change ?? -99 },
  { key: 'speed', label: 'Avg time', sort: (p) => p.factors.speed.avgHours ?? 9999 },
  { key: 'overdue', label: 'Overdue', sort: (p) => p.factors.backlog.overdue },
  { key: 'overturned', label: 'Overturned', sort: (p) => p.factors.quality.overturnPct },
  { key: 'actions', label: 'Actions', sort: (p) => p.actions }
];

/**
 * CEO dashboard → Approver Ratings: podium, people needing attention and the full ranking.
 */
export default function ApproverLeaderboard() {
  const theme = useTheme();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [sort, setSort] = useState({ key: 'rank', dir: 'asc' });

  const load = useCallback(async (refresh = false) => {
    try {
      if (refresh) setRefreshing(true);
      const res = refresh ? await api.post('/approver-ratings/refresh') : await api.get('/approver-ratings');
      setData(res.data?.data || null);
      setError(null);
    } catch (err) {
      setError(err?.response?.data?.message || err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const open = (p) => navigate(`/approval-ratings/${p.userId}`);

  const rated = useMemo(() => (data?.results || []).filter((p) => p.enoughData), [data]);
  const unrated = useMemo(() => (data?.results || []).filter((p) => !p.enoughData), [data]);

  const summary = useMemo(() => {
    if (!rated.length) return null;
    const avg = rated.reduce((s, p) => s + p.rating, 0) / rated.length;
    const overdue = rated.reduce((s, p) => s + p.factors.backlog.overdue, 0);
    const avgHours = rated.reduce((s, p) => s + (p.factors.speed.avgHours || 0), 0) / rated.length;
    const bands = RATING_BANDS.map((b) => ({ band: b.label, color: b.main, count: rated.filter((p) => ratingTone(p.rating) === b).length }));
    return { avg, overdue, avgHours, bands };
  }, [rated]);

  const attention = useMemo(() => rated
    .map((p) => ({ ...p, reasons: attentionReasons(p) }))
    .filter((p) => p.rating < 3 || p.factors.backlog.overdue >= 3)
    .sort((a, b) => a.rating - b.rating)
    .slice(0, 6), [rated]);

  /** Rated approvers first; the ones not yet rated sit below them and open with "See all" */
  const { ratedRows, unratedRows } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const match = (p) => !q
      || p.name.toLowerCase().includes(q)
      || String(p.position || '').toLowerCase().includes(q)
      || String(p.department || '').toLowerCase().includes(q);
    const col = COLUMNS.find((c) => c.key === sort.key) || COLUMNS[0];
    const order = (list) => list.filter(match).sort((a, b) => {
      const x = col.sort(a);
      const y = col.sort(b);
      const cmp = x < y ? -1 : x > y ? 1 : 0;
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return { ratedRows: order(rated.slice()), unratedRows: order(unrated.slice()) };
  }, [rated, unrated, search, sort]);
  // While searching, matches from both groups show
  const unratedOpen = showAll || Boolean(search.trim());

  const toggleSort = (key) => setSort((s) => ({
    key,
    dir: s.key === key ? (s.dir === 'asc' ? 'desc' : 'asc') : (['rank', 'name', 'speed'].includes(key) ? 'asc' : 'desc')
  }));

  const renderRow = (p) => {
    const f = p.factors;
    return (
      <TableRow key={p.userId} hover onClick={() => open(p)} sx={{ cursor: 'pointer', opacity: p.enoughData ? 1 : 0.65 }}>
        <TableCell sx={{ fontWeight: 900, color: MEDALS[p.rank]?.color || 'text.secondary', fontSize: 15 }}>
          {p.rank ?? '—'}
        </TableCell>
        <TableCell>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <PersonAvatar person={p} size={34} ring={MEDALS[p.rank]?.ring} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{p.name}</Typography>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block', maxWidth: 260 }}>
                {[p.position, p.department].filter(Boolean).join(' · ') || '—'}
              </Typography>
            </Box>
          </Box>
        </TableCell>
        <TableCell sx={{ whiteSpace: 'nowrap' }}>
          {p.enoughData ? (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography sx={{ fontWeight: 900, color: ratingColor(p.rating), width: 30 }}>{p.rating.toFixed(1)}</Typography>
              <RatingStars value={p.stars} size={17} animate={false} />
            </Box>
          ) : (
            <Chip size="small" label={`${p.actions}/${data.minActions} actions`} variant="outlined" />
          )}
        </TableCell>
        <TableCell align="right"><Change value={p.change} /></TableCell>
        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600, color: scoreColor(f.speed.score) }}>
          {formatHours(f.speed.avgHours)}
        </TableCell>
        <TableCell align="right">
          {f.backlog.overdue
            ? <Chip size="small" color={f.backlog.overdue >= 3 ? 'error' : 'warning'} label={f.backlog.overdue} sx={{ fontWeight: 800, minWidth: 34 }} />
            : <Typography variant="body2" color="text.disabled">0</Typography>}
        </TableCell>
        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
          <Typography variant="body2" sx={{ fontWeight: 600, color: f.quality.overturnPct >= 10 ? '#C62828' : 'text.primary' }}>
            {f.quality.overturnPct}%
          </Typography>
        </TableCell>
        <TableCell align="right" sx={{ fontWeight: 600 }}>{p.actions}</TableCell>
        <TableCell align="right"><ChevronRight sx={{ color: 'text.disabled' }} /></TableCell>
      </TableRow>
    );
  };

  if (loading) {
    return (
      <Box>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          {[0, 1, 2, 3].map((i) => <Grid item xs={6} md={3} key={i}><Skeleton variant="rounded" height={96} sx={{ borderRadius: 3 }} /></Grid>)}
        </Grid>
        <Skeleton variant="rounded" height={260} sx={{ borderRadius: 4, mb: 2 }} />
        <Skeleton variant="rounded" height={320} sx={{ borderRadius: 4 }} />
      </Box>
    );
  }
  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return null;

  const podium = rated.slice(0, 3);
  const podiumOrder = podium.length === 3 ? [podium[1], podium[0], podium[2]] : podium;
  const placeOf = (p) => rated.indexOf(p) + 1;

  return (
    <Box>
      {/* Heading */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, mb: 2 }}>
        <Box>
          <Typography variant="h6" sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1 }}>
            <StarIcon sx={{ color: GOLD }} /> Approver Ratings
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Managers and above · last {data.windowDays} days · rated after {data.minActions} actions ·
            {' '}updated {moment(data.asOf).fromNow()}
          </Typography>
        </Box>
        <Tooltip title="Recalculate now">
          <span>
            <IconButton onClick={() => load(true)} disabled={refreshing}>
              <Refresh sx={{ animation: refreshing ? 'spin 1s linear infinite' : 'none', '@keyframes spin': { to: { transform: 'rotate(360deg)' } } }} />
            </IconButton>
          </span>
        </Tooltip>
      </Box>

      {!rated.length ? (
        <Alert severity="info" sx={{ borderRadius: 3 }}>Nobody has {data.minActions} approvals in the last {data.windowDays} days yet.</Alert>
      ) : (
        <>
          {/* Summary */}
          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid item xs={6} md={3}>
              <SummaryTile icon={StarIcon} label="Average rating" value={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>{summary.avg.toFixed(1)}<StarIcon sx={{ color: GOLD, fontSize: 26 }} /></Box>} sub={ratingLabel(summary.avg)} color="#F5B301" />
            </Grid>
            <Grid item xs={6} md={3}>
              <SummaryTile icon={Groups} label="Approvers rated" value={rated.length} sub={`${unrated.length} below ${data.minActions} actions`} color="#3949AB" />
            </Grid>
            <Grid item xs={6} md={3}>
              <SummaryTile icon={WarningAmber} label="Overdue documents" value={summary.overdue} sub="waiting over 1 working day" color="#E65100" />
            </Grid>
            <Grid item xs={6} md={3}>
              <Box sx={{
                p: 2, borderRadius: 3, height: '100%',
                bgcolor: alpha('#7C4DFF', theme.palette.mode === 'dark' ? 0.15 : 0.07),
                border: `1px solid ${alpha('#7C4DFF', 0.25)}`
              }}>
                <Typography variant="caption" sx={{ fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: '#7C4DFF' }}>
                  Spread
                </Typography>
                {/* One stacked bar in band colours, then a legend */}
                <Box sx={{ display: 'flex', height: 9, borderRadius: 5, overflow: 'hidden', mt: 0.75, mb: 0.75, bgcolor: alpha(theme.palette.text.primary, 0.08) }}>
                  {summary.bands.filter((b) => b.count).map((b) => (
                    <Tooltip key={b.band} title={`${b.band}: ${b.count}`}>
                      <Box sx={{ width: `${(b.count / rated.length) * 100}%`, bgcolor: b.color }} />
                    </Tooltip>
                  ))}
                </Box>
                {summary.bands.map((b) => (
                  <Box key={b.band} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.2 }}>
                    <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: b.color, flexShrink: 0 }} />
                    <Typography sx={{ fontSize: 11, fontWeight: 700, flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{b.band}</Typography>
                    <Typography sx={{ fontSize: 11, fontWeight: 800, color: b.count ? 'text.primary' : 'text.disabled' }}>{b.count}</Typography>
                  </Box>
                ))}
              </Box>
            </Grid>
          </Grid>

          {/* Podium + attention */}
          <Grid container spacing={3} sx={{ mb: 3 }}>
            <Grid item xs={12} lg={attention.length ? 8 : 12}>
              <Grid container spacing={2} alignItems="flex-start">
                {podiumOrder.map((p) => (
                  <Grid item xs={12} sm={4} key={p.userId}>
                    <PodiumCard person={p} place={placeOf(p)} onOpen={open} />
                  </Grid>
                ))}
              </Grid>
            </Grid>
            {attention.length > 0 && (
              <Grid item xs={12} lg={4}>
                <Card sx={{
                  borderRadius: 4, height: '100%',
                  border: `1px solid ${alpha('#E65100', 0.35)}`,
                  background: theme.palette.mode === 'dark' ? alpha('#E65100', 0.08) : alpha('#E65100', 0.04)
                }}>
                  <CardContent sx={{ p: 2.5 }}>
                    <Typography sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 1, mb: 1.5, color: '#E65100' }}>
                      <WarningAmber /> Needs attention
                    </Typography>
                    {attention.map((p) => (
                      <Box
                        key={p.userId}
                        onClick={() => open(p)}
                        sx={{
                          display: 'flex', alignItems: 'center', gap: 1.25, p: 1, mb: 0.5, borderRadius: 2, cursor: 'pointer',
                          '&:hover': { bgcolor: alpha(theme.palette.text.primary, 0.05) }
                        }}
                      >
                        <PersonAvatar person={p} size={34} />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{p.name}</Typography>
                          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                            {p.reasons.join(' · ') || ratingLabel(p.rating)}
                          </Typography>
                        </Box>
                        <Typography sx={{ fontWeight: 900, color: ratingColor(p.rating) }}>{p.rating.toFixed(1)}</Typography>
                        <ChevronRight sx={{ color: 'text.disabled' }} />
                      </Box>
                    ))}
                  </CardContent>
                </Card>
              </Grid>
            )}
          </Grid>
        </>
      )}

      {/* Full ranking */}
      <Card sx={{ borderRadius: 4, border: `1px solid ${alpha(theme.palette.text.primary, 0.08)}` }}>
        <CardContent sx={{ p: { xs: 1.5, sm: 2.5 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', mb: 1.5 }}>
            <Typography sx={{ fontWeight: 800, flex: 1 }}>All approvers</Typography>
            <Typography variant="body2" color="text.secondary">
              {rated.length} rated · {unrated.length} not yet rated
            </Typography>
            <TextField
              size="small"
              placeholder="Search name, designation, department"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }}
              sx={{ minWidth: 260 }}
            />
          </Box>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  {COLUMNS.map((c) => (
                    <TableCell key={c.key} align={['rank', 'name', 'rating'].includes(c.key) ? 'left' : 'right'} sx={{ fontWeight: 800, whiteSpace: 'nowrap' }}>
                      <TableSortLabel active={sort.key === c.key} direction={sort.key === c.key ? sort.dir : 'asc'} onClick={() => toggleSort(c.key)}>
                        {c.label}
                      </TableSortLabel>
                    </TableCell>
                  ))}
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {ratedRows.map(renderRow)}
                {unratedRows.length > 0 && unratedOpen && (
                  <TableRow>
                    <TableCell colSpan={9} sx={{ py: 1, bgcolor: alpha(theme.palette.text.primary, 0.04) }}>
                      <Typography variant="caption" sx={{ fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'text.secondary' }}>
                        Not yet rated — fewer than {data.minActions} actions in {data.windowDays} days
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
                {unratedOpen && unratedRows.map(renderRow)}
                {!ratedRows.length && !(unratedOpen && unratedRows.length) && (
                  <TableRow><TableCell colSpan={9} align="center" sx={{ py: 4, color: 'text.secondary' }}>No approvers match.</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </Box>
          {!search.trim() && unrated.length > 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'center', mt: 1 }}>
              <Button
                onClick={() => setShowAll((v) => !v)}
                endIcon={showAll ? <ExpandLess /> : <ExpandMore />}
                sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 3 }}
              >
                {showAll ? 'Show less' : `See all — ${unrated.length} more not yet rated`}
              </Button>
            </Box>
          )}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 1.5, flexWrap: 'wrap', gap: 1 }}>
            <Typography variant="caption" color="text.secondary">
              Rating = speed 40% · backlog 20% · decisions not overturned 25% · reasons on rejections 10% · reminders 5%.
              Attendance and leaves are not part of it.
            </Typography>
            <Button size="small" onClick={() => navigate('/profile/approval-rating')} sx={{ textTransform: 'none' }}>
              My own rating
            </Button>
          </Box>
        </CardContent>
      </Card>
    </Box>
  );
}
