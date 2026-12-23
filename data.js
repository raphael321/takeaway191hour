/* ==========================================================================
   Take Away 191 — Default Settings & Shift Presets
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

  // Never put real names or shifts here: this file is readable without login.
  staff: [],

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
