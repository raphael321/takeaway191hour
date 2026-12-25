/* ==========================================================================
   Take Away 191 — Interactive Roster Application
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'ta191_roster_state_v1';
  const MAX_HISTORY = 40;

  // Application state
  let state = null;
  let currentYear = new Date().getFullYear();
  let currentMonth = new Date().getMonth(); // 0..11
  let editMode = 'edit'; // 'edit' | 'paint'
  let activeStamp = null; // { kind: 'preset', presetId } | { kind: 'status', status }
  let isPointerPainting = false;
  let paintSnapshotTaken = false;
  let activePopoverCell = null; // { day, empId, el }
  let activePatternEmpId = null;
  let cloudStatusState = 'local';

  // Access: in cloud mode nothing can be edited until the real schedule is loaded
  const LANG_KEY = 'ta191_lang';
  let cloudMode = false;
  let cloudLoaded = false;
  let cloudRole = null;

  function canEdit() {
    return !cloudMode || (cloudLoaded && (cloudRole === 'owner' || cloudRole === 'manager'));
  }

  const undoStack = [];
  const redoStack = [];
  let toastTimer = null;

  // ========================================================================
  // HELPERS
  // ========================================================================
  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getLang() {
    // Per device, so one person switching language does not change it for everyone
    let saved = null;
    try { saved = localStorage.getItem(LANG_KEY); } catch (_) {}
    if (saved && window.TA191_I18N[saved]) return saved;
    return (state && state.settings && state.settings.lang) || 'de';
  }

  function t(key, vars) {
    const dict = window.TA191_I18N[getLang()] || window.TA191_I18N.en;
    let text = dict[key] !== undefined ? dict[key] : (window.TA191_I18N.en[key] || key);
    if (vars && typeof text === 'string') {
      Object.keys(vars).forEach((k) => {
        text = text.replace(new RegExp('\\{' + k + '\\}', 'g'), vars[k]);
      });
    }
    return text;
  }

  function getMonthKey(year, monthIndex) {
    return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  }

  function getDaysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
  }

  function parseTimeToHours(timeStr) {
    if (!timeStr || typeof timeStr !== 'string') return 0;
    const parts = timeStr.split(':');
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1] || '0', 10);
    if (isNaN(h) || isNaN(m)) return 0;
    return h + m / 60;
  }

  function formatCompactTime(timeStr) {
    if (!timeStr) return '';
    const [hStr, mStr] = timeStr.split(':');
    const h = parseInt(hStr, 10);
    const m = parseInt(mStr || '0', 10);
    if (isNaN(h)) return timeStr;
    return m === 0 ? String(h) : `${h}:${String(m).padStart(2, '0')}`;
  }

  function formatBlocks(blocks) {
    if (!blocks || !blocks.length) return '';
    return blocks
      .map(([s, e]) => `${formatCompactTime(s)}-${formatCompactTime(e)}`)
      .join(' / ');
  }

  function inferCategory(blocks) {
    if (!blocks || !blocks.length) return 'morning';
    if (blocks.length > 1) return 'split';
    const startH = parseTimeToHours(blocks[0][0]);
    if (startH >= 12.5) return 'evening';
    if (startH >= 10) return 'midday';
    return 'morning';
  }

  function calcEntryHours(entry) {
    if (!entry || entry.type !== 'shift') return 0;
    if (entry.manualHours !== null && entry.manualHours !== undefined && entry.manualHours !== '') {
      const val = parseFloat(entry.manualHours);
      if (!isNaN(val) && val >= 0) return val;
    }
    if (!entry.blocks || !entry.blocks.length) return 0;

    let total = 0;
    entry.blocks.forEach(([s, e]) => {
      const start = parseTimeToHours(s);
      const end = parseTimeToHours(e);
      let diff = end - start;
      if (diff < 0) diff += 24; // overnight
      total += diff;
    });

    // Optional break deduction for single continuous shifts
    if (
      state.settings.hoursMode === 'deduct' &&
      entry.blocks.length === 1 &&
      total > Number(state.settings.breakThresholdHours || 6)
    ) {
      total = Math.max(0, total - Number(state.settings.breakDeductionMinutes || 30) / 60);
    }

    return Math.round(total * 100) / 100;
  }

  function formatHoursNumber(h) {
    if (!h) return '0';
    return Number.isInteger(h) ? String(h) : h.toFixed(1).replace(/\.0$/, '');
  }

  function shiftCoversAM(entry) {
    if (!entry || entry.type !== 'shift' || !entry.blocks) return false;
    return entry.blocks.some(([s]) => parseTimeToHours(s) < 13);
  }

  function shiftCoversPM(entry) {
    if (!entry || entry.type !== 'shift' || !entry.blocks) return false;
    return entry.blocks.some(([s, e]) => {
      const start = parseTimeToHours(s);
      const end = parseTimeToHours(e);
      return end > 15 || end < start;
    });
  }

  function showToast(msg, ms) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms || 2400);
  }

  // ========================================================================
  // PERSISTENCE & UNDO/REDO
  // ========================================================================
  function createInitialState() {
    return {
      settings: clone(window.TA191_DEFAULTS.settings),
      staff: clone(window.TA191_DEFAULTS.staff),
      presets: clone(window.TA191_DEFAULTS.presets),
      schedules: {}
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.settings && Array.isArray(parsed.staff)) {
          // Ensure any newly added setting keys have defaults
          parsed.settings = Object.assign({}, window.TA191_DEFAULTS.settings, parsed.settings);
          if (!Array.isArray(parsed.presets)) parsed.presets = clone(window.TA191_DEFAULTS.presets);
          if (!parsed.schedules) parsed.schedules = {};
          return parsed;
        }
      }
    } catch (err) {
      console.warn('Could not load saved state:', err);
    }
    return createInitialState();
  }

  function saveState() {
    if (cloudMode) {
      if (!canEdit()) return;
      window.TA191_CLOUD.persist(state);
      window.TA191_CLOUD.scheduleSync();
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn('Could not save state:', err);
    }
  }

  function clearHistory() {
    undoStack.length = 0;
    redoStack.length = 0;
    updateHistoryButtons();
  }

  function pushHistory() {
    undoStack.push(clone(state));
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
    updateHistoryButtons();
  }

  function undo() {
    if (!canEdit() || !undoStack.length) return;
    redoStack.push(clone(state));
    state = undoStack.pop();
    saveState();
    closePopover();
    renderAll();
    updateHistoryButtons();
    showToast(t('toastUndo'));
  }

  function redo() {
    if (!canEdit() || !redoStack.length) return;
    undoStack.push(clone(state));
    state = redoStack.pop();
    saveState();
    closePopover();
    renderAll();
    updateHistoryButtons();
    showToast(t('toastRedo'));
  }

  function updateHistoryButtons() {
    document.getElementById('btnUndo').disabled = undoStack.length === 0;
    document.getElementById('btnRedo').disabled = redoStack.length === 0;
  }

  // ========================================================================
  // SCHEDULE DATA MUTATION
  // ========================================================================
  function getMonthData(year, monthIndex) {
    const key = getMonthKey(year, monthIndex);
    return state.schedules[key] || {};
  }

  function setCellEntry(day, empId, entry) {
    setEntryIn(getMonthKey(currentYear, currentMonth), day, empId, entry);
  }

  function setEntryIn(key, day, empId, entry) {
    if (!state.schedules[key]) state.schedules[key] = {};
    const dKey = String(day);
    if (!state.schedules[key][dKey]) state.schedules[key][dKey] = {};

    if (!entry) {
      delete state.schedules[key][dKey][empId];
      if (Object.keys(state.schedules[key][dKey]).length === 0) {
        delete state.schedules[key][dKey];
      }
    } else {
      state.schedules[key][dKey][empId] = clone(entry);
    }
  }

  function getCellEntry(day, empId) {
    const m = getMonthData(currentYear, currentMonth);
    return (m[String(day)] && m[String(day)][empId]) || null;
  }

  function buildStampEntry(stamp) {
    if (!stamp) return null;
    if (stamp.kind === 'status') {
      if (stamp.status === 'clear') return null;
      return window.TA191_makeStatus(stamp.status);
    }
    if (stamp.kind === 'preset') {
      const preset = state.presets.find((p) => p.id === stamp.presetId);
      if (!preset) return null;
      return window.TA191_makeShift(clone(preset.blocks), preset.category || inferCategory(preset.blocks));
    }
    return null;
  }

  // ========================================================================
  // RENDERING: I18N, HEADER, PALETTE, TABLE, KPIS, PRINT
  // ========================================================================
  function applyTranslations() {
    const lang = getLang();
    document.documentElement.lang = lang;

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      el.textContent = t(key);
    });

    // Placeholders
    document.getElementById('popNote').placeholder = t('notePlaceholder');
    document.getElementById('popManualHours').placeholder = t('manualHoursPlaceholder');
    document.getElementById('newStaffName').placeholder = t('staffNamePlaceholder');
    document.getElementById('newStaffRole').placeholder = t('staffRolePlaceholder');
    document.getElementById('newStaffTarget').placeholder = t('staffTargetPlaceholder');
    document.getElementById('newPresetLabel').placeholder = t('presetLabelPlaceholder');
    document.getElementById('gateEmailInput').placeholder = t('cloudEmailLabel');
    document.getElementById('gatePasswordInput').placeholder = t('cloudPasswordLabel');
    document.getElementById('cloudEmailInput').placeholder = t('cloudEmailLabel');
    document.getElementById('cloudPasswordInput').placeholder = t('cloudPasswordLabel');

    // Language switcher buttons
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === lang);
    });

    // Shop branding
    document.getElementById('shopNameDisplay').textContent = state.settings.shopName;
    document.getElementById('shopSubtitleDisplay').textContent = state.settings.shopSubtitle;
    document.title = `${state.settings.shopName} — ${t('appSubtitle')}`;

    renderMonthSelectors();
    updateModeUI();
    updateCloudStatusUI(cloudStatusState);
  }

  function renderMonthSelectors() {
    const monthSel = document.getElementById('selectMonth');
    const yearSel = document.getElementById('selectYear');
    const months = t('months');

    monthSel.innerHTML = months
      .map((name, idx) => `<option value="${idx}" ${idx === currentMonth ? 'selected' : ''}>${escHtml(name)}</option>`)
      .join('');

    const startY = Math.min(currentYear - 2, 2024);
    const endY = Math.max(currentYear + 3, 2030);
    let yHtml = '';
    for (let y = startY; y <= endY; y++) {
      yHtml += `<option value="${y}" ${y === currentYear ? 'selected' : ''}>${y}</option>`;
    }
    yearSel.innerHTML = yHtml;
  }

  function updateModeUI() {
    const isPaint = editMode === 'paint';
    document.body.classList.toggle('paint-mode-active', isPaint);
    document.getElementById('btnModeEdit').classList.toggle('active', !isPaint);
    document.getElementById('btnModePaint').classList.toggle('active', isPaint);

    const hintEl = document.getElementById('modeHintText');
    hintEl.textContent = isPaint ? t('paintHint') : t('editHint');
    hintEl.classList.toggle('paint-active', isPaint);

    renderPaintPalette();
  }

  function renderPaintPalette() {
    const wrap = document.getElementById('paintPalette');
    const items = [];

    state.presets.forEach((p) => {
      const active = editMode === 'paint' && activeStamp && activeStamp.kind === 'preset' && activeStamp.presetId === p.id;
      const cat = p.category || inferCategory(p.blocks);
      items.push(
        `<button type="button" class="stamp-pill cat-${escHtml(cat)} ${active ? 'active' : ''}" data-stamp-preset="${escHtml(p.id)}">${escHtml(p.label || formatBlocks(p.blocks))}</button>`
      );
    });

    const statuses = [
      { id: 'off', label: `${t('statusOffShort')} ${t('statusOff')}`, cls: 'cat-off' },
      { id: 'vacation', label: t('statusVacation'), cls: 'cat-vacation' },
      { id: 'sick', label: t('statusSick'), cls: 'cat-sick' },
      { id: 'clear', label: t('statusClear'), cls: 'cat-clear' }
    ];

    statuses.forEach((s) => {
      const active = editMode === 'paint' && activeStamp && activeStamp.kind === 'status' && activeStamp.status === s.id;
      items.push(
        `<button type="button" class="stamp-pill ${s.cls} ${active ? 'active' : ''}" data-stamp-status="${s.id}">${escHtml(s.label)}</button>`
      );
    });

    wrap.innerHTML = items.join('');
  }

  function renderEntryHTML(entry) {
    if (!entry) return '';
    let badgeHtml = '';
    if (entry.type === 'off') {
      badgeHtml = `<span class="shift-badge type-off">${escHtml(t('statusOffShort'))}</span>`;
    } else if (entry.type === 'vacation') {
      badgeHtml = `<span class="shift-badge type-vacation">${escHtml(t('statusVacationShort'))}</span>`;
    } else if (entry.type === 'sick') {
      badgeHtml = `<span class="shift-badge type-sick">${escHtml(t('statusSickShort'))}</span>`;
    } else if (entry.type === 'shift') {
      const cat = entry.category || inferCategory(entry.blocks);
      const label = (entry.blocks || [])
        .map((b) => `<span class="time-range">${escHtml(formatBlocks([b]))}</span>`)
        .join(' / ');
      badgeHtml = `<span class="shift-badge cat-${escHtml(cat)}"><span>${label}</span></span>`;
    }

    const noteHtml = entry.note
      ? `<span class="cell-note-dot" title="${escHtml(entry.note)}"></span><span class="cell-note-sub">${escHtml(entry.note)}</span>`
      : '';

    return badgeHtml + noteHtml;
  }

  function renderTable() {
    const daysCount = getDaysInMonth(currentYear, currentMonth);
    const weekdays = t('weekdaysShort');
    const monthData = getMonthData(currentYear, currentMonth);
    const showCoverage = !!state.settings.showCoverage;
    const showSummary = !!state.settings.showSummaryRow;

    document.body.classList.toggle('hide-print-totals', !state.settings.showPrintTotals);

    const today = new Date();
    const isCurrentMonthToday = today.getFullYear() === currentYear && today.getMonth() === currentMonth;
    const todayDay = today.getDate();

    // 1. THEAD
    const headCols = [
      `<th class="col-date">${escHtml(t('dateCol'))}</th>`
    ];
    state.staff.forEach((emp) => {
      headCols.push(`
        <th>
          <button type="button" class="emp-th-btn" data-emp-pattern="${escHtml(emp.id)}" title="${escHtml(t('staffQuickPattern'))}">
            <span class="emp-th-top">
              <span class="emp-dot" style="background:${escHtml(emp.color || '#1F4E3D')}"></span>
              <span>${escHtml(emp.name)}</span>
            </span>
            ${emp.role ? `<span class="emp-th-role">${escHtml(emp.role)}</span>` : ''}
          </button>
        </th>
      `);
    });
    headCols.push(
      `<th class="col-add-emp no-print"><button type="button" class="btn-add-col" id="btnQuickAddStaff" title="${escHtml(t('addStaffBtn'))}">+</button></th>`
    );
    if (showCoverage) {
      headCols.push(`<th class="col-coverage no-print">${escHtml(t('coverageCol'))}</th>`);
    }
    document.getElementById('rosterHead').innerHTML = `<tr>${headCols.join('')}</tr>`;

    // 2. TBODY + Accumulators
    const empStats = {};
    state.staff.forEach((emp) => {
      empStats[emp.id] = { hours: 0, workDays: 0, offDays: 0, vacDays: 0 };
    });

    let totalMonthHours = 0;
    let totalStaffDaysWorked = 0;
    let activeScheduledDays = 0;

    const bodyRows = [];
    for (let day = 1; day <= daysCount; day++) {
      const dateObj = new Date(currentYear, currentMonth, day);
      const dow = dateObj.getDay(); // 0=Sun, 6=Sat
      const isWeekend = dow === 0 || dow === 6;
      const isToday = isCurrentMonthToday && day === todayDay;

      const dayMap = monthData[String(day)] || {};
      let dayAM = 0;
      let dayPM = 0;
      let dayWorkers = 0;

      const cells = [
        `<td class="cell-date">
          <div class="date-inner">
            <span class="date-num">${String(day).padStart(2, '0')}</span>
            <span class="date-wd">${escHtml(weekdays[dow])}</span>
          </div>
        </td>`
      ];

      state.staff.forEach((emp) => {
        const entry = dayMap[emp.id] || null;
        if (entry) {
          if (entry.type === 'shift') {
            const h = calcEntryHours(entry);
            empStats[emp.id].hours += h;
            empStats[emp.id].workDays += 1;
            totalMonthHours += h;
            dayWorkers += 1;
            if (shiftCoversAM(entry)) dayAM += 1;
            if (shiftCoversPM(entry)) dayPM += 1;
          } else if (entry.type === 'off') {
            empStats[emp.id].offDays += 1;
          } else if (entry.type === 'vacation') {
            empStats[emp.id].vacDays += 1;
          }
        }

        const selectedCls =
          activePopoverCell && activePopoverCell.day === day && activePopoverCell.empId === emp.id
            ? 'is-selected'
            : '';

        cells.push(
          `<td class="shift-cell ${selectedCls}" data-day="${day}" data-emp="${escHtml(emp.id)}">${renderEntryHTML(entry)}</td>`
        );
      });

      if (dayWorkers > 0) {
        activeScheduledDays += 1;
        totalStaffDaysWorked += dayWorkers;
      }

      cells.push(`<td class="col-add-emp no-print"></td>`);

      if (showCoverage) {
        cells.push(`
          <td class="cell-coverage no-print">
            <div class="cov-chips">
              <span class="cov-pill ${dayAM ? 'cov-am' : 'cov-zero'}">${escHtml(t('amShort'))}:${dayAM}</span>
              <span class="cov-pill ${dayPM ? 'cov-pm' : 'cov-zero'}">${escHtml(t('pmShort'))}:${dayPM}</span>
            </div>
          </td>
        `);
      }

      const rowCls = [isWeekend ? 'is-weekend' : '', isToday ? 'is-today' : ''].filter(Boolean).join(' ');
      bodyRows.push(`<tr class="${rowCls}">${cells.join('')}</tr>`);
    }

    document.getElementById('rosterBody').innerHTML = bodyRows.join('');

    // 3. TFOOT Summary
    const footEl = document.getElementById('rosterFoot');
    if (showSummary) {
      const footCells = [`<td class="foot-label">${escHtml(t('summaryHours'))}</td>`];
      state.staff.forEach((emp) => {
        const st = empStats[emp.id];
        const hoursRounded = Math.round(st.hours * 100) / 100;
        let targetHtml = '';
        if (emp.targetHours && Number(emp.targetHours) > 0) {
          const diff = Math.round((hoursRounded - Number(emp.targetHours)) * 10) / 10;
          const sign = diff > 0 ? '+' : '';
          targetHtml = `<span class="foot-target ${diff > 0 ? 'over' : 'ok'}">${sign}${diff}h</span>`;
        }
        footCells.push(`
          <td>
            <div class="foot-hours">${formatHoursNumber(hoursRounded)} ${escHtml(t('hoursUnit'))}</div>
            <div class="foot-meta">
              <span>${st.workDays}${escHtml(t('daysUnit'))}</span>
              <span>· ${escHtml(t('statusOffShort'))}:${st.offDays}</span>
              ${st.vacDays ? `<span>· ${escHtml(t('summaryVacation').slice(0, 3))}:${st.vacDays}</span>` : ''}
            </div>
            ${targetHtml}
          </td>
        `);
      });
      footCells.push(`<td class="col-add-emp no-print"></td>`);
      if (showCoverage) {
        footCells.push(`<td class="cell-coverage no-print"><strong>${formatHoursNumber(Math.round(totalMonthHours * 10) / 10)}h</strong></td>`);
      }
      footEl.innerHTML = `<tr>${footCells.join('')}</tr>`;
    } else {
      footEl.innerHTML = '';
    }

    // 4. KPIs
    document.getElementById('kpiStaffCount').textContent = String(state.staff.length);
    document.getElementById('kpiTotalHours').textContent = `${formatHoursNumber(Math.round(totalMonthHours * 10) / 10)} ${t('hoursUnit')}`;
    const avgDaily = activeScheduledDays ? (totalStaffDaysWorked / activeScheduledDays).toFixed(1) : '0';
    document.getElementById('kpiAvgDaily').textContent = avgDaily;

    // 5. Print Header / Footer
    const monthName = t('months')[currentMonth];
    const startStr = `01. ${monthName}`;
    const endStr = `${String(daysCount).padStart(2, '0')}. ${monthName} ${currentYear}`;
    document.getElementById('printShopName').textContent = state.settings.shopName;
    document.getElementById('printShopSub').textContent = state.settings.shopSubtitle;
    document.getElementById('printTitleRange').textContent = `${t('printHeaderPrefix')} · ${t('printRange', { start: startStr, end: endStr })}`;
    document.getElementById('printLegend').textContent = `${t('statusOffShort')} = ${t('statusOff')} · ${t('statusVacationShort')} = ${t('statusVacation')}`;
    document.getElementById('printFooterLeft').textContent = t('printFooterNote');
    document.getElementById('printFooterRight').textContent = new Date().toLocaleDateString();
  }

  /** Bring today's row into view inside the schedule (no-op for other months). */
  function scrollToToday() {
    const row = document.querySelector('#rosterBody tr.is-today');
    if (!row) return;
    const box = row.closest('.table-scroll');
    const head = document.getElementById('rosterHead').offsetHeight;
    box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - head - row.offsetHeight;
  }

  function updateAccessUI() {
    const locked = !canEdit();
    if (locked) editMode = 'edit';
    document.body.classList.toggle('read-only', locked);
    const banner = document.getElementById('accessBanner');
    banner.classList.toggle('hidden', !locked);
    document.getElementById('accessBannerText').textContent = cloudLoaded ? t('bannerViewOnly') : t('bannerOffline');
    document.getElementById('btnRetryLoad').classList.toggle('hidden', cloudLoaded);
  }

  function renderAll() {
    updateAccessUI();
    applyTranslations();
    renderTable();
  }

  // ========================================================================
  // CELL POPOVER (CLICK TO EDIT)
  // ========================================================================
  function openPopover(day, empId, cellEl) {
    const emp = state.staff.find((e) => e.id === empId);
    if (!emp || !canEdit()) return;

    // Remove previous highlight
    document.querySelectorAll('.shift-cell.is-selected').forEach((el) => el.classList.remove('is-selected'));
    cellEl.classList.add('is-selected');
    activePopoverCell = { day, empId, el: cellEl };

    const dateObj = new Date(currentYear, currentMonth, day);
    const wd = t('weekdaysShort')[dateObj.getDay()];
    const mName = t('months')[currentMonth];

    document.getElementById('popEmpName').textContent = emp.name;
    document.getElementById('popDateLabel').textContent = `${wd}, ${day} ${mName}`;

    // Render quick preset chips inside popover
    const presetGrid = document.getElementById('popPresetGrid');
    presetGrid.innerHTML = state.presets
      .map((p) => {
        const cat = p.category || inferCategory(p.blocks);
        const label = p.label || formatBlocks(p.blocks);
        const span = label.length > 9 ? 'span-2' : '';
        return `<button type="button" class="pop-chip cat-${escHtml(cat)} ${span}" data-pop-preset="${escHtml(p.id)}">${escHtml(label)}</button>`;
      })
      .join('');

    // Populate custom form from existing cell entry
    const entry = getCellEntry(day, empId);
    const splitToggle = document.getElementById('popSplitToggle');
    const block2Row = document.getElementById('popBlock2Row');

    if (entry && entry.type === 'shift' && entry.blocks && entry.blocks.length) {
      document.getElementById('popStart1').value = entry.blocks[0][0] || '08:00';
      document.getElementById('popEnd1').value = entry.blocks[0][1] || '17:00';
      const isSplit = entry.blocks.length > 1;
      splitToggle.checked = isSplit;
      block2Row.classList.toggle('hidden', !isSplit);
      if (isSplit) {
        document.getElementById('popStart2').value = entry.blocks[1][0] || '17:00';
        document.getElementById('popEnd2').value = entry.blocks[1][1] || '22:00';
      }
      document.getElementById('popManualHours').value = entry.manualHours !== null && entry.manualHours !== undefined ? entry.manualHours : '';
      document.getElementById('popNote').value = entry.note || '';
    } else {
      document.getElementById('popStart1').value = '08:00';
      document.getElementById('popEnd1').value = '17:00';
      splitToggle.checked = false;
      block2Row.classList.add('hidden');
      document.getElementById('popStart2').value = '17:00';
      document.getElementById('popEnd2').value = '22:00';
      document.getElementById('popManualHours').value = '';
      document.getElementById('popNote').value = (entry && entry.note) || '';
    }

    // Reset range controls
    const daysInMonth = getDaysInMonth(currentYear, currentMonth);
    document.getElementById('popRangeToggle').checked = false;
    document.getElementById('popRangeInputs').classList.add('hidden');
    const endDayInput = document.getElementById('popRangeEndDay');
    endDayInput.min = day;
    endDayInput.max = daysInMonth;
    endDayInput.value = Math.min(daysInMonth, day + 4);

    // Position smartly inside viewport
    const pop = document.getElementById('cellPopover');
    pop.classList.remove('hidden');

    const rect = cellEl.getBoundingClientRect();
    const popW = pop.offsetWidth || 326;
    const popH = pop.offsetHeight || 420;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.right + 10;
    if (left + popW > vw - 12) {
      left = rect.left - popW - 10;
    }
    if (left < 12) {
      left = Math.max(12, Math.min(vw - popW - 12, rect.left));
    }

    let top = rect.top - 24;
    if (top + popH > vh - 12) {
      top = vh - popH - 12;
    }
    if (top < 12) top = 12;

    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function closePopover() {
    document.getElementById('cellPopover').classList.add('hidden');
    document.querySelectorAll('.shift-cell.is-selected').forEach((el) => el.classList.remove('is-selected'));
    activePopoverCell = null;
  }

  function applyEntryToPopoverTarget(entry) {
    if (!activePopoverCell) return;
    const { day, empId } = activePopoverCell;
    const rangeOn = document.getElementById('popRangeToggle').checked;
    const maxDay = getDaysInMonth(currentYear, currentMonth);
    let endDay = day;
    if (rangeOn) {
      const parsed = parseInt(document.getElementById('popRangeEndDay').value, 10);
      if (!isNaN(parsed)) {
        endDay = Math.max(day, Math.min(maxDay, parsed));
      }
    }

    pushHistory();
    for (let d = day; d <= endDay; d++) {
      setCellEntry(d, empId, entry);
    }
    saveState();
    closePopover();
    renderTable();
  }

  // ========================================================================
  // MODALS: STAFF, WEEKLY PATTERN, PRESETS, SETTINGS
  // ========================================================================
  function openModal(id) {
    closePopover();
    document.getElementById('modalBackdrop').classList.remove('hidden');
    document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
    document.getElementById(id).classList.remove('hidden');
  }

  function closeModals() {
    document.getElementById('modalBackdrop').classList.add('hidden');
    document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
    activePatternEmpId = null;
  }

  // --- Job (function) of a person ---
  // Stored as the role text, so it is shared with everyone and shown in the table
  const JOBS = { pizza: 'Pizza', counter: 'Counter', kitchen: 'Kitchen', allround: 'All-rounder' };

  function jobOf(role) {
    const group = window.TA191_AUTO_PLAN.roleGroup(role);
    if (group) return group;
    if (/all-?\s?round|jolly/i.test(role || '')) return 'allround';
    return role ? 'other' : '';
  }

  function jobOptions(selected) {
    return ['', ...Object.keys(JOBS), 'other']
      .map((k) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${escHtml(t('job_' + (k || 'none')))}</option>`)
      .join('');
  }

  // --- Staff Modal ---
  function renderStaffModal() {
    document.getElementById('newStaffJob').innerHTML = jobOptions('');
    document.getElementById('newStaffRole').classList.add('hidden');
    const container = document.getElementById('staffListContainer');
    container.innerHTML = state.staff
      .map((emp, idx) => `
        <div class="list-row" data-staff-id="${escHtml(emp.id)}">
          <input type="color" class="st-color" value="${escHtml(emp.color || '#1F4E3D')}" title="Color" />
          <input type="text" class="st-name" value="${escHtml(emp.name)}" maxlength="28" />
          <div class="role-cell">
            <select class="st-job" aria-label="${escHtml(`${emp.name}: ${t('jobLabel')}`)}">${jobOptions(jobOf(emp.role))}</select>
            <input type="text" class="st-role ${jobOf(emp.role) === 'other' ? '' : 'hidden'}" value="${jobOf(emp.role) === 'other' ? escHtml(emp.role) : ''}" placeholder="${escHtml(t('staffRolePlaceholder'))}" maxlength="32" />
          </div>
          <input type="number" class="st-target" value="${emp.targetHours || ''}" min="0" max="350" placeholder="h/mo" />
          <div class="row-actions">
            <button type="button" class="icon-btn-xs" data-staff-move="-1" ${idx === 0 ? 'disabled' : ''} title="${escHtml(t('moveLeft'))}">↑</button>
            <button type="button" class="icon-btn-xs" data-staff-move="1" ${idx === state.staff.length - 1 ? 'disabled' : ''} title="${escHtml(t('moveRight'))}">↓</button>
            <button type="button" class="icon-btn-xs" data-staff-pattern="${escHtml(emp.id)}" title="${escHtml(t('staffQuickPattern'))}">▦</button>
            <button type="button" class="icon-btn-xs" data-staff-del="${escHtml(emp.id)}" title="${escHtml(t('removeStaff'))}" style="color:var(--pomodoro)">✕</button>
          </div>
        </div>
      `)
      .join('');
  }

  // --- Weekly Pattern Modal ---
  function openPatternModal(empId) {
    const emp = state.staff.find((e) => e.id === empId);
    if (!emp || !canEdit()) return;
    activePatternEmpId = empId;

    document.getElementById('patternModalTitle').textContent = t('patternModalTitle', { name: emp.name });

    // Monday (1) .. Saturday (6), Sunday (0)
    const dayOrder = [1, 2, 3, 4, 5, 6, 0];
    const wdFull = t('weekdaysFull');

    const optionItems = [
      `<option value="">${escHtml(t('keepEmpty'))}</option>`,
      ...state.presets.map((p) => `<option value="preset:${escHtml(p.id)}">${escHtml(p.label || formatBlocks(p.blocks))}</option>`),
      `<option value="status:off">${escHtml(t('statusOffShort'))} — ${escHtml(t('statusOff'))}</option>`,
      `<option value="status:vacation">${escHtml(t('statusVacation'))}</option>`,
      `<option value="status:clear">${escHtml(t('statusClear'))}</option>`
    ].join('');

    const container = document.getElementById('patternDaysContainer');
    container.innerHTML = dayOrder
      .map((dow) => {
        const isWknd = dow === 0 || dow === 6;
        return `
          <div class="pattern-day-row ${isWknd ? 'is-wknd' : ''}">
            <label for="patDay_${dow}">${escHtml(wdFull[dow])}</label>
            <select id="patDay_${dow}" data-pat-dow="${dow}">${optionItems}</select>
          </div>
        `;
      })
      .join('');

    openModal('patternModal');
  }

  // --- Automatic Schedule Modal ---
  const AUTO_KEY = 'ta191_autoplan_v1'; // last choices on this device (ids only, no names)
  const WEEK = [1, 2, 3, 4, 5, 6, 0];
  let autoCfg = null;
  let autoPlan = null;
  let autoStep = 'form'; // 'form' | 'result' | 'person'
  let autoBackTo = 'form'; // where the person panel returns to; 'close' when opened from the toolbar
  let autoPersonId = null;
  let autoFreed = null; // shifts opened by an absence that was just entered

  const autoDate = (day) => `${getMonthKey(currentYear, currentMonth)}-${String(day).padStart(2, '0')}`;
  const entryAt = (date, empId) => {
    const month = state.schedules[date.slice(0, 7)];
    const day = month && month[String(Number(date.slice(8)))];
    return (day && day[empId]) || null;
  };

  function loadAutoConfig(fresh) {
    const base = window.TA191_AUTO_PLAN.suggest(state.staff, state.presets, state.schedules);
    let saved = null;
    if (!fresh) {
      try { saved = JSON.parse(localStorage.getItem(AUTO_KEY)); } catch (_) {}
    }
    autoCfg = Object.assign({ weekdays: WEEK.slice(), minRest: 11, keep: true, useOff: false, markOff: true, takeTurns: true }, base, saved || {});
    // Staff or shifts may have changed since the choices were saved
    const valid = new Set(state.presets.map((p) => p.id));
    autoCfg.people = {};
    state.staff.forEach((e) => {
      const p = (saved && saved.people && saved.people[e.id]) || base.people[e.id];
      autoCfg.people[e.id] = Object.assign({}, p, { presetIds: p.presetIds.filter((id) => valid.has(id)) });
    });
  }

  function setAutoRange(fromDay) {
    const last = getDaysInMonth(currentYear, currentMonth);
    const from = document.getElementById('autoFrom');
    const to = document.getElementById('autoTo');
    from.max = to.max = last;
    from.value = fromDay;
    to.value = last;
  }

  function prepareAuto() {
    loadAutoConfig(false);
    autoPlan = null;
    autoFreed = null;
    const now = new Date();
    const isThisMonth = now.getFullYear() === currentYear && now.getMonth() === currentMonth;
    setAutoRange(isThisMonth ? Math.min(getDaysInMonth(currentYear, currentMonth), now.getDate() + 1) : 1);
  }

  function openAutoModal() {
    if (!canEdit()) return;
    prepareAuto();
    renderAutoForm();
    showAutoStep('form');
    openModal('autoModal');
  }

  /** Toolbar "Vacation" button: same person panel, with a choice of person. */
  function openAbsenceModal() {
    if (!canEdit()) return;
    if (!state.staff.length) { document.getElementById('btnManageStaff').click(); return; }
    prepareAuto();
    openAutoPerson(state.staff[0].id, 'close');
    openModal('autoModal');
  }

  function openAutoPerson(empId, backTo) {
    autoPersonId = empId;
    autoBackTo = backTo;
    autoFreed = null;
    const el = (id) => document.getElementById(id);
    el('absFrom').value = '';
    el('absTo').value = '';
    renderAutoPerson();
    showAutoStep('person');
  }

  function showAutoStep(step) {
    autoStep = step;
    ['form', 'result', 'person'].forEach((x) => {
      document.getElementById({ form: 'autoForm', result: 'autoResult', person: 'autoPerson' }[x]).classList.toggle('hidden', x !== step);
    });
    const month = `${t('months')[currentMonth]} ${currentYear}`;
    const absenceOnly = step === 'person' && autoBackTo === 'close';
    document.getElementById('autoTitle').textContent = t(absenceOnly ? 'absTitle' : 'autoTitle');
    document.getElementById('autoDesc').textContent = absenceOnly ? '' : month;
  }

  function renderAutoPerson() {
    const el = (id) => document.getElementById(id);
    const emp = state.staff.find((e) => e.id === autoPersonId);
    if (!emp) { closeModals(); return; }
    const p = autoCfg.people[emp.id];
    const wd = t('weekdaysShort');
    el('absPerson').innerHTML = state.staff
      .map((e) => `<option value="${escHtml(e.id)}" ${e.id === emp.id ? 'selected' : ''}>${escHtml(e.name)}</option>`).join('');
    el('absList').innerHTML = currentAbsences(emp.id).map((v) => `
      <div class="abs-row type-${v.type}"><span>${escHtml(absenceLabel(v))}</span>
        <button type="button" class="icon-btn-xs" data-abs-del="${v.type}|${v.from}|${v.to}" aria-label="${escHtml(`${t('absRemove')}: ${absenceLabel(v)}`)}">✕</button></div>`).join('');
    el('absFreed').classList.toggle('hidden', !autoFreed);
    if (autoFreed) el('absFreedText').textContent = t('absFreed', { n: autoFreed.count });
    el('absCover').classList.toggle('hidden', autoBackTo !== 'close');
    el('autoPersonOptions').classList.toggle('hidden', autoBackTo === 'close');
    el('autoPersonOptions').innerHTML = `
      <label class="inline-check"><input type="checkbox" id="autoPersonOn" ${p.on ? 'checked' : ''} /> <span>${escHtml(t('autoInPlan'))}</span></label>
      <div class="auto-label">${escHtml(t('jobLabel'))}</div>
      <div class="auto-chips">${Object.keys(JOBS).map((k) => autoChip(t('job_' + k), jobOf(emp.role) === k, `data-auto-job="${k}"`)).join('')}</div>
      <div class="auto-label">${escHtml(t('autoMaxDays'))}</div>
      <div class="auto-chips">${[1, 2, 3, 4, 5, 6].map((n) => autoChip(String(n), p.maxDays === n, `data-auto-max="${n}"`)).join('')}</div>
      <div class="auto-label">${escHtml(t('autoOffDays'))}</div>
      <div class="auto-chips">${WEEK.map((d) => autoChip(wd[d], p.offDays.includes(d), `data-auto-off="${d}"`)).join('')}</div>
      <div class="auto-label">${escHtml(t('autoCanDo'))}</div>
      <div class="auto-chips">${state.presets.map((x) => autoChip(x.label || formatBlocks(x.blocks), p.presetIds.includes(x.id), `data-auto-preset="${escHtml(x.id)}"`)).join('')}</div>`;
    el('autoPersonDone').textContent = t(autoBackTo === 'result' ? 'autoUpdatePlan' : 'autoDone');
  }

  function leaveAutoPerson() {
    if (autoBackTo === 'close') { closeModals(); return; }
    renderAutoForm();
    if (autoBackTo === 'result') runAutoPlan(true);
    if (autoStep === 'person') showAutoStep('form');
  }

  /** From the toolbar panel: look for people to take over the freed shifts. */
  function coverAbsence() {
    const from = autoFreed.from;
    const to = autoFreed.to;
    const first = autoDate(1);
    const start = from < first && to >= first ? first : from;
    currentYear = Number(start.slice(0, 4));
    currentMonth = Number(start.slice(5, 7)) - 1;
    renderMonthSelectors();
    renderTable();
    setAutoRange(Number(start.slice(8)));
    if (to.slice(0, 7) === start.slice(0, 7)) document.getElementById('autoTo').value = Number(to.slice(8));
    autoCfg.keep = true;
    autoCfg.weekdays = WEEK.slice();
    renderAutoForm();
    autoBackTo = 'form';
    showAutoStep('form');
    runAutoPlan(false);
  }

  const autoChip = (label, on, data, cls) =>
    `<button type="button" class="auto-chip ${cls || ''} ${on ? 'on' : ''}" aria-pressed="${on}" ${data}>${escHtml(label)}</button>`;

  const formatPeriod = ({ from, to }) => {
    const f = (d) => `${Number(d.slice(8))}.${Number(d.slice(5, 7))}.`;
    return from === to ? f(from) : `${f(from)}–${f(to)}`;
  };

  /** Absences that end in the shown month or later. */
  function currentAbsences(empId) {
    return window.TA191_AUTO_PLAN.absences(state.schedules, empId).filter((v) => v.to >= autoDate(1));
  }

  const absenceLabel = (v) => `${t(v.type === 'sick' ? 'statusSick' : 'statusVacation')} ${formatPeriod(v)}`;

  function eachDate(from, to, fn) {
    const A = window.TA191_AUTO_PLAN;
    for (let n = A.toNum(from); n <= A.toNum(to); n++) fn(A.toDate(n));
  }

  /** Writes the absence straight into the schedule, across months. */
  function addAbsence(empId, type, from, to) {
    const A = window.TA191_AUTO_PLAN;
    if (!from || !to || to < from || A.toNum(to) - A.toNum(from) > 120) {
      showToast(t('absInvalid'), 5000);
      return;
    }
    pushHistory();
    let freed = 0;
    eachDate(from, to, (date) => {
      const old = entryAt(date, empId);
      if (type === 'vacation' && old && old.type === 'sick') return;
      if (old && old.type === 'shift') freed += 1;
      setEntryIn(date.slice(0, 7), Number(date.slice(8)), empId, window.TA191_makeStatus(type));
    });
    saveState();
    if (freed) {
      autoCfg.useOff = true; // colleagues' days off may be used to cover
      autoFreed = { from, to, count: freed };
    }
    renderTable();
    renderAutoPerson();
    showToast(t('absSaved'), 4000);
  }

  function removeAbsence(empId, type, from, to) {
    pushHistory();
    eachDate(from, to, (date) => {
      const old = entryAt(date, empId);
      if (old && old.type === type) setEntryIn(date.slice(0, 7), Number(date.slice(8)), empId, null);
    });
    saveState();
    renderTable();
    renderAutoPerson();
    showToast(t('absRemoved'), 4000);
  }

  function autoPersonNote(p, empId) {
    const wd = t('weekdaysShort');
    const shifts = state.presets.filter((x) => p.presetIds.includes(x.id));
    return [
      t('autoMaxShort', { n: p.maxDays }),
      currentAbsences(empId).map(absenceLabel).join(', '),
      p.offDays.length ? `${t('statusOff')}: ${WEEK.filter((d) => p.offDays.includes(d)).map((d) => wd[d]).join(', ')}` : '',
      shifts.length === state.presets.length ? t('autoAllShifts') : shifts.map((x) => x.label).join(', ') || t('autoNoShifts')
    ].filter(Boolean).join(' · ');
  }

  function renderAutoForm() {
    const wd = t('weekdaysShort');
    document.getElementById('autoWeekdays').innerHTML = WEEK
      .map((d) => autoChip(wd[d], autoCfg.weekdays.includes(d), `data-auto-day="${d}"`)).join('');

    document.getElementById('autoPeople').innerHTML = state.staff.map((emp) => {
      const p = autoCfg.people[emp.id];
      return `
        <div class="auto-person ${p.on ? '' : 'is-out'}">
          <input type="checkbox" data-auto-on="${escHtml(emp.id)}" ${p.on ? 'checked' : ''} aria-label="${escHtml(emp.name)}" />
          <button type="button" class="auto-person-btn" data-auto-open="${escHtml(emp.id)}">
            <span><strong>${escHtml(emp.name)}</strong><small>${escHtml(`${t('job_' + (jobOf(emp.role) || 'none'))} · ${autoPersonNote(p, emp.id)}`)}</small></span><i aria-hidden="true">›</i>
          </button>
        </div>`;
    }).join('');

    const need = (d, id) => (autoCfg.needs[d] && autoCfg.needs[d][id]) || 0;
    document.getElementById('autoNeeds').innerHTML = `
      <table class="auto-needs">
        <thead><tr><th></th>${WEEK.map((d) => `<th>${escHtml(wd[d])}</th>`).join('')}</tr></thead>
        <tbody>${state.presets.map((p) => {
          const label = p.label || formatBlocks(p.blocks);
          return `<tr><th>${escHtml(label)}</th>${WEEK.map((d) => `
            <td><button type="button" class="auto-need ${need(d, p.id) ? 'on' : ''}" data-need-day="${d}" data-need-preset="${escHtml(p.id)}"
              aria-label="${escHtml(`${label} ${wd[d]}: ${need(d, p.id)}`)}">${need(d, p.id)}</button></td>`).join('')}</tr>`;
        }).join('')}</tbody>
        <tfoot><tr><th>${escHtml(t('autoTotal'))}</th>${WEEK.map((d) => `<td>${state.presets.reduce((n, p) => n + need(d, p.id), 0)}</td>`).join('')}</tr></tfoot>
      </table>`;

    document.getElementById('autoRest').value = String(autoCfg.minRest);
    document.getElementById('autoKeep').checked = autoCfg.keep;
    document.getElementById('autoUseOff').checked = autoCfg.useOff;
    document.getElementById('autoUseOff').disabled = !autoCfg.keep;
    document.getElementById('autoMarkOff').checked = autoCfg.markOff;
    document.getElementById('autoTurns').checked = autoCfg.takeTurns;
  }

  function toggleIn(list, value) {
    const i = list.indexOf(value);
    if (i === -1) list.push(value); else list.splice(i, 1);
  }

  function jobGroups() {
    const groups = {};
    state.staff.forEach((e) => {
      const g = window.TA191_AUTO_PLAN.roleGroup(e.role);
      if (g) (groups[g] = groups[g] || []).push(e.id);
    });
    return groups;
  }

  function runAutoPlan(stayClose) {
    const previous = stayClose && autoPlan ? autoPlan.assigned : null;
    const last = getDaysInMonth(currentYear, currentMonth);
    const from = Math.max(1, parseInt(document.getElementById('autoFrom').value, 10) || 1);
    const to = Math.min(last, parseInt(document.getElementById('autoTo').value, 10) || last);
    const dates = [];
    for (let d = from; d <= to; d++) {
      if (autoCfg.weekdays.includes(new Date(currentYear, currentMonth, d).getDay())) dates.push(autoDate(d));
    }
    const people = state.staff
      .filter((e) => autoCfg.people[e.id] && autoCfg.people[e.id].on)
      .map((e) => Object.assign({ id: e.id, target: e.targetHours }, autoCfg.people[e.id]));
    const needed = dates.some((d) => {
      const n = autoCfg.needs[new Date(d + 'T12:00:00').getDay()] || {};
      return state.presets.some((p) => n[p.id] > 0);
    });
    if (!dates.length || !people.length || !needed) {
      showToast(t('autoNothing'), 5000);
      return;
    }
    try { localStorage.setItem(AUTO_KEY, JSON.stringify(autoCfg)); } catch (_) {}

    const res = window.TA191_AUTO_PLAN.generate({
      people,
      allStaffIds: state.staff.map((e) => e.id),
      presets: state.presets,
      dates,
      needs: autoCfg.needs,
      getEntry: entryAt,
      keepExisting: autoCfg.keep,
      useOff: autoCfg.useOff,
      prefer: previous,
      groups: autoCfg.takeTurns ? jobGroups() : {},
      minRest: autoCfg.minRest,
      seed: Math.floor(Math.random() * 1e9) + 1
    });

    const assigned = {};
    res.assignments.forEach((a) => { assigned[a.date + a.staffId] = a.presetId; });
    const changes = [];
    dates.forEach((date) => people.forEach((p) => {
      const before = entryAt(date, p.id);
      if (res.isLocked(before)) return;
      const presetId = assigned[date + p.id];
      const entry = presetId
        ? buildStampEntry({ kind: 'preset', presetId })
        : autoCfg.markOff ? window.TA191_makeStatus('off') : null;
      if (entry || before) changes.push({ date, staffId: p.id, entry, before: JSON.stringify(before) });
    }));
    autoPlan = { month: getMonthKey(currentYear, currentMonth), dates, people, res, changes, assigned };
    renderAutoResult();
    showAutoStep('result');
    document.getElementById('autoResult').scrollTop = 0;
  }

  function renderAutoResult() {
    const { dates, people, res, changes } = autoPlan;
    const wd = t('weekdaysShort');
    const nameOf = (id) => (state.presets.find((p) => p.id === id) || {}).label || '?';
    const dayLabel = (date) => `${wd[new Date(date + 'T12:00:00').getDay()]} ${Number(date.slice(8))}.`;
    const missing = res.gaps.reduce((n, g) => n + g.missing, 0);
    const gapDays = {};
    res.gaps.forEach((g) => {
      (gapDays[g.date] = gapDays[g.date] || []).push(`${g.missing > 1 ? g.missing + '× ' : ''}${nameOf(g.presetId)}`);
    });

    document.getElementById('autoSummary').innerHTML = `
      <p class="auto-status ${missing ? 'warn' : 'ok'}">${escHtml(missing ? t('autoGaps', { n: missing, total: res.slots }) : t('autoComplete', { total: res.slots }))}</p>
      ${missing ? `<p class="auto-hint">${escHtml(t('autoGapsHint'))}</p>` : ''}
      ${res.clashes.length ? `<p class="auto-status warn">${escHtml(t('autoClash', {
        list: res.clashes.slice(0, 6).map((c) => `${t('job_' + c.group)} ${dayLabel(c.date)}`).join(', ') + (res.clashes.length > 6 ? ' …' : '')
      }))}</p>` : ''}
      ${res.extras ? `<p class="auto-hint">${escHtml(t('autoExtras', { n: res.extras }))}</p>` : ''}
      <p class="auto-hint">${escHtml(t('autoTapPerson'))}</p>
      ${res.shortRests ? `<p class="auto-hint">${escHtml(t('autoShortRest', { n: res.shortRests }))}</p>` : ''}`;

    const cell = {};
    changes.forEach((c) => { cell[c.date + c.staffId] = c; });
    document.getElementById('autoTable').innerHTML = `
      <table class="auto-table">
        <thead><tr><th></th>${people.map((p) => {
          const st = res.stats[p.id];
          return `<th><button type="button" class="auto-th" data-auto-open="${escHtml(p.id)}"><b>${escHtml((state.staff.find((e) => e.id === p.id) || {}).name)} ›</b><span>${formatHoursNumber(st.hours)} h · ${st.days} ${escHtml(t('daysUnit'))}</span></button></th>`;
        }).join('')}<th>${escHtml(t('autoMissing'))}</th></tr></thead>
        <tbody>${dates.map((date) => `<tr><th>${escHtml(dayLabel(date))}</th>${people.map((p) => {
          const c = cell[date + p.id];
          return `<td class="${c ? '' : 'is-kept'}">${renderEntryHTML(c ? c.entry : entryAt(date, p.id))}</td>`;
        }).join('')}<td class="auto-gap">${escHtml((gapDays[date] || []).join(', '))}</td></tr>`).join('')}</tbody>
      </table>`;
  }

  function applyAutoPlan() {
    if (!autoPlan || !canEdit() || autoPlan.month !== getMonthKey(currentYear, currentMonth)) return;
    const staffIds = new Set(state.staff.map((e) => e.id));
    pushHistory();
    let skipped = 0;
    autoPlan.changes.forEach((c) => {
      // A colleague may have changed the cell while the preview was open
      if (!staffIds.has(c.staffId) || JSON.stringify(entryAt(c.date, c.staffId)) !== c.before) { skipped += 1; return; }
      setCellEntry(Number(c.date.slice(8)), c.staffId, c.entry);
    });
    autoPlan = null;
    saveState();
    closeModals();
    renderTable();
    showToast(t(skipped ? 'autoAppliedSkipped' : 'autoApplied', { n: skipped }), 6000);
  }

  function bindAutoEvents() {
    const $ = (id) => document.getElementById(id);
    $('btnAutoPlan').addEventListener('click', openAutoModal);
    $('btnAbsence').addEventListener('click', openAbsenceModal);
    $('autoReset').addEventListener('click', () => { loadAutoConfig(true); renderAutoForm(); });
    $('autoBack').addEventListener('click', () => showAutoStep('form'));
    $('autoAgain').addEventListener('click', () => runAutoPlan(false));
    $('autoApply').addEventListener('click', applyAutoPlan);
    $('autoForm').addEventListener('submit', (e) => { e.preventDefault(); runAutoPlan(false); });
    $('autoRest').addEventListener('change', (e) => { autoCfg.minRest = Number(e.target.value); });
    $('autoKeep').addEventListener('change', (e) => {
      autoCfg.keep = e.target.checked;
      $('autoUseOff').disabled = !autoCfg.keep;
    });
    $('autoUseOff').addEventListener('change', (e) => { autoCfg.useOff = e.target.checked; });
    $('autoTurns').addEventListener('change', (e) => { autoCfg.takeTurns = e.target.checked; });
    $('autoMarkOff').addEventListener('change', (e) => { autoCfg.markOff = e.target.checked; });
    $('autoPeople').addEventListener('change', (e) => {
      const id = e.target.dataset.autoOn;
      if (!id) return;
      autoCfg.people[id].on = e.target.checked;
      e.target.closest('.auto-person').classList.toggle('is-out', !e.target.checked);
    });
    $('autoForm').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const d = btn.dataset;
      let focus;
      if (d.autoOpen) { openAutoPerson(d.autoOpen, 'form'); return; }
      if (d.autoDay) { toggleIn(autoCfg.weekdays, Number(d.autoDay)); focus = `[data-auto-day="${d.autoDay}"]`; }
      else if (d.needDay) {
        const row = (autoCfg.needs[d.needDay] = autoCfg.needs[d.needDay] || {});
        row[d.needPreset] = ((row[d.needPreset] || 0) + 1) % 6; // tap to count up, back to 0 after 5
        focus = `[data-need-day="${d.needDay}"][data-need-preset="${d.needPreset}"]`;
      } else return;
      renderAutoForm();
      const el = $('autoForm').querySelector(focus);
      if (el) el.focus({ preventScroll: true });
    });
    $('autoResult').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-auto-open]');
      if (btn) openAutoPerson(btn.dataset.autoOpen, 'result');
    });

    // Person panel
    $('absPerson').addEventListener('change', (e) => openAutoPerson(e.target.value, autoBackTo));
    $('absFrom').addEventListener('change', () => {
      // The end follows the start, so a period needs fewer taps
      $('absTo').min = $('absFrom').value;
      if (!$('absTo').value || $('absTo').value < $('absFrom').value) $('absTo').value = $('absFrom').value;
    });
    $('absForm').addEventListener('submit', (e) => {
      e.preventDefault();
      addAbsence(autoPersonId, $('absType').value, $('absFrom').value, $('absTo').value);
    });
    $('absCover').addEventListener('click', coverAbsence);
    $('autoPersonDone').addEventListener('click', leaveAutoPerson);
    $('autoPerson').addEventListener('change', (e) => {
      if (e.target.id === 'autoPersonOn') autoCfg.people[autoPersonId].on = e.target.checked;
    });
    $('autoPerson').addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const d = btn.dataset;
      const p = autoCfg.people[autoPersonId];
      if (d.absDel) { removeAbsence(autoPersonId, ...d.absDel.split('|')); return; }
      let focus;
      if (d.autoJob) {
        pushHistory();
        state.staff.find((x) => x.id === autoPersonId).role = JOBS[d.autoJob];
        saveState();
        renderTable();
        focus = `[data-auto-job="${d.autoJob}"]`;
      } else if (d.autoMax) { p.maxDays = Number(d.autoMax); focus = `[data-auto-max="${d.autoMax}"]`; }
      else if (d.autoOff) { toggleIn(p.offDays, Number(d.autoOff)); focus = `[data-auto-off="${d.autoOff}"]`; }
      else if (d.autoPreset) { toggleIn(p.presetIds, d.autoPreset); focus = `[data-auto-preset="${d.autoPreset}"]`; }
      else return;
      renderAutoPerson();
      const el = $('autoPerson').querySelector(focus);
      if (el) el.focus({ preventScroll: true });
    });
  }

  // --- Presets Modal ---
  function renderPresetsModal() {
    const container = document.getElementById('presetsListContainer');
    container.innerHTML = state.presets
      .map((p, idx) => {
        const cat = p.category || inferCategory(p.blocks);
        return `
          <div class="preset-row" data-preset-id="${escHtml(p.id)}">
            <div class="preset-row-info">
              <span class="stamp-pill cat-${escHtml(cat)}">${escHtml(p.label || formatBlocks(p.blocks))}</span>
              <span class="preset-row-blocks">${escHtml(formatBlocks(p.blocks))}</span>
            </div>
            <div class="row-actions">
              <button type="button" class="icon-btn-xs" data-preset-move="-1" ${idx === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="icon-btn-xs" data-preset-move="1" ${idx === state.presets.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="icon-btn-xs" data-preset-del="${escHtml(p.id)}" style="color:var(--pomodoro)">✕</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // --- Settings Modal ---
  function openSettingsModal() {
    const s = state.settings;
    document.getElementById('setShopName').value = s.shopName || 'Take Away 191';
    document.getElementById('setShopSub').value = s.shopSubtitle || '';

    document.querySelectorAll('input[name="hoursMode"]').forEach((r) => {
      r.checked = r.value === (s.hoursMode || 'direct');
    });
    document.getElementById('breakSettingsWrap').classList.toggle('hidden', s.hoursMode !== 'deduct');
    document.getElementById('setBreakThreshold').value = s.breakThresholdHours || 6;
    document.getElementById('setBreakMinutes').value = s.breakDeductionMinutes || 30;

    document.getElementById('setShowCoverage').checked = !!s.showCoverage;
    document.getElementById('setShowSummaryRow').checked = !!s.showSummaryRow;
    document.getElementById('setShowPrintTotals').checked = !!s.showPrintTotals;

    openModal('settingsModal');
  }

  // --- Private Login Gate Control ---
  function showLoginGate(showChecking) {
    const gate = document.getElementById('loginGate');
    const shell = document.getElementById('appShell');
    const checking = document.getElementById('loginCheckingBox');
    const form = document.getElementById('gateLoginForm');
    if (shell) shell.classList.add('hidden');
    if (gate) gate.classList.remove('hidden');
    if (checking) checking.classList.toggle('hidden', !showChecking);
    if (form) form.classList.toggle('hidden', !!showChecking);
    const signOutBtn = document.getElementById('btnHeaderSignOut');
    if (signOutBtn) signOutBtn.classList.add('hidden');
  }

  function showAppShell(isAuthenticatedCloud) {
    const gate = document.getElementById('loginGate');
    const shell = document.getElementById('appShell');
    if (gate) gate.classList.add('hidden');
    if (shell) shell.classList.remove('hidden');
    scrollToToday();
    const signOutBtn = document.getElementById('btnHeaderSignOut');
    if (signOutBtn) signOutBtn.classList.toggle('hidden', !isAuthenticatedCloud);
  }

  function setGateError(msg) {
    const box = document.getElementById('gateErrorBox');
    if (!box) return;
    if (!msg) {
      box.textContent = '';
      box.classList.add('hidden');
    } else {
      box.textContent = msg;
      box.classList.remove('hidden');
    }
  }

  async function handleFullSignOut() {
    const cloud = window.TA191_CLOUD;
    if (cloudLoaded && canEdit() && cloud.hasPending(state)) {
      try { await cloud.sync(false); } catch (_) {}
      if (cloud.hasPending(state) && !confirm(t('confirmSignOutPending'))) return;
    }
    // Clear cached schedule data from this device for counter/shared-PC privacy
    cloud.resetSession();
    cloud.clearCache();
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
    leaveCloud();
    setGateError('');
    await cloud.signOut();
    showToast(t('toastSignedOut'));
  }

  /** Drop everything on screen and go back to the login. */
  function leaveCloud() {
    cloudLoaded = false;
    cloudRole = null;
    state = createInitialState();
    clearHistory();
    closePopover();
    closeModals();
    renderAll();
    showLoginGate(false);
  }

  function describeConflicts(conflicts) {
    const labels = conflicts.map((c) => {
      if (c.table !== 'entries') return c.row.name || c.row.label || t('settings');
      const emp = state.staff.find((e) => e.id === c.row.staff_id);
      return `${emp ? emp.name : '?'} ${c.row.day}.${Number(c.row.month_key.slice(5))}.`;
    });
    const list = [...new Set(labels)];
    return list.slice(0, 4).join(', ') + (list.length > 4 ? ' …' : '');
  }

  function applyCloudState(next, info) {
    cloudLoaded = true;
    state = next;
    if (info.changed) {
      // Undo steps hold full copies and would revert a colleague's edits
      clearHistory();
      renderAll();
    }
    if (info.conflicts.length) {
      showToast(t('toastConflict', { cells: describeConflicts(info.conflicts) }), 9000);
    }
  }

  /**
   * Load the real schedule. If that fails, show the last copy from this
   * device read-only. Returns false when there is nothing to show.
   */
  async function enterCloud(profile) {
    const cloud = window.TA191_CLOUD;
    const cached = cloud.readCache();
    cloudLoaded = false;
    cloudRole = profile ? profile.role : null;
    clearHistory();
    if (cached) state = cached.state;

    if (profile) {
      try {
        await cloud.start({
          getState: () => (cached || cloudLoaded ? state : null),
          apply: applyCloudState,
          canWrite: () => cloudRole === 'owner' || cloudRole === 'manager'
        });
      } catch (err) {
        console.warn('Could not load schedule:', err);
      }
      if (!cloud.getUser()) return false;
    }
    if (!cloudLoaded) {
      cloud.resetSession();
      if (!cached) {
        showLoginGate(false);
        setGateError(t('loginLoadFailed'));
        return false;
      }
    }
    renderAll();
    showAppShell(true);
    refreshCloudModalSections();
    return cloudLoaded;
  }

  /** Reconnect an existing session (page load, retry button, back online). */
  async function resumeSession() {
    const cloud = window.TA191_CLOUD;
    const check = await cloud.checkAuthorized();
    if (check.ok) return enterCloud(check.profile);
    if (check.reason === 'error') return enterCloud(null); // connection problem, keep the session
    if (check.reason === 'unauthorized') cloud.clearCache();
    leaveCloud();
    if (check.reason !== 'no_user') {
      await cloud.signOut();
      setGateError(t(check.reason === 'schema_not_exposed' ? 'loginSchemaNotExposed' : 'loginUnauthorized'));
    }
    return false;
  }

  let resuming = false;
  async function retryLoad() {
    if (resuming || !cloudMode || cloudLoaded) return;
    resuming = true;
    try { await resumeSession(); } finally { resuming = false; }
  }

  function gateErrorText(err) {
    if (err && err.code === 'schema_not_exposed') return t('loginSchemaNotExposed');
    if (err && err.code === 'unauthorized') return t('loginUnauthorized');
    if (err && err.code === 'error') return t('loginLoadFailed');
    return (err && err.message) || 'Login failed';
  }

  // --- Cloud / Supabase & Login Modal ---
  function updateCloudStatusUI(status, detail) {
    cloudStatusState = status || 'local';
    const dot = document.getElementById('cloudStatusDot');
    const lbl = document.getElementById('cloudBtnLabel');
    if (!dot || !lbl) return;

    dot.className = 'cloud-dot dot-' + cloudStatusState;
    if (cloudStatusState === 'synced' || cloudStatusState === 'connected') {
      lbl.textContent = t('cloudBtnSynced');
    } else if (cloudStatusState === 'syncing') {
      lbl.textContent = t('cloudBtnSyncing');
    } else if (cloudStatusState === 'configured') {
      lbl.textContent = t('cloudBtnSignIn');
    } else if (cloudStatusState === 'error' || cloudStatusState === 'offline') {
      lbl.textContent = t('cloudBtnError');
    } else {
      lbl.textContent = t('cloudBtnLocal');
    }

    const btn = document.getElementById('btnCloud');
    if (btn) btn.title = detail || lbl.textContent;
    refreshCloudModalSections();

    // Session expired or ended in another tab: lock the screen
    if (cloudLoaded && !window.TA191_CLOUD.getUser()) {
      window.TA191_CLOUD.resetSession();
      leaveCloud();
      setGateError(t('loginSessionExpired'));
    }
  }

  function refreshCloudModalSections() {
    if (!window.TA191_CLOUD) return;
    const cfg = window.TA191_CLOUD.getConfig();
    const user = window.TA191_CLOUD.getUser();
    const isConfigured = window.TA191_CLOUD.isConfigured();

    const authWrap = document.getElementById('cloudAuthWrap');
    const syncWrap = document.getElementById('cloudSyncWrap');
    const loginForm = document.getElementById('cloudLoginForm');
    const userBox = document.getElementById('cloudUserBox');
    const disconnectBtn = document.getElementById('btnCloudDisconnect');

    if (disconnectBtn) disconnectBtn.classList.toggle('hidden', !cfg || cfg.source === 'file');
    if (authWrap) authWrap.classList.toggle('hidden', !isConfigured);
    if (syncWrap) syncWrap.classList.toggle('hidden', !isConfigured || !user);

    if (loginForm && userBox) {
      loginForm.classList.toggle('hidden', !!user);
      userBox.classList.toggle('hidden', !user);
      if (user) {
        document.getElementById('cloudUserEmail').textContent = user.email || '';
      }
    }
  }

  function openCloudModal() {
    if (window.TA191_CLOUD) {
      const cfg = window.TA191_CLOUD.getConfig();
      const fileCfg = window.TA191_SUPABASE_CONFIG || {};
      document.getElementById('cloudUrlInput').value = (cfg && cfg.url) || fileCfg.url || '';
      document.getElementById('cloudKeyInput').value = (cfg && cfg.publishableKey) || fileCfg.publishableKey || '';
      document.getElementById('cloudSchemaInput').value = (cfg && cfg.schema) || fileCfg.schema || 'public';
    }
    refreshCloudModalSections();
    openModal('cloudModal');
  }

  async function syncNow(doneKey) {
    if (!cloudLoaded) return retryLoad();
    try {
      await window.TA191_CLOUD.sync(true);
      showToast(t(doneKey));
    } catch (err) {
      showToast(t('toastCloudError', { msg: err.message || 'Sync failed' }));
    }
  }

  // ========================================================================
  // TOOLS: COPY MONTH, EXPORT JSON/CSV, IMPORT JSON, CLEAR, LOAD DEMO
  // ========================================================================
  function copyFromPreviousMonth() {
    let prevY = currentYear;
    let prevM = currentMonth - 1;
    if (prevM < 0) {
      prevM = 11;
      prevY -= 1;
    }
    const prevKey = getMonthKey(prevY, prevM);
    const prevData = state.schedules[prevKey];
    const months = t('months');

    if (!prevData || Object.keys(prevData).length === 0) {
      showToast(t('noPrevMonthData', { prevMonth: months[prevM], prevYear: prevY }));
      return;
    }

    const ok = confirm(
      t('confirmCopyPrevMonth', {
        prevMonth: months[prevM],
        prevYear: prevY,
        month: months[currentMonth],
        year: currentYear
      })
    );
    if (!ok) return;

    pushHistory();
    const targetKey = getMonthKey(currentYear, currentMonth);
    const copied = window.TA191_SYNC_CORE.copyMonthByWeekday(
      prevData,
      getDaysInMonth(prevY, prevM),
      getDaysInMonth(currentYear, currentMonth)
    );
    state.schedules[targetKey] = copied;
    saveState();
    renderTable();
    showToast(t('toastCopied'));
  }

  function exportJsonBackup() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `takeaway191-schedule-backup-${getMonthKey(currentYear, currentMonth)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(t('toastExported'));
  }

  function exportCsvMonth() {
    const daysCount = getDaysInMonth(currentYear, currentMonth);
    const monthData = getMonthData(currentYear, currentMonth);
    const weekdays = t('weekdaysShort');
    const sep = ';'; // semicolon opens cleanly in Swiss/European Excel

    const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

    const header = [
      t('dateCol'),
      'Day',
      ...state.staff.map((e) => e.name)
    ].map(csvEscape).join(sep);

    const rows = [header];
    const totals = {};
    state.staff.forEach((e) => { totals[e.id] = 0; });

    for (let d = 1; d <= daysCount; d++) {
      const dow = new Date(currentYear, currentMonth, d).getDay();
      const dayMap = monthData[String(d)] || {};
      const row = [
        `${String(d).padStart(2, '0')}.${String(currentMonth + 1).padStart(2, '0')}.${currentYear}`,
        weekdays[dow]
      ];
      state.staff.forEach((emp) => {
        const entry = dayMap[emp.id];
        if (!entry) {
          row.push('');
        } else if (entry.type === 'off') {
          row.push(t('statusOffShort'));
        } else if (entry.type === 'vacation') {
          row.push(t('statusVacationShort'));
        } else if (entry.type === 'sick') {
          row.push(t('statusSickShort'));
        } else {
          totals[emp.id] += calcEntryHours(entry);
          const lbl = formatBlocks(entry.blocks);
          row.push(entry.note ? `${lbl} (${entry.note})` : lbl);
        }
      });
      rows.push(row.map(csvEscape).join(sep));
    }

    const totalRow = [
      t('summaryHours'),
      '',
      ...state.staff.map((e) => `${formatHoursNumber(Math.round(totals[e.id] * 100) / 100)}h`)
    ].map(csvEscape).join(sep);
    rows.push(totalRow);

    const bom = '\uFEFF';
    const blob = new Blob([bom + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `takeaway191-${getMonthKey(currentYear, currentMonth)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(t('toastCsvExported'));
  }

  function importJsonBackup(file) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(ev.target.result);
        if (!parsed || !Array.isArray(parsed.staff) || !parsed.schedules) {
          throw new Error('Missing fields');
        }
        pushHistory();
        state = {
          settings: Object.assign({}, window.TA191_DEFAULTS.settings, parsed.settings || {}),
          staff: parsed.staff,
          presets: Array.isArray(parsed.presets) ? parsed.presets : clone(window.TA191_DEFAULTS.presets),
          schedules: parsed.schedules
        };
        saveState();
        renderAll();
        showToast(t('toastImported'));
      } catch (err) {
        showToast(t('toastImportError'));
      }
    };
    reader.readAsText(file);
  }

  function clearCurrentMonth() {
    const monthName = t('months')[currentMonth];
    if (!confirm(t('confirmClearMonth', { month: monthName, year: currentYear }))) return;
    pushHistory();
    delete state.schedules[getMonthKey(currentYear, currentMonth)];
    saveState();
    renderTable();
    showToast(t('toastCleared'));
  }

  // ========================================================================
  // EVENT WIRING
  // ========================================================================
  function bindEvents() {
    // Month navigation
    document.getElementById('btnPrevMonth').addEventListener('click', () => {
      currentMonth -= 1;
      if (currentMonth < 0) { currentMonth = 11; currentYear -= 1; }
      closePopover();
      renderMonthSelectors();
      renderTable();
    });

    document.getElementById('btnNextMonth').addEventListener('click', () => {
      currentMonth += 1;
      if (currentMonth > 11) { currentMonth = 0; currentYear += 1; }
      closePopover();
      renderMonthSelectors();
      renderTable();
    });

    document.getElementById('selectMonth').addEventListener('change', (e) => {
      currentMonth = parseInt(e.target.value, 10);
      closePopover();
      renderTable();
    });

    document.getElementById('selectYear').addEventListener('change', (e) => {
      currentYear = parseInt(e.target.value, 10);
      closePopover();
      renderTable();
    });

    document.getElementById('btnToday').addEventListener('click', () => {
      const now = new Date();
      currentYear = now.getFullYear();
      currentMonth = now.getMonth();
      closePopover();
      renderMonthSelectors();
      renderTable();
      scrollToToday();
    });

    // Language switch
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        try { localStorage.setItem(LANG_KEY, btn.dataset.lang); } catch (_) {}
        state.settings.lang = btn.dataset.lang;
        closePopover();
        renderAll();
      });
    });

    // Undo / Redo / Print
    document.getElementById('btnUndo').addEventListener('click', undo);
    document.getElementById('btnRedo').addEventListener('click', redo);
    document.getElementById('btnPrint').addEventListener('click', () => {
      closePopover();
      window.print();
    });

    // Edit Mode / Paint Mode
    document.getElementById('btnModeEdit').addEventListener('click', () => {
      editMode = 'edit';
      updateModeUI();
    });

    document.getElementById('btnModePaint').addEventListener('click', () => {
      editMode = 'paint';
      if (!activeStamp && state.presets.length) {
        activeStamp = { kind: 'preset', presetId: state.presets[0].id };
      }
      closePopover();
      updateModeUI();
    });

    // Paint palette clicks (clicking any chip selects it & enters paint mode)
    document.getElementById('paintPalette').addEventListener('click', (e) => {
      const btn = e.target.closest('.stamp-pill');
      if (!btn) return;
      if (btn.dataset.stampPreset) {
        activeStamp = { kind: 'preset', presetId: btn.dataset.stampPreset };
      } else if (btn.dataset.stampStatus) {
        activeStamp = { kind: 'status', status: btn.dataset.stampStatus };
      }
      editMode = 'paint';
      closePopover();
      updateModeUI();
    });

    // Roster table interactions (Header clicks + Cell clicks + Drag Paint)
    const table = document.getElementById('rosterTable');

    table.addEventListener('click', (e) => {
      // Quick add staff "+" column button
      if (e.target.closest('#btnQuickAddStaff')) {
        renderStaffModal();
        openModal('staffModal');
        document.getElementById('newStaffName').focus();
        return;
      }

      // Employee header -> Weekly Pattern modal
      const empBtn = e.target.closest('[data-emp-pattern]');
      if (empBtn) {
        openPatternModal(empBtn.dataset.empPattern);
        return;
      }

      // Shift cell click (in edit mode)
      const cell = e.target.closest('.shift-cell');
      if (cell && editMode === 'edit') {
        const day = parseInt(cell.dataset.day, 10);
        const empId = cell.dataset.emp;
        openPopover(day, empId, cell);
      }
    });

    // Drag-to-paint in Quick Stamp mode
    table.addEventListener('mousedown', (e) => {
      if (editMode !== 'paint' || e.button !== 0 || !canEdit()) return;
      const cell = e.target.closest('.shift-cell');
      if (!cell || !activeStamp) return;
      e.preventDefault();
      isPointerPainting = true;
      paintSnapshotTaken = false;
      stampCellFromPointer(cell);
    });

    table.addEventListener('mouseover', (e) => {
      if (!isPointerPainting || editMode !== 'paint') return;
      const cell = e.target.closest('.shift-cell');
      if (!cell) return;
      stampCellFromPointer(cell);
    });

    window.addEventListener('mouseup', () => {
      if (isPointerPainting) {
        isPointerPainting = false;
        if (paintSnapshotTaken) {
          saveState();
          renderTable();
        }
        paintSnapshotTaken = false;
      }
    });

    function stampCellFromPointer(cell) {
      if (!paintSnapshotTaken) {
        pushHistory();
        paintSnapshotTaken = true;
      }
      const day = parseInt(cell.dataset.day, 10);
      const empId = cell.dataset.emp;
      const entry = buildStampEntry(activeStamp);
      setCellEntry(day, empId, entry);
      cell.innerHTML = renderEntryHTML(entry);
    }

    // Popover controls
    document.getElementById('popCloseBtn').addEventListener('click', closePopover);
    document.getElementById('popCancelBtn').addEventListener('click', closePopover);
    document.getElementById('popClearBtn').addEventListener('click', () => applyEntryToPopoverTarget(null));

    document.getElementById('popPresetGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pop-preset]');
      if (!btn) return;
      const preset = state.presets.find((p) => p.id === btn.dataset.popPreset);
      if (!preset) return;
      const note = document.getElementById('popNote').value.trim();
      const entry = window.TA191_makeShift(clone(preset.blocks), preset.category || inferCategory(preset.blocks), note);
      applyEntryToPopoverTarget(entry);
    });

    document.querySelectorAll('[data-pop-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const st = btn.dataset.popStatus;
        if (st === 'clear') {
          applyEntryToPopoverTarget(null);
        } else {
          const note = document.getElementById('popNote').value.trim();
          applyEntryToPopoverTarget(window.TA191_makeStatus(st, note));
        }
      });
    });

    document.getElementById('popSplitToggle').addEventListener('change', (e) => {
      document.getElementById('popBlock2Row').classList.toggle('hidden', !e.target.checked);
    });

    document.getElementById('popRangeToggle').addEventListener('change', (e) => {
      document.getElementById('popRangeInputs').classList.toggle('hidden', !e.target.checked);
    });

    document.getElementById('popCustomForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const s1 = document.getElementById('popStart1').value;
      const e1 = document.getElementById('popEnd1').value;
      if (!s1 || !e1) return;

      const blocks = [[s1, e1]];
      if (document.getElementById('popSplitToggle').checked) {
        const s2 = document.getElementById('popStart2').value;
        const e2 = document.getElementById('popEnd2').value;
        if (s2 && e2) blocks.push([s2, e2]);
      }

      const note = document.getElementById('popNote').value.trim();
      const manualRaw = document.getElementById('popManualHours').value.trim();
      const entry = window.TA191_makeShift(blocks, inferCategory(blocks), note);
      if (manualRaw !== '' && !isNaN(parseFloat(manualRaw))) {
        entry.manualHours = parseFloat(manualRaw);
      }

      applyEntryToPopoverTarget(entry);
    });

    // Close popover when clicking outside
    document.addEventListener('mousedown', (e) => {
      const pop = document.getElementById('cellPopover');
      if (pop.classList.contains('hidden')) return;
      if (pop.contains(e.target) || e.target.closest('.shift-cell')) return;
      closePopover();
    });

    bindAutoEvents();

    // Management modal buttons
    document.getElementById('btnManageStaff').addEventListener('click', () => {
      renderStaffModal();
      openModal('staffModal');
    });

    document.getElementById('btnManagePresets').addEventListener('click', () => {
      renderPresetsModal();
      openModal('presetsModal');
    });

    document.getElementById('btnSettings').addEventListener('click', openSettingsModal);
    document.getElementById('btnCloud').addEventListener('click', openCloudModal);

    // --- Cloud / Supabase & Login Events ---
    document.getElementById('cloudConfigForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!window.TA191_CLOUD) return;
      const url = document.getElementById('cloudUrlInput').value.trim();
      const key = document.getElementById('cloudKeyInput').value.trim();
      const schema = document.getElementById('cloudSchemaInput').value.trim() || 'public';
      if (!url || !key) return;
      // Reload so data from the previous database can never mix with the new one
      window.TA191_CLOUD.saveStoredConfig(url, key, schema);
      window.location.reload();
    });

    document.getElementById('btnCloudDisconnect').addEventListener('click', () => {
      if (!window.TA191_CLOUD) return;
      window.TA191_CLOUD.saveStoredConfig('', '');
      window.location.reload();
    });

    document.getElementById('cloudLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!window.TA191_CLOUD) return;
      const email = document.getElementById('cloudEmailInput').value.trim();
      const password = document.getElementById('cloudPasswordInput').value;
      try {
        const profile = await window.TA191_CLOUD.signIn(email, password);
        document.getElementById('cloudPasswordInput').value = '';
        closeModals();
        if (await enterCloud(profile)) showToast(t('toastSignedIn'));
      } catch (err) {
        showToast(t('toastCloudError', { msg: gateErrorText(err) }));
      }
    });

    document.getElementById('btnCloudSignOut').addEventListener('click', handleFullSignOut);
    document.getElementById('btnHeaderSignOut').addEventListener('click', handleFullSignOut);

    // Private Login Gate submit
    document.getElementById('gateLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!window.TA191_CLOUD) return;
      const email = document.getElementById('gateEmailInput').value.trim();
      const password = document.getElementById('gatePasswordInput').value;
      const submitBtn = document.getElementById('gateSubmitBtn');
      const submitLbl = document.getElementById('gateSubmitLabel');

      setGateError('');
      submitBtn.disabled = true;
      submitLbl.textContent = t('loginSigningIn');

      try {
        const profile = await window.TA191_CLOUD.signIn(email, password);
        document.getElementById('gatePasswordInput').value = '';
        if (await enterCloud(profile)) showToast(t('toastSignedIn'));
      } catch (err) {
        setGateError(gateErrorText(err));
      } finally {
        submitBtn.disabled = false;
        submitLbl.textContent = t('loginBtn');
      }
    });

    document.getElementById('btnCloudPull').addEventListener('click', () => syncNow('toastCloudPulled'));
    document.getElementById('btnCloudPush').addEventListener('click', () => syncNow('toastCloudPushed'));
    document.getElementById('btnRetryLoad').addEventListener('click', retryLoad);

    // Pick up colleagues' edits when coming back to the tab, and recover after going offline
    const refresh = () => {
      if (!cloudMode || document.hidden || !window.TA191_CLOUD.getUser()) return;
      if (cloudLoaded) window.TA191_CLOUD.refreshIfStale(30000);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', () => {
      if (!cloudMode || !window.TA191_CLOUD.getUser()) return;
      if (cloudLoaded) window.TA191_CLOUD.scheduleSync();
      else retryLoad();
    });
    window.addEventListener('beforeunload', (e) => {
      if (cloudMode && cloudLoaded && canEdit() && window.TA191_CLOUD.hasPending(state)) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    // Close modals
    document.getElementById('modalBackdrop').addEventListener('click', closeModals);
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', closeModals);
    });

    // Tools dropdown
    const toolsBtn = document.getElementById('btnToolsMenu');
    const toolsMenu = document.getElementById('toolsDropdown');

    toolsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isHidden = toolsMenu.classList.toggle('hidden');
      toolsBtn.setAttribute('aria-expanded', String(!isHidden));
    });

    document.addEventListener('click', () => {
      toolsMenu.classList.add('hidden');
      toolsBtn.setAttribute('aria-expanded', 'false');
    });

    document.getElementById('toolCopyPrevMonth').addEventListener('click', copyFromPreviousMonth);
    document.getElementById('toolExportCsv').addEventListener('click', exportCsvMonth);
    document.getElementById('toolExportJson').addEventListener('click', exportJsonBackup);
    document.getElementById('toolImportJson').addEventListener('click', () => {
      document.getElementById('importFileInput').click();
    });
    document.getElementById('importFileInput').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) importJsonBackup(file);
      e.target.value = '';
    });
    document.getElementById('toolClearMonth').addEventListener('click', clearCurrentMonth);

    // --- Staff Modal Events ---
    document.getElementById('addStaffForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('newStaffName');
      const roleInput = document.getElementById('newStaffRole');
      const jobInput = document.getElementById('newStaffJob');
      const targetInput = document.getElementById('newStaffTarget');

      const name = nameInput.value.trim();
      if (!name) return;

      const palette = ['#1F4E3D', '#B8332A', '#2D4073', '#9A5B13', '#1E5B6B', '#6E3B6E', '#3E6B48'];
      pushHistory();
      state.staff.push({
        id: 'emp_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        name,
        role: jobInput.value === 'other' ? roleInput.value.trim() : JOBS[jobInput.value] || '',
        targetHours: parseFloat(targetInput.value) || 0,
        color: palette[state.staff.length % palette.length]
      });
      nameInput.value = '';
      roleInput.value = '';
      roleInput.classList.add('hidden');
      jobInput.value = '';
      targetInput.value = '';
      saveState();
      renderStaffModal();
      renderTable();
      showToast(t('toastSaved'));
    });

    document.getElementById('newStaffJob').addEventListener('change', (e) => {
      const text = document.getElementById('newStaffRole');
      text.classList.toggle('hidden', e.target.value !== 'other');
      if (e.target.value === 'other') text.focus();
    });

    const staffListEl = document.getElementById('staffListContainer');
    staffListEl.addEventListener('change', (e) => {
      const row = e.target.closest('.list-row');
      if (!row) return;
      const emp = state.staff.find((s) => s.id === row.dataset.staffId);
      if (!emp) return;
      const job = row.querySelector('.st-job').value;
      const roleText = row.querySelector('.st-role');
      if (e.target.classList.contains('st-job')) {
        roleText.classList.toggle('hidden', job !== 'other');
        if (job === 'other') { roleText.focus(); return; } // saved once the text is typed
      }
      pushHistory();
      emp.color = row.querySelector('.st-color').value;
      const newName = row.querySelector('.st-name').value.trim();
      if (newName) emp.name = newName;
      if (e.target === roleText) emp.role = roleText.value.trim();
      else if (e.target.classList.contains('st-job')) emp.role = JOBS[job] || '';
      emp.targetHours = parseFloat(row.querySelector('.st-target').value) || 0;
      saveState();
      renderTable();
    });

    staffListEl.addEventListener('click', (e) => {
      const row = e.target.closest('.list-row');
      if (!row) return;
      const id = row.dataset.staffId;
      const idx = state.staff.findIndex((s) => s.id === id);
      if (idx === -1) return;

      const moveBtn = e.target.closest('[data-staff-move]');
      if (moveBtn) {
        const dir = parseInt(moveBtn.dataset.staffMove, 10);
        const nextIdx = idx + dir;
        if (nextIdx >= 0 && nextIdx < state.staff.length) {
          pushHistory();
          const [moved] = state.staff.splice(idx, 1);
          state.staff.splice(nextIdx, 0, moved);
          saveState();
          renderStaffModal();
          renderTable();
        }
        return;
      }

      const patBtn = e.target.closest('[data-staff-pattern]');
      if (patBtn) {
        openPatternModal(id);
        return;
      }

      const delBtn = e.target.closest('[data-staff-del]');
      if (delBtn) {
        const emp = state.staff[idx];
        if (!confirm(t('confirmRemoveStaff', { name: emp.name }))) return;
        pushHistory();
        state.staff.splice(idx, 1);
        saveState();
        renderStaffModal();
        renderTable();
        showToast(t('toastSaved'));
      }
    });

    // --- Weekly Pattern Form ---
    document.getElementById('patternForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!activePatternEmpId) return;
      const overwrite = document.getElementById('patternOverwrite').checked;
      const selects = document.querySelectorAll('#patternDaysContainer select');
      const dowMap = {};
      selects.forEach((sel) => {
        if (sel.value) dowMap[sel.dataset.patDow] = sel.value;
      });

      const daysCount = getDaysInMonth(currentYear, currentMonth);
      pushHistory();
      for (let d = 1; d <= daysCount; d++) {
        const dow = String(new Date(currentYear, currentMonth, d).getDay());
        const rule = dowMap[dow];
        if (!rule) continue;
        if (!overwrite && getCellEntry(d, activePatternEmpId)) continue;

        const [kind, val] = rule.split(':');
        const entry = buildStampEntry(kind === 'preset' ? { kind: 'preset', presetId: val } : { kind: 'status', status: val });
        setCellEntry(d, activePatternEmpId, entry);
      }
      saveState();
      closeModals();
      renderTable();
      showToast(t('toastPatternApplied'));
    });

    // --- Presets Modal Events ---
    document.getElementById('newPresetSplit').addEventListener('change', (e) => {
      document.getElementById('newPresetBlock2Wrap').classList.toggle('hidden', !e.target.checked);
      if (e.target.checked) {
        document.getElementById('newPresetCategory').value = 'split';
      }
    });

    document.getElementById('addPresetForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const s1 = document.getElementById('newPresetStart1').value;
      const e1 = document.getElementById('newPresetEnd1').value;
      if (!s1 || !e1) return;

      const blocks = [[s1, e1]];
      if (document.getElementById('newPresetSplit').checked) {
        const s2 = document.getElementById('newPresetStart2').value;
        const e2 = document.getElementById('newPresetEnd2').value;
        if (s2 && e2) blocks.push([s2, e2]);
      }

      const customLabel = document.getElementById('newPresetLabel').value.trim();
      const category = document.getElementById('newPresetCategory').value;

      pushHistory();
      state.presets.push({
        id: 'p_' + Date.now(),
        label: customLabel || formatBlocks(blocks),
        blocks,
        category
      });
      document.getElementById('newPresetLabel').value = '';
      saveState();
      renderPresetsModal();
      renderPaintPalette();
      showToast(t('toastSaved'));
    });

    document.getElementById('presetsListContainer').addEventListener('click', (e) => {
      const row = e.target.closest('.preset-row');
      if (!row) return;
      const id = row.dataset.presetId;
      const idx = state.presets.findIndex((p) => p.id === id);
      if (idx === -1) return;

      const moveBtn = e.target.closest('[data-preset-move]');
      if (moveBtn) {
        const nextIdx = idx + parseInt(moveBtn.dataset.presetMove, 10);
        if (nextIdx >= 0 && nextIdx < state.presets.length) {
          pushHistory();
          const [m] = state.presets.splice(idx, 1);
          state.presets.splice(nextIdx, 0, m);
          saveState();
          renderPresetsModal();
          renderPaintPalette();
        }
        return;
      }

      if (e.target.closest('[data-preset-del]')) {
        pushHistory();
        state.presets.splice(idx, 1);
        saveState();
        renderPresetsModal();
        renderPaintPalette();
      }
    });

    document.getElementById('btnResetPresets').addEventListener('click', () => {
      pushHistory();
      state.presets = clone(window.TA191_DEFAULTS.presets);
      saveState();
      renderPresetsModal();
      renderPaintPalette();
      showToast(t('toastSaved'));
    });

    // --- Settings Modal Events ---
    document.querySelectorAll('input[name="hoursMode"]').forEach((r) => {
      r.addEventListener('change', (e) => {
        document.getElementById('breakSettingsWrap').classList.toggle('hidden', e.target.value !== 'deduct');
      });
    });

    document.getElementById('settingsForm').addEventListener('submit', (e) => {
      e.preventDefault();
      pushHistory();
      state.settings.shopName = document.getElementById('setShopName').value.trim() || 'Take Away 191';
      state.settings.shopSubtitle = document.getElementById('setShopSub').value.trim();
      const modeRadio = document.querySelector('input[name="hoursMode"]:checked');
      state.settings.hoursMode = modeRadio ? modeRadio.value : 'direct';
      state.settings.breakThresholdHours = parseFloat(document.getElementById('setBreakThreshold').value) || 6;
      state.settings.breakDeductionMinutes = parseInt(document.getElementById('setBreakMinutes').value, 10) || 30;
      state.settings.showCoverage = document.getElementById('setShowCoverage').checked;
      state.settings.showSummaryRow = document.getElementById('setShowSummaryRow').checked;
      state.settings.showPrintTotals = document.getElementById('setShowPrintTotals').checked;

      saveState();
      closeModals();
      renderAll();
      showToast(t('toastSaved'));
    });

    // Global keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement && document.activeElement.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        closePopover();
        closeModals();
        if (editMode === 'paint') {
          editMode = 'edit';
          updateModeUI();
        }
        return;
      }

      if (!inInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (!inInput && (e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        redo();
      }
    });
  }

  // ========================================================================
  // BOOTSTRAP
  // ========================================================================
  async function init() {
    const cloud = window.TA191_CLOUD;
    cloudMode = !!(cloud && cloud.hasConfig());
    // Cloud mode starts empty: the schedule only ever comes from the server or
    // from the copy this same user already loaded on this device.
    state = cloudMode ? createInitialState() : loadState();

    bindEvents();
    updateHistoryButtons();
    renderAll();

    if (!cloudMode) {
      showAppShell(false);
      return;
    }

    showLoginGate(true);
    const ready = await cloud.initClient(updateCloudStatusUI);
    if (!ready) {
      showLoginGate(false);
      setGateError(t('loginLoadFailed'));
    } else if (cloud.getUser()) {
      await resumeSession();
    } else {
      showLoginGate(false);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
