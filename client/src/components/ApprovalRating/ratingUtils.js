/**
 * Shared helpers for approval ratings (5 stars): factor names, colours, wording and improvement tips.
 */
import {
  Bolt as SpeedIcon,
  HourglassBottom as BacklogIcon,
  Verified as QualityIcon,
  ChatBubbleOutline as ReasonsIcon,
  NotificationsActive as RemindersIcon
} from '@mui/icons-material';

export const GOLD = '#F5B301';
export const GOLD_SOFT = '#FFD54F';

/**
 * Rating bands (agreed with management), three colours:
 *   GOLD   4.5 – 5.0  Outstanding · 4.0 – 4.4  Excellent
 *   GREEN  3.5 – 3.9  Very good   · 3.0 – 3.4  Good
 *   RED    2.0 – 2.9  Bad         · below 2.0  Poor      (these blink)
 * Shades differ slightly inside a colour so the bands stay distinct.
 * `badge` = bright gradient for the header badge, `hero` = deep gradient behind white text,
 * `text` = text colour on the badge, `main` = the colour for numbers on plain backgrounds.
 */
const BANDS = [
  {
    min: 4.5, label: 'Outstanding', colour: 'gold', main: '#D99A00', text: '#3B2A00',
    badge: 'linear-gradient(135deg, #FFF6C2 0%, #FFD54F 35%, #F5B301 70%, #C98A00 100%)',
    hero: 'linear-gradient(135deg, #3D2C00 0%, #8A6100 55%, #C79100 100%)',
    glow: 'rgba(245,179,1,0.65)', ring: '#FFE082'
  },
  {
    min: 4.0, label: 'Excellent', colour: 'gold', main: '#C98A00', text: '#3B2A00',
    badge: 'linear-gradient(135deg, #FFE7A0 0%, #FBC02D 45%, #D49A00 100%)',
    hero: 'linear-gradient(135deg, #3A2A00 0%, #7A5600 55%, #B38300 100%)',
    glow: 'rgba(230,165,0,0.55)', ring: '#FFE082'
  },
  {
    min: 3.5, label: 'Very good', colour: 'green', main: '#15803D', text: '#fff',
    badge: 'linear-gradient(135deg, #4ADE80 0%, #16A34A 45%, #166534 100%)',
    hero: 'linear-gradient(135deg, #052E16 0%, #166534 55%, #15803D 100%)',
    glow: 'rgba(22,163,74,0.55)', ring: '#BBF7D0'
  },
  {
    min: 3.0, label: 'Good', colour: 'green', main: '#22A04B', text: '#fff',
    badge: 'linear-gradient(135deg, #86EFAC 0%, #22C55E 45%, #15803D 100%)',
    hero: 'linear-gradient(135deg, #14532D 0%, #15803D 55%, #22A04B 100%)',
    glow: 'rgba(34,197,94,0.5)', ring: '#DCFCE7'
  },
  {
    min: 2.0, label: 'Bad', colour: 'red', main: '#DC2626', text: '#fff', blink: true,
    badge: 'linear-gradient(135deg, #FCA5A5 0%, #EF4444 45%, #B91C1C 100%)',
    hero: 'linear-gradient(135deg, #7F1D1D 0%, #B91C1C 55%, #DC2626 100%)',
    glow: 'rgba(239,68,68,0.6)', ring: '#FECACA'
  },
  {
    min: -Infinity, label: 'Poor', colour: 'red', main: '#991B1B', text: '#fff', blink: true,
    badge: 'linear-gradient(135deg, #F87171 0%, #DC2626 40%, #7F1D1D 100%)',
    hero: 'linear-gradient(135deg, #450A0A 0%, #7F1D1D 55%, #B91C1C 100%)',
    glow: 'rgba(220,38,38,0.7)', ring: '#FECACA'
  }
];
const NOT_RATED = {
  label: 'Not rated yet', main: '#78909C', text: '#fff',
  badge: 'linear-gradient(135deg, #B0BEC5 0%, #78909C 50%, #546E7A 100%)',
  hero: 'linear-gradient(135deg, #37474F 0%, #546E7A 100%)',
  glow: 'rgba(96,125,139,0.45)', ring: '#CFD8DC'
};

/** All bands, best first (for legends and spreads) */
export const RATING_BANDS = BANDS;

/** Band for a rating (null = not rated yet) */
export const ratingTone = (rating) => (rating == null ? NOT_RATED : BANDS.find((b) => rating >= b.min));

/** Hero gradient by rating band (works in light and dark mode) */
export const heroGradient = (rating) => ratingTone(rating).hero;

export const ratingLabel = (rating) => ratingTone(rating).label;

/** Colour for an overall rating number on a plain background */
export const ratingColor = (rating) => ratingTone(rating).main;

/** Colour for a 0–5 factor score */
export const scoreColor = (score) => {
  if (score == null) return '#90A4AE';
  if (score >= 4.5) return '#2E7D32';
  if (score >= 3.5) return '#43A047';
  if (score >= 2.5) return '#F9A825';
  if (score >= 1.5) return '#EF6C00';
  return '#C62828';
};

export const formatHours = (hours) => {
  if (hours == null) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 9) return `${Math.round(hours * 10) / 10} h`;
  const days = hours / 9;
  return `${Math.round(days * 10) / 10} working day${days >= 1.05 ? 's' : ''}`;
};

export const FACTORS = [
  {
    key: 'speed',
    label: 'Approval speed',
    icon: SpeedIcon,
    color: '#7C4DFF',
    detail: (f) => (f.avgHours == null
      ? 'No actions yet'
      : `Average ${formatHours(f.avgHours)} · ${f.within5hPct}% within 5 hours`)
  },
  {
    key: 'backlog',
    label: 'Pending backlog',
    icon: BacklogIcon,
    color: '#00B8D4',
    detail: (f) => (f.overdue
      ? `${f.overdue} document${f.overdue === 1 ? '' : 's'} waiting over 1 working day`
      : f.waiting ? `${f.waiting} waiting, none overdue` : 'Nothing waiting on you')
  },
  {
    key: 'quality',
    label: 'Decision quality',
    icon: QualityIcon,
    color: '#00C853',
    detail: (f) => (f.approvals
      ? `${f.overturned} of ${f.approvals} approvals overturned later (${f.overturnPct}%)`
      : 'No approvals yet')
  },
  {
    key: 'reasons',
    label: 'Clear rejections',
    icon: ReasonsIcon,
    color: '#FF9100',
    detail: (f) => (f.rejections
      ? `${f.withReason} of ${f.rejections} rejections / returns had a reason`
      : 'No rejections — full marks')
  },
  {
    key: 'reminders',
    label: 'Reminders needed',
    icon: RemindersIcon,
    color: '#FF4081',
    detail: (f) => (f.count ? `${f.count} reminder${f.count === 1 ? '' : 's'} to sign` : 'No reminders needed')
  }
];

/** Plain-language tips, weakest factor first. self = false words them for someone else (CEO view). */
export const improvementTips = (rating, { self = true } = {}) => {
  if (!rating?.factors) return [];
  const f = rating.factors;
  const your = self ? 'Your' : 'Their';
  const yourL = self ? 'your' : 'their';
  const tips = [];
  if (f.speed.score < 4.5 && f.speed.avgHours != null) {
    const target = f.speed.score < 3.5 ? 'under 1 working day (4★)' : 'within 5 hours (5★)';
    tips.push({ key: 'speed', score: f.speed.score, text: `${your} average approval time is ${formatHours(f.speed.avgHours)}. Acting on documents ${target} raises the speed score.` });
  }
  if (f.backlog.overdue > 0) {
    tips.push({ key: 'backlog', score: f.backlog.score, text: `${f.backlog.overdue} document${f.backlog.overdue === 1 ? ' is' : 's are'} overdue on ${yourL} desk. Clearing ${f.backlog.overdue === 1 ? 'it' : 'them'} lifts the backlog score to 5★ straight away.` });
  }
  if (f.quality.overturned > 0) {
    tips.push({ key: 'quality', score: f.quality.score, text: `${f.quality.overturned} of ${yourL} approvals were later returned or rejected by Audit, CEO Office or Finance. Check amounts, vendors and attachments before approving.` });
  }
  if (f.reasons.rejections > f.reasons.withReason) {
    tips.push({ key: 'reasons', score: f.reasons.score, text: `Write a clear reason every time a document is rejected or returned (${f.reasons.rejections - f.reasons.withReason} had none).` });
  }
  if (f.reminders.count > 0) {
    tips.push({ key: 'reminders', score: f.reminders.score, text: `${self ? 'You' : 'They'} needed ${f.reminders.count} reminder${f.reminders.count === 1 ? '' : 's'} to sign. Checking the approvals inbox daily means nobody has to chase ${self ? 'you' : 'them'}.` });
  }
  return tips.sort((a, b) => a.score - b.score);
};

/**
 * Only these roles can open the full rating page (header badge click, "Full details" button).
 * Everyone else sees the badge and card only.
 */
const CAN_OPEN_ROLES = ['super_admin', 'developer', 'director'];
export const canOpenRating = (user) => {
  const roles = [user?.role, ...(Array.isArray(user?.roles) ? user.roles.map((r) => r?.name || r) : [])]
    .filter((r) => typeof r === 'string')
    .map((r) => r.trim().toLowerCase().replace(/\s+/g, '_'));
  return roles.some((r) => CAN_OPEN_ROLES.includes(r));
};
