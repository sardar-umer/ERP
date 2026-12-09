import React, { useMemo, useRef, useState, useCallback, useEffect } from 'react';
import {
  Box,
  Typography,
  Paper,
  Grid,
  Card,
  CardContent,
  Chip,
  Avatar,
  IconButton,
  Tooltip,
  Stack,
  TextField,
  InputAdornment,
  Divider,
  Pagination,
  CircularProgress,
  Alert,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  List,
  ListItem,
  ListItemText, alpha } from '@mui/material';
import {
  Refresh as RefreshIcon,
  Visibility as ViewIcon,
  Edit as EditIcon,
  Phone,
  Email,
  Person,
  Search as SearchIcon,
  AssignmentTurnedIn,
  PendingActions,
  CheckCircle,
  History as HistoryIcon,
  Close as CloseIcon
} from '@mui/icons-material';
import api from '../../services/api';

const statusPalette = [
  { id: 'New', label: 'New', color: '#1e88e5', accent: '#e3f2fd' },
  { id: 'Contacted', label: 'Contacted', color: '#fb8c00', accent: '#fff3e0' },
  { id: 'Hold', label: 'Hold', color: '#6d4c41', accent: '#efebe9' },
  { id: 'Approval Required', label: 'Approval Required', color: '#8e24aa', accent: '#f3e5f5' },
  { id: 'Completed', label: 'Completed', color: '#2e7d32', accent: '#e8f5e9' },
  { id: 'Others', label: 'Others', color: '#546e7a', accent: '#eceff1' },
  { id: 'Not Applicable', label: 'Not Applicable', color: '#9e9e9e', accent: '#f5f5f5' }
];

const priorityColors = {
  High: '#d32f2f',
  Medium: '#ed6c02',
  Low: '#0288d1'
};

const ComplainsTickets = () => {
  const [tickets, setTickets] = useState([]);
  const [draggedTicket, setDraggedTicket] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const maxPages = 50;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [historyTicket, setHistoryTicket] = useState(null);
  const draggedTicketRef = useRef(null);

  const loadComplaints = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const response = await api.get('/taj-residencia/complaints', {
        params: { limit: 500 }
      });
      const items = response.data?.data || [];
      setTickets(items);
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Failed to load complaints');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadComplaints();
  }, [loadComplaints]);

  const filteredTickets = useMemo(() => {
    if (!searchTerm.trim()) return tickets;
    const q = searchTerm.toLowerCase();
    return tickets.filter(ticket =>
      ticket.title?.toLowerCase().includes(q) ||
      ticket.reporter?.name?.toLowerCase().includes(q) ||
      ticket.category?.toLowerCase().includes(q) ||
      ticket.trackingCode?.toLowerCase().includes(q)
    );
  }, [tickets, searchTerm]);

  const filteredAndSorted = useMemo(() => filteredTickets.slice().sort((a, b) => {
    const orderMap = statusPalette.reduce((acc, status, index) => {
      acc[status.id] = index;
      return acc;
    }, {});
    const statusOrder = orderMap[a.status] - orderMap[b.status];
    if (statusOrder !== 0) return statusOrder;
    return new Date(b.updatedAt) - new Date(a.updatedAt);
  }), [filteredTickets]);

  const groupedTickets = useMemo(() => {
    const grouped = {};
    statusPalette.forEach(status => {
      grouped[status.id] = filteredAndSorted.filter(ticket => ticket.status === status.id);
    });
    return grouped;
  }, [filteredAndSorted]);

  const totalPages = useMemo(
    () => Math.max(1, Math.min(maxPages, Math.ceil(filteredTickets.length / pageSize))),
    [filteredTickets.length]
  );

  React.useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const statCards = useMemo(() => ([
    {
      label: 'Total Tickets',
      value: filteredTickets.length,
      icon: <AssignmentTurnedIn />,
      color: '#1976d2'
    },
    {
      label: 'Awaiting Response',
      value: groupedTickets['New']?.length || 0,
      icon: <PendingActions />,
      color: '#fb8c00'
    },
    {
      label: 'Completed',
      value: groupedTickets['Completed']?.length || 0,
      icon: <CheckCircle />,
      color: '#2e7d32'
    },
    {
      label: 'Approval Required',
      value: groupedTickets['Approval Required']?.length || 0,
      icon: <CheckCircle />,
      color: '#8e24aa'
    }
  ]), [filteredTickets.length, groupedTickets]);

  const handleDragStart = (e, ticket) => {
    draggedTicketRef.current = ticket;
    e.dataTransfer.effectAllowed = 'move';
    setDraggedTicket(ticket);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const handleDrop = useCallback(
    async (e, newStatus) => {
      e.preventDefault();
      const ticket = draggedTicketRef.current;
      if (!ticket) {
        setDraggedTicket(null);
        draggedTicketRef.current = null;
        return;
      }
      const sameStatus = ticket.status === newStatus;
      setTickets(prev =>
        prev.map(item =>
          item._id === ticket._id
            ? {
                ...item,
                status: sameStatus ? item.status : newStatus,
                updatedAt: new Date().toISOString(),
                lastUpdatedBy: sameStatus ? item.lastUpdatedBy : 'Updating...',
                history: [
                  {
                    status: sameStatus ? item.status : newStatus,
                    changedAt: new Date().toISOString(),
                    changedByName: sameStatus ? item.lastUpdatedBy || 'System' : 'Updating...',
                    notes: sameStatus
                      ? `Card dropped back in ${item.status}`
                      : `Status updated to ${newStatus}`
                  },
                  ...(item.history || [])
                ]
              }
            : item
        )
      );
      if (!sameStatus) {
        try {
          const response = await api.patch(`/taj-residencia/complaints/${ticket._id}/status`, { status: newStatus });
          const updated = response.data?.data;
          if (updated) {
            setTickets(prev =>
              prev.map(item => (item._id === updated._id ? updated : item))
            );
          } else {
            loadComplaints();
          }
        } catch (err) {
          setError(err.response?.data?.message || 'Failed to update status');
          loadComplaints();
        }
      }
      setDraggedTicket(null);
      draggedTicketRef.current = null;
    },
    [loadComplaints]
  );

  const handleDragEnd = () => {
    setDraggedTicket(null);
    draggedTicketRef.current = null;
  };

  const TicketCard = ({ ticket }) => {
    const statusColor = statusPalette.find(s => s.id === ticket.status)?.color || '#cfd8dc';
    const reporterName = ticket.reporter?.name || 'Anonymous';
    const reporterPhone = ticket.reporter?.phone || 'N/A';
    const reporterEmail = ticket.reporter?.email || 'N/A';
    const assignedTo = ticket.meta?.assignedTo || 'Unassigned';
    const updatedDate = ticket.updatedAt ? new Date(ticket.updatedAt).toLocaleDateString() : 'N/A';
    return (
      <Card
        draggable
        onDragStart={(e) => handleDragStart(e, ticket)}
        onDragEnd={handleDragEnd}
        sx={{
          mb: 2.5,
          cursor: 'grab',
          borderRadius: 4,
          border: `1px solid rgba(15,23,42,0.08)`,
          backgroundColor: 'background.paper',
          boxShadow: '0 12px 35px rgba(15,23,42,0.12)',
          opacity: draggedTicket?._id === ticket._id ? 0.4 : 1,
          transition: 'all .2s ease',
          '&:hover': {
            boxShadow: '0 18px 40px rgba(15,23,42,0.18)',
            transform: 'translateY(-2px)'
          },
          '&:active': { cursor: 'grabbing' }
        }}
      >
        <Box sx={{ height: 4, bgcolor: statusColor, borderTopLeftRadius: 12, borderTopRightRadius: 12 }} />
        <CardContent sx={{ p: 2.25 }}>
        <Stack direction="row" alignItems="flex-start" justifyContent="space-between" mb={1.5}>
            <Box>
              <Typography variant="subtitle1" fontWeight={700} gutterBottom noWrap>
                {ticket.title}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                #{ticket.trackingCode || ticket._id} · {ticket.category || 'General'}
              </Typography>
            </Box>
          <Stack direction="row" spacing={0.5}>
              <Tooltip title="View ticket">
              <IconButton size="small">
                  <ViewIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title="Edit ticket">
                <IconButton size="small">
                  <EditIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            <Tooltip title="View history">
              <IconButton size="small" onClick={() => setHistoryTicket(ticket)}>
                <HistoryIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
          </Stack>

          <Typography variant="body2" color="text.secondary" mb={1.5}>
            {ticket.description}
          </Typography>

          <Stack direction="row" spacing={1} flexWrap="wrap" mb={1.5}>
            <Chip
            label={assignedTo}
              size="small"
              sx={{
                bgcolor: 'tint.indigo',
                color: 'accent.1e40af',
                fontWeight: 600,
                textTransform: 'capitalize'
              }}
            />
            <Chip
              label={ticket.priority}
              size="small"
              sx={{
                bgcolor: priorityColors[ticket.priority] || '#9e9e9e',
                color: '#fff',
                fontWeight: 600
              }}
            />
          </Stack>

        <Typography variant="caption" color="text.secondary" display="block" mb={1}>
          Last updated by {ticket.lastUpdatedBy || 'Public Portal'}
        </Typography>

          <Stack spacing={1} mb={1.5}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Avatar sx={{ width: 32, height: 32, bgcolor: statusColor, fontSize: 14 }}>
                <Person fontSize="small" />
              </Avatar>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Reported By
                </Typography>
                <Typography variant="body2" fontWeight={600}>
                  {reporterName}
                </Typography>
              </Box>
            </Stack>
            {reporterPhone && reporterPhone !== 'N/A' && (
              <Stack direction="row" spacing={1} alignItems="center">
                <Phone sx={{ fontSize: 16, color: 'text.secondary' }} />
                <Typography variant="caption">{reporterPhone}</Typography>
              </Stack>
            )}
            <Stack direction="row" spacing={1} alignItems="center">
              <Email sx={{ fontSize: 16, color: 'text.secondary' }} />
              <Typography variant="caption">{reporterEmail || 'N/A'}</Typography>
            </Stack>
          </Stack>

          <Divider sx={{ my: 1.5 }} />
          <Box display="flex" justifyContent="space-between">
            <Typography variant="caption" color="text.secondary">
              Updated {updatedDate}
            </Typography>
            <Typography variant="caption" fontWeight={700} color={statusColor}>
              {ticket.status}
            </Typography>
          </Box>
        </CardContent>
      </Card>
    );
  };

  const KanbanColumn = ({ status }) => (
    <Paper
      onDragOver={handleDragOver}
      onDrop={(e) => handleDrop(e, status.id)}
      sx={{
        minWidth: 320,
        maxWidth: 340,
        minHeight: '72vh',
        bgcolor: 'background.paper',
        p: 2.5,
        borderRadius: 3,
        border: (t) => `1px solid ${t.palette.mode === 'dark' ? t.palette.divider : '#e3e5f0'}`,
        boxShadow: '0 20px 35px rgba(15,23,42,0.08)',
        display: 'flex',
        flexDirection: 'column',
        backgroundImage: (t) => (t.palette.mode === 'dark' ? `linear-gradient(to bottom, ${alpha(status.color, 0.22)}, ${t.palette.background.paper})` : `linear-gradient(to bottom, ${status.accent}, #fff)`)
      }}
    >
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={2}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box
            sx={{
              width: 12,
              height: 12,
              borderRadius: '50%',
              bgcolor: status.color,
              boxShadow: `0 0 8px ${status.color}`
            }}
          />
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>
              {status.label}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {groupedTickets[status.id]?.length || 0} tickets
            </Typography>
          </Box>
        </Stack>
        <Chip
          label={groupedTickets[status.id]?.length || 0}
          size="small"
          sx={{ bgcolor: status.color, color: '#fff', fontWeight: 700 }}
        />
      </Stack>

      <Box sx={{ maxHeight: 'calc(72vh - 90px)', overflowY: 'auto', pr: 1 }}>
        {groupedTickets[status.id]?.length ? (
          groupedTickets[status.id]
            .slice((page - 1) * pageSize, page * pageSize)
            .map(ticket => <TicketCard key={ticket._id || ticket.trackingCode} ticket={ticket} />)
        ) : (
          <Box
            sx={{
              border: '2px dashed #cfd8dc',
              borderRadius: 2,
              p: 3,
              textAlign: 'center',
              color: 'text.secondary'
            }}
          >
            <Typography variant="body2">Drop tickets here</Typography>
          </Box>
        )}
      </Box>
    </Paper>
  );

  if (loading) {
    return (
      <Box sx={{ minHeight: '70vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (error) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={loadComplaints}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: { xs: 2, md: 3 }, bgcolor: (t) => (t.palette.mode === 'dark' ? 'background.default' : '#f5f6fa'), minHeight: '100vh', position: 'relative' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ xs: 'flex-start', md: 'center' }} justifyContent="space-between" gap={2} mb={3}>
        <Box display="flex" alignItems="center" gap={2}>
          <Typography variant="h4" fontWeight={700}>
            Complains & Tickets
          </Typography>
        </Box>
        <Tooltip title="Refresh board">
          <span>
          <IconButton sx={{ bgcolor: 'background.paper', boxShadow: 2 }} onClick={loadComplaints} disabled={loading}>
            <RefreshIcon />
          </IconButton>
          </span>
        </Tooltip>
      </Stack>

      <Grid container spacing={2} mb={3}>
        {statCards.map(card => (
          <Grid item xs={12} sm={6} md={3} key={card.label}>
            <Paper sx={{ p: 2, borderRadius: 3, display: 'flex', alignItems: 'center', gap: 2, boxShadow: '0 15px 30px rgba(15,23,42,0.08)' }}>
              <Avatar sx={{ bgcolor: card.color, width: 46, height: 46 }}>
                {card.icon}
              </Avatar>
              <Box>
                <Typography variant="h6" fontWeight={700}>
                  {card.value}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {card.label}
                </Typography>
              </Box>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <Paper sx={{ mb: 3, p: 2.5, borderRadius: 3, boxShadow: '0 10px 30px rgba(15,23,42,0.08)' }}>
        <TextField
          value={searchTerm}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            setPage(1);
          }}
          placeholder="Search tickets by title, reporter, category..."
          fullWidth
          size="small"
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon />
              </InputAdornment>
            )
          }}
        />
      </Paper>

      <Box sx={{ display: 'flex', gap: 2, overflowX: 'auto', pb: 2 }}>
        {statusPalette.map(status => (
          <KanbanColumn status={status} key={status.id} />
        ))}
      </Box>

      <Box display="flex" justifyContent="center" mt={2}>
        <Pagination
          count={totalPages}
          page={Math.min(page, totalPages)}
          onChange={(_, value) => setPage(value)}
          color="primary"
          shape="rounded"
        />
      </Box>

      <Dialog open={Boolean(historyTicket)} onClose={() => setHistoryTicket(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          Complaint History
          <IconButton onClick={() => setHistoryTicket(null)}>
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {historyTicket?.history?.length ? (
            <List>
              {historyTicket.history
                .slice()
                .sort((a, b) => new Date(b.changedAt) - new Date(a.changedAt))
                .map((entry, index) => (
                  <React.Fragment key={index}>
                    <ListItem alignItems="flex-start">
                      <ListItemText
                        primary={
                          <Typography fontWeight={600}>
                            {entry.status} · {entry.changedByName || 'System'}
                          </Typography>
                        }
                        secondary={
                          <>
                            <Typography variant="caption" color="text.secondary">
                              {new Date(entry.changedAt).toLocaleString()}
                            </Typography>
                            {entry.notes && (
                              <Typography variant="body2">{entry.notes}</Typography>
                            )}
                          </>
                        }
                      />
                    </ListItem>
                    {index < historyTicket.history.length - 1 && <Divider component="li" />}
                  </React.Fragment>
                ))}
            </List>
          ) : (
            <Typography variant="body2">No history available.</Typography>
          )}
        </DialogContent>
      </Dialog>

    </Box>
  );
};

export default ComplainsTickets;

