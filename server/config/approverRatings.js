/**
 * Approver ratings (5 stars) — settings agreed with management.
 * Attendance and leaves are never part of the rating.
 */
module.exports = {
  /** Rolling window the rating looks at */
  windowDays: 90,
  /** Fewer actions than this in the window → "Not enough data" */
  minActions: 10,

  /**
   * Who is rated: Manager and above, by designation (User.position).
   * In: Manager, Sr Manager, Project Manager, Head / HOD, Principal, GM, Director, AVP / VP, COO, CEO, Chairman.
   * Out: Assistant / Deputy Manager, Coordinator (incl. "Coordinator to President"), Executive, Officer and the rest.
   */
  seniorTitlePattern: /\b(manager|head|hod|principal|director|gm|general manager|vice president|president|avp|coo|ceo|cfo|cto|chairman|chief)\b/i,
  juniorTitlePattern: /\b(assistant|asst\.?|deputy|dy\.?)\s+manager\b|coordinator|\bto (the )?(president|ceo|chairman|director|coo)\b/i,

  /** Factor weights (sum 1) */
  weights: {
    speed: 0.40,
    backlog: 0.20,
    quality: 0.25,
    reasons: 0.10,
    reminders: 0.05
  },

  /** Working time: only these hours count towards how long a document waited (Asia/Karachi, UTC+5) */
  workingHours: {
    utcOffsetMinutes: 5 * 60,
    startHour: 9,
    endHour: 18,
    /** 0 = Sunday … 6 = Saturday */
    workingDays: [1, 2, 3, 4, 5, 6]
  },
  /**
   * Public holidays (YYYY-MM-DD, Pakistan time): not counted as working time.
   * Eid / Ashura / Rabi ul Awal dates are moon-sighted: HR should confirm them.
   */
  holidays: [
    '2026-02-05', '2026-03-20', '2026-03-21', '2026-03-22', '2026-03-23', '2026-05-01',
    '2026-05-27', '2026-05-28', '2026-05-29', '2026-06-24', '2026-06-25', '2026-08-14',
    '2026-08-25', '2026-11-09', '2026-12-25'
  ],

  /**
   * Speed: stars for one action by working hours waited (1 working day = 9 hours).
   * Within 5h = 5★, 1 day = 4★, 2 days = 3★, 3 days = 2★, 4 days = 1★, slower = 0★.
   */
  speedScale: [
    { maxHours: 5, stars: 5 },
    { maxHours: 9, stars: 4 },
    { maxHours: 18, stars: 3 },
    { maxHours: 27, stars: 2 },
    { maxHours: 36, stars: 1 }
  ],

  /** A document is overdue once it has waited this many working hours (1 working day) */
  overdueAfterHours: 9,
  /** Backlog: stars by number of overdue documents waiting on the person */
  backlogScale: [
    { maxCount: 0, stars: 5 },
    { maxCount: 1, stars: 4 },
    { maxCount: 3, stars: 3 },
    { maxCount: 6, stars: 2 },
    { maxCount: 10, stars: 1 }
  ],

  /** Quality: each 1% of approvals overturned later by a higher level costs this many stars */
  qualityPenaltyPerPercent: 0.2,
  /** Reminders: each 1% of actions that needed a reminder costs this many stars */
  reminderPenaltyPerPercent: 0.2,
  /** A rejection / return reason shorter than this does not count as a reason */
  minReasonLength: 5,

  /** Cache computed ratings this long */
  cacheMinutes: 10
};
