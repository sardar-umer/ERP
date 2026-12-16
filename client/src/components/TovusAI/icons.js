import React from 'react';
import { SvgIcon } from '@mui/material';

// Thin rounded line icons for the Tovus AI left panel
const line = (children) => (props) => (
  <SvgIcon viewBox="0 0 24 24" {...props}>
    <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{children}</g>
  </SvgIcon>
);

export const NewChatIcon = line(
  <>
    <path d="M12.5 4.2H11a8 8 0 0 0-8 8v4.3A3.5 3.5 0 0 0 6.5 20H12a8 8 0 0 0 8-7.5" />
    <path d="M9.3 14.7l.6-3.2 7.7-7.7a1.9 1.9 0 0 1 2.7 2.7l-7.7 7.7z" />
  </>
);
export const SearchIcon = line(<><circle cx="11" cy="11" r="7.5" /><path d="M16.6 16.6L21 21" /></>);
export const PanelIcon = line(<><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M8.5 7.5v9" /></>);
export const SettingsIcon = line(
  <>
    <path d="M12 2.8l2.3 1.9 3-.3 1 2.8 2.7 1.5-.7 2.9.7 2.9-2.7 1.5-1 2.8-3-.3L12 21.2l-2.3-2.7-3 .3-1-2.8L3 14.5l.7-2.9L3 8.7l2.7-1.5 1-2.8 3 .3z" />
    <circle cx="12" cy="12" r="3" />
  </>
);
export const CrossIcon = line(<path d="M6 6l12 12M18 6L6 18" />);
