import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, CircularProgress } from '@mui/material';
import { LinkedIn } from '@mui/icons-material';
import jobPostingService from '../../services/jobPostingService';

const WARN_DAYS = 7;
const day = (value) => new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

/** Which LinkedIn profile published jobs are posted on. LinkedIn sends the person back to this page after login. */
const LinkedInConnectionCard = ({ onMessage }) => {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (action, fallback) => {
    setBusy(true);
    try {
      const response = await action();
      if (response?.data?.redirectUri) setStatus(response.data);
      if (response?.message) onMessage(response.message, 'success');
    } catch (error) {
      onMessage(error.response?.data?.message || fallback, 'error');
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const back = params.get('state') && (params.get('code') || params.get('error'));
    // Take LinkedIn's answer out of the address at once: it works only one time
    if (back) window.history.replaceState(window.history.state, '', window.location.pathname);

    (async () => {
      if (back && params.get('code')) {
        await run(
          () => jobPostingService.connectLinkedIn({ code: params.get('code'), state: params.get('state') }),
          'LinkedIn could not be connected'
        );
      } else if (back) {
        onMessage(/cancel/.test(params.get('error')) ? 'LinkedIn was not connected: the login was cancelled' : 'LinkedIn did not allow the connection. Check the products added to the LinkedIn app.', 'warning');
      }
      const response = await jobPostingService.getLinkedInStatus().catch(() => null);
      if (response) setStatus(response.data);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!status) return null;

  const connect = () => run(async () => {
    const response = await jobPostingService.getLinkedInLoginUrl();
    window.location.assign(response.data.url);
  }, 'LinkedIn login could not be opened');
  const disconnect = () => {
    if (window.confirm('Disconnect LinkedIn? New jobs will no longer be posted there. Posts already on LinkedIn stay.')) {
      run(jobPostingService.disconnectLinkedIn, 'LinkedIn could not be disconnected');
    }
  };

  const { configured, connected, expired, daysLeft, name, canManage } = status;
  const endsSoon = connected && !expired && daysLeft <= WARN_DAYS;
  let text = 'LinkedIn is not connected. Connect your profile and every job you publish is posted there automatically.';
  if (!configured) text = `LinkedIn is not set up yet. Add the LinkedIn app's Client ID and Client Secret on the server, and this redirect address in the LinkedIn app: ${status.redirectUri}`;
  else if (expired) text = `The LinkedIn connection of ${name} has expired. Published jobs are not posted until it is connected again.`;
  else if (endsSoon) text = `The LinkedIn connection of ${name} ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${day(status.expiresAt)}). Connect again to keep posting.`;
  else if (connected) text = `Published jobs are posted on the LinkedIn profile of ${name}. Connected until ${day(status.expiresAt)}.`;

  return (
    <Alert
      icon={<LinkedIn />}
      severity={expired ? 'error' : endsSoon ? 'warning' : connected ? 'success' : 'info'}
      sx={{ mb: 3, alignItems: 'center', '& .MuiAlert-message': { overflowWrap: 'anywhere' } }}
      action={busy ? <CircularProgress size={20} sx={{ mr: 1 }} /> : canManage && (
        <>
          {configured && (!connected || expired || endsSoon) && (
            <Button size="small" variant="contained" startIcon={<LinkedIn />} onClick={connect} sx={{ whiteSpace: 'nowrap' }}>
              {connected ? 'Connect again' : 'Connect LinkedIn'}
            </Button>
          )}
          {connected && <Button size="small" color="inherit" onClick={disconnect} sx={{ ml: 1 }}>Disconnect</Button>}
        </>
      )}
    >
      {text}
    </Alert>
  );
};

export default LinkedInConnectionCard;
