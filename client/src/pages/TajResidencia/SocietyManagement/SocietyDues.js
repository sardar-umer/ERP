import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Tab, Tabs } from '@mui/material';
import SocietyDuesSheet from './SocietyDuesSheet';
import SocietyDuesList from './SocietyDuesList';
import SocietyUnpaidInstallments from './SocietyUnpaidInstallments';

/** Society Management → Statement of Dues: the Taj ERP's transfer sheet, and the list of orders that owe something */
export default function SocietyDues() {
  const [params, setParams] = useSearchParams();
  const unpaid = params.get('unpaid') || '';
  const tab = unpaid || params.get('tab') === 'list' ? 'list' : 'sheet';
  const openSheet = (order) => setParams(order ? { order: String(order) } : {});

  return (
    <Box>
      <Tabs value={tab} onChange={(_, v) => (v === 'list' ? setParams({ tab: 'list' }) : openSheet(unpaid))} sx={{ mb: 2, '& .MuiTab-root': { textTransform: 'none' } }}>
        <Tab value="sheet" label="Statement of Dues" />
        <Tab value="list" label="Orders with dues" />
      </Tabs>
      {/* Stays open behind the list: what was typed on it is not saved anywhere else */}
      <Box sx={{ display: tab === 'sheet' ? 'block' : 'none' }}>
        <SocietyDuesSheet active={tab === 'sheet'} orderNumber={params.get('order') || ''} onOrder={openSheet} />
      </Box>
      {/* Kept while an order is open, so its search is still there on the way back */}
      {tab === 'list' ? (
        <Box sx={{ display: unpaid ? 'none' : 'block' }}>
          <SocietyDuesList onOpen={(order) => setParams({ unpaid: String(order) })} />
        </Box>
      ) : null}
      {unpaid ? (
        <SocietyUnpaidInstallments orderNumber={unpaid} onBack={() => setParams({ tab: 'list' })} onSheet={() => openSheet(unpaid)} />
      ) : null}
    </Box>
  );
}
