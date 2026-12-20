/** What differs between the Buyback, Cancellation and UP/Downgrade pages */
export const BUYBACK = {
  path: 'buybacks',
  title: 'Buyback',
  word: 'buyback',
  plural: 'buybacks',
  hasAmount: true,
  readingTime: 'about 2 minutes',
  usualStatus: /^(posted|buyback inprogress)$/i,
  // Seen in the Taj ERP: its completed buybacks have all three approvals
  completedMeansApproved: true
};

export const CANCELLATION = {
  path: 'cancellations',
  title: 'Cancellation',
  word: 'cancellation',
  plural: 'cancellations',
  hasAmount: false,
  readingTime: 'about 6 minutes',
  usualStatus: /^(posted|cancellation inprogress)$/i,
  completedMeansApproved: false
};

export const UPGRADE = {
  path: 'upgrades',
  title: 'UP/Downgrade',
  word: 'upgrade or downgrade',
  plural: 'upgrades and downgrades',
  hasAmount: false,
  hasChange: true, // another plot and price
  createInHistory: true, // its menu has no history page: Create lists every request
  readingTime: 'a few seconds',
  usualStatus: /^posted$/i,
  completedMeansApproved: false
};

export const requestsUrl = (kind) => `/taj-residencia/society-management/${kind.path}`;
