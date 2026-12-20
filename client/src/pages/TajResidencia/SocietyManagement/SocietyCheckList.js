import React, { useState } from 'react';
import { Box, Tab, Tabs } from '@mui/material';
import SocietyCheckListItems from './SocietyCheckListItems';
import SocietyCheckListTransfers from './SocietyCheckListTransfers';

/** Society Management → Transfer → Check List: the list of each transfer type, and ticking it per transfer */
export default function SocietyCheckList() {
  const [tab, setTab] = useState('items');
  return (
    <Box>
      <Tabs value={tab} onChange={(_, value) => setTab(value)} sx={{ mb: 2 }}>
        <Tab value="items" label="Category checklist" />
        <Tab value="transfers" label="Transfers" />
      </Tabs>
      {tab === 'items' ? <SocietyCheckListItems /> : <SocietyCheckListTransfers />}
    </Box>
  );
}
