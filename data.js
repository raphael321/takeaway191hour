/* ==========================================================================
   Take Away 191 — Default Staff, Shift Presets & Dec 2026 Sample Roster
   ========================================================================== */

window.TA191_DEFAULTS = {
  settings: {
    shopName: 'Take Away 191',
    shopSubtitle: 'Dorfstrasse 191 · 3818 Grindelwald',
    lang: 'de',
    hoursMode: 'direct', // 'direct' | 'deduct'
    breakThresholdHours: 6,
    breakDeductionMinutes: 30,
    showCoverage: true,
    showSummaryRow: true,
    showPrintTotals: true
  },

  staff: [
    { id: 'emp_alessandro', name: 'Alessandro', role: 'Pizza / Closing', targetHours: 0, color: '#B8332A' },
    { id: 'emp_vincenzo',   name: 'Vincenzo',   role: 'Pizza / Kitchen', targetHours: 0, color: '#1F4E3D' },
    { id: 'emp_patryk',     name: 'Patryk',     role: 'Kitchen / Prep',  targetHours: 0, color: '#2D4073' },
    { id: 'emp_anna',       name: 'Anna',       role: 'Morning / Prep',  targetHours: 0, color: '#9A5B13' },
    { id: 'emp_raphael',    name: 'Raphael',    role: 'All-rounder',     targetHours: 0, color: '#1E5B6B' },
    { id: 'emp_vito',       name: 'Vito',       role: 'Midday / Service',targetHours: 0, color: '#6E3B6E' },
    { id: 'emp_estephania', name: 'Estephania', role: 'Day / Counter',   targetHours: 0, color: '#3E6B48' }
  ],

  presets: [
    { id: 'p_8_14',   label: '8-14',          blocks: [['08:00', '14:00']],                     category: 'morning' },
    { id: 'p_8_17',   label: '8-17',          blocks: [['08:00', '17:00']],                     category: 'morning' },
    { id: 'p_8_13',   label: '8-13',          blocks: [['08:00', '13:00']],                     category: 'morning' },
    { id: 'p_11_20',  label: '11-20',         blocks: [['11:00', '20:00']],                     category: 'midday'  },
    { id: 'p_13_22',  label: '13-22',         blocks: [['13:00', '22:00']],                     category: 'evening' },
    { id: 'p_17_22',  label: '17-22',         blocks: [['17:00', '22:00']],                     category: 'evening' },
    { id: 'p_split',  label: '8-13 / 17-22',  blocks: [['08:00', '13:00'], ['17:00', '22:00']], category: 'split'   }
  ]
};

/**
 * Helper to create a clean shift entry object
 */
window.TA191_makeShift = function (blocks, category, note) {
  return {
    type: 'shift',
    blocks: blocks,
    category: category || null,
    note: note || '',
    manualHours: null
  };
};

window.TA191_makeStatus = function (type, note) {
  return {
    type: type, // 'off' | 'vacation' | 'sick'
    blocks: [],
    note: note || '',
    manualHours: null
  };
};

/**
 * Sample December 2026 schedule transcribed from Take Away 191's paper sheets
 */
window.TA191_getSampleDecember2026 = function () {
  const S = window.TA191_makeShift;
  const ST = window.TA191_makeStatus;

  const s8_14   = () => S([['08:00', '14:00']], 'morning');
  const s8_17   = () => S([['08:00', '17:00']], 'morning');
  const s8_13   = () => S([['08:00', '13:00']], 'morning');
  const s9_13   = () => S([['09:00', '13:00']], 'morning');
  const s830_1730 = () => S([['08:30', '17:30']], 'morning');
  const s11_20  = () => S([['11:00', '20:00']], 'midday');
  const s13_17  = () => S([['13:00', '17:00']], 'midday');
  const s13_22  = () => S([['13:00', '22:00']], 'evening');
  const s17_22  = () => S([['17:00', '22:00']], 'evening');
  const sSplit  = () => S([['08:00', '13:00'], ['17:00', '22:00']], 'split');
  const off     = () => ST('off');
  const vac     = () => ST('vacation');

  const month = {};
  const set = (day, empId, entry) => {
    const d = String(day);
    if (!month[d]) month[d] = {};
    month[d][empId] = entry;
  };

  // Alessandro (13-22, off Fri & Sun: 11, 13, 18, 20, 25, 27)
  const aleDays = [9,10,12,14,15,16,17,19,21,22,23,24,26,28,29,30,31];
  const aleOff  = [11,13,18,20,25,27];
  aleDays.forEach(d => set(d, 'emp_alessandro', s13_22()));
  aleOff.forEach(d => set(d, 'emp_alessandro', off()));

  // Vincenzo
  set(4,  'emp_vincenzo', s830_1730());
  set(8,  'emp_vincenzo', sSplit());
  set(9,  'emp_vincenzo', s8_17());
  set(10, 'emp_vincenzo', s17_22());
  set(11, 'emp_vincenzo', s13_22());
  set(12, 'emp_vincenzo', off());
  set(13, 'emp_vincenzo', s13_22());
  set(14, 'emp_vincenzo', sSplit());
  set(15, 'emp_vincenzo', s13_22());
  set(16, 'emp_vincenzo', s8_17());
  set(17, 'emp_vincenzo', s17_22());
  set(18, 'emp_vincenzo', s13_22());
  set(19, 'emp_vincenzo', off());
  set(20, 'emp_vincenzo', s13_22());
  set(21, 'emp_vincenzo', sSplit());
  set(22, 'emp_vincenzo', s13_22());
  set(23, 'emp_vincenzo', s8_17());
  set(24, 'emp_vincenzo', s17_22());
  set(25, 'emp_vincenzo', s13_22());
  set(26, 'emp_vincenzo', off());
  set(27, 'emp_vincenzo', s13_22());
  set(28, 'emp_vincenzo', sSplit());
  set(29, 'emp_vincenzo', s13_22());
  set(30, 'emp_vincenzo', s8_17());
  set(31, 'emp_vincenzo', s17_22());

  // Patryk
  set(8,  'emp_patryk', s9_13());
  set(9,  'emp_patryk', s13_22());
  set(10, 'emp_patryk', s8_17());
  set(11, 'emp_patryk', sSplit());
  set(12, 'emp_patryk', sSplit());
  set(13, 'emp_patryk', sSplit());
  set(14, 'emp_patryk', off());
  set(15, 'emp_patryk', s8_13());
  set(16, 'emp_patryk', s17_22());
  set(17, 'emp_patryk', s8_17());
  set(18, 'emp_patryk', sSplit());
  set(19, 'emp_patryk', sSplit());
  set(20, 'emp_patryk', sSplit());
  set(21, 'emp_patryk', off());
  set(22, 'emp_patryk', s8_13());
  set(23, 'emp_patryk', s17_22());
  set(24, 'emp_patryk', s8_17());
  set(25, 'emp_patryk', sSplit());
  set(26, 'emp_patryk', sSplit());
  set(27, 'emp_patryk', sSplit());
  set(28, 'emp_patryk', off());
  set(29, 'emp_patryk', s8_13());
  set(30, 'emp_patryk', s17_22());
  set(31, 'emp_patryk', s8_17());

  // Anna (8-14 Mon-Fri, off Sat-Sun, FERIEN Dec 21-30)
  [8,9,10,11,14,15,16,17,18].forEach(d => set(d, 'emp_anna', s8_14()));
  [12,13,19,20].forEach(d => set(d, 'emp_anna', off()));
  [21,22,23,24,25,26,27,28,29,30].forEach(d => set(d, 'emp_anna', vac()));
  set(31, 'emp_anna', s8_14());

  // Raphael
  set(21, 'emp_raphael', off());
  set(22, 'emp_raphael', sSplit());
  set(23, 'emp_raphael', s8_13());
  set(24, 'emp_raphael', s13_22());
  set(25, 'emp_raphael', s8_17());
  set(26, 'emp_raphael', s13_17());
  set(27, 'emp_raphael', s8_17());
  set(28, 'emp_raphael', sSplit());
  set(29, 'emp_raphael', off());
  set(30, 'emp_raphael', s8_13());
  set(31, 'emp_raphael', s13_22());

  // Vito (11-20)
  [20,27,28,29,30,31].forEach(d => set(d, 'emp_vito', s11_20()));

  // Estephania (8-17)
  set(21, 'emp_estephania', off());
  [22,23,24,25,26,28,29,30].forEach(d => set(d, 'emp_estephania', s8_17()));
  set(27, 'emp_estephania', off());

  return month;
};
