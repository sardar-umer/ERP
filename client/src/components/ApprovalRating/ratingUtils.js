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

/** Hero gradient by rating band (works in light and dark mode) */
export const heroGradient = (rating) => {
  if (rating == null) return 'linear-gradient(135deg, #37474F 0%, #546E7A 100%)';
  if (rating >= 4.5) return 'linear-gradient(135deg, #1B1464 0%, #4A148C 55%, #7B1FA2 100%)';
  if (rating >= 3.5) return 'linear-gradient(135deg, #0D47A1 0%, #1565C0 50%, #283593 100%)';
  if (rating >= 2.5) return 'linear-gradient(135deg, #004D40 0%, #00695C 55%, #00796B 100%)';
  if (rating >= 1.5) return 'linear-gradient(135deg, #BF360C 0%, #E65100 60%, #EF6C00 100%)';
  return 'linear-gradient(135deg, #7F0000 0%, #B71C1C 60%, #C62828 100%)';
};

export const ratingLabel = (rating) => {
  if (rating == null) return 'Not rated yet';
  if (rating >= 4.5) return 'Outstanding';
  if (rating >= 3.5) return 'Very good';
  if (rating >= 2.5) return 'Good';
  if (rating >= 1.5) return 'Needs improvement';
  return 'Poor';
};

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
