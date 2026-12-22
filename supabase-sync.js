/* ==========================================================================
   Take Away 191 — Supabase Cloud Sync Module (Offline-First)
   ========================================================================== */

(function () {
  'use strict';

  const CONFIG_STORAGE_KEY = 'ta191_supabase_cfg_v1';

  let client = null;
  let currentConfig = null;
  let currentUser = null;
  let syncTimer = null;
  let statusCallback = null;

  function loadStoredConfig() {
    // 1. Check browser-saved config first (allows overriding in UI)
    try {
      const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.url && parsed.publishableKey) {
          return {
            url: parsed.url.trim(),
            publishableKey: parsed.publishableKey.trim(),
            schema: (parsed.schema || 'public').trim() || 'public',
            source: 'local'
          };
        }
      }
    } catch (err) {
      console.warn('Could not read Supabase config:', err);
    }
    // 2. Fallback to supabase-config.js file
    if (
      window.TA191_SUPABASE_CONFIG &&
      window.TA191_SUPABASE_CONFIG.url &&
      window.TA191_SUPABASE_CONFIG.publishableKey
    ) {
      return {
        url: window.TA191_SUPABASE_CONFIG.url.trim(),
        publishableKey: window.TA191_SUPABASE_CONFIG.publishableKey.trim(),
        schema: (window.TA191_SUPABASE_CONFIG.schema || 'public').trim() || 'public',
        source: 'file'
      };
    }
    return null;
  }

  function saveStoredConfig(url, publishableKey, schema) {
    if (!url || !publishableKey) {
      localStorage.removeItem(CONFIG_STORAGE_KEY);
      currentConfig = null;
      client = null;
      currentUser = null;
      emitStatus('local');
      return;
    }
    const cfg = {
      url: url.trim(),
      publishableKey: publishableKey.trim(),
      schema: (schema || 'public').trim() || 'public'
    };
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
    currentConfig = Object.assign({}, cfg, { source: 'local' });
  }

  function emitStatus(status, detail) {
    if (typeof statusCallback === 'function') {
      statusCallback(status, detail || '', currentUser);
    }
  }

  async function initClient(onStatusChange) {
    if (onStatusChange) statusCallback = onStatusChange;
    currentConfig = loadStoredConfig();

    if (!currentConfig) {
      client = null;
      currentUser = null;
      emitStatus('local');
      return false;
    }

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      emitStatus('offline', 'Supabase SDK offline');
      return false;
    }

    try {
      client = window.supabase.createClient(currentConfig.url, currentConfig.publishableKey, {
        db: { schema: currentConfig.schema || 'public' }
      });
      const { data } = await client.auth.getSession();
      currentUser = (data && data.session && data.session.user) || null;

      client.auth.onAuthStateChange((_event, session) => {
        currentUser = (session && session.user) || null;
        emitStatus(currentUser ? 'connected' : 'configured', currentUser ? currentUser.email : '');
      });

      emitStatus(currentUser ? 'connected' : 'configured', currentUser ? currentUser.email : '');
      return true;
    } catch (err) {
      console.warn('Supabase init failed:', err);
      client = null;
      emitStatus('error', err.message || 'Init error');
      return false;
    }
  }

  async function checkAuthorized() {
    if (!client || !currentUser) return { ok: false, reason: 'no_user' };
    const { data, error } = await client
      .from('authorized_users')
      .select('user_id, email, role')
      .eq('user_id', currentUser.id)
      .maybeSingle();

    if (error) {
      if (error.code === 'PGRST106' || (error.message && error.message.includes('schema'))) {
        return { ok: false, reason: 'schema_not_exposed', error };
      }
      return { ok: false, reason: 'error', error };
    }
    if (!data) {
      return { ok: false, reason: 'unauthorized' };
    }
    return { ok: true, profile: data };
  }

  async function signIn(email, password) {
    if (!client) throw new Error('Supabase not configured');
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    currentUser = data.user || null;

    // Verify user is authorized for Take Away 191 (protects shared Supabase project)
    const authCheck = await checkAuthorized();
    if (!authCheck.ok) {
      await client.auth.signOut();
      currentUser = null;
      emitStatus('configured');
      const err = new Error(authCheck.reason === 'schema_not_exposed' ? 'SCHEMA_NOT_EXPOSED' : 'UNAUTHORIZED');
      err.code = authCheck.reason;
      err.details = authCheck.error;
      throw err;
    }

    emitStatus('connected', currentUser ? currentUser.email : '');
    return currentUser;
  }

  async function signOut() {
    if (!client) return;
    await client.auth.signOut();
    currentUser = null;
    emitStatus('configured');
  }

  /**
   * Pull full state from Supabase tables
   */
  async function pullState() {
    if (!client) throw new Error('Supabase not configured');
    emitStatus('syncing');

    const [settingsRes, staffRes, presetsRes, entriesRes] = await Promise.all([
      client.from('roster_settings').select('*').eq('id', 'default').maybeSingle(),
      client.from('staff_members').select('*').order('sort_order', { ascending: true }),
      client.from('shift_presets').select('*').order('sort_order', { ascending: true }),
      client.from('schedule_entries').select('*')
    ]);

    const firstErr = settingsRes.error || staffRes.error || presetsRes.error || entriesRes.error;
    if (firstErr) {
      emitStatus('error', firstErr.message);
      throw firstErr;
    }

    // If database is completely empty, return null so caller can push initial data
    if (!settingsRes.data && (!staffRes.data || staffRes.data.length === 0)) {
      emitStatus('synced');
      return null;
    }

    const sRow = settingsRes.data;
    const settings = Object.assign({}, window.TA191_DEFAULTS.settings, sRow ? {
      shopName: sRow.shop_name,
      shopSubtitle: sRow.shop_subtitle,
      lang: sRow.lang,
      hoursMode: sRow.hours_mode,
      breakThresholdHours: Number(sRow.break_threshold_hours),
      breakDeductionMinutes: Number(sRow.break_deduction_minutes),
      showCoverage: !!sRow.show_coverage,
      showSummaryRow: !!sRow.show_summary_row,
      showPrintTotals: !!sRow.show_print_totals
    } : {});

    const staff = (staffRes.data || []).map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role || '',
      targetHours: Number(r.target_hours) || 0,
      color: r.color || '#1F4E3D'
    }));

    const presets = (presetsRes.data && presetsRes.data.length)
      ? presetsRes.data.map((r) => ({
          id: r.id,
          label: r.label,
          blocks: Array.isArray(r.blocks) ? r.blocks : [],
          category: r.category || 'morning'
        }))
      : JSON.parse(JSON.stringify(window.TA191_DEFAULTS.presets));

    const schedules = {};
    (entriesRes.data || []).forEach((r) => {
      if (!schedules[r.month_key]) schedules[r.month_key] = {};
      const dKey = String(r.day);
      if (!schedules[r.month_key][dKey]) schedules[r.month_key][dKey] = {};
      schedules[r.month_key][dKey][r.staff_id] = {
        type: r.entry_type,
        blocks: Array.isArray(r.blocks) ? r.blocks : [],
        category: r.category || null,
        note: r.note || '',
        manualHours: r.manual_hours !== null && r.manual_hours !== undefined ? Number(r.manual_hours) : null
      };
    });

    emitStatus('synced');
    return { settings, staff, presets, schedules };
  }

  /**
   * Push full state to Supabase tables
   */
  async function pushState(appState) {
    if (!client) return false;
    emitStatus('syncing');

    const now = new Date().toISOString();
    const s = appState.settings;

    // 1. Upsert settings
    const { error: setErr } = await client.from('roster_settings').upsert({
      id: 'default',
      shop_name: s.shopName,
      shop_subtitle: s.shopSubtitle,
      lang: s.lang,
      hours_mode: s.hoursMode,
      break_threshold_hours: s.breakThresholdHours,
      break_deduction_minutes: s.breakDeductionMinutes,
      show_coverage: s.showCoverage,
      show_summary_row: s.showSummaryRow,
      show_print_totals: s.showPrintTotals,
      updated_at: now
    });
    if (setErr) {
      emitStatus('error', setErr.message);
      throw setErr;
    }

    // 2. Sync staff_members (upsert current + remove deleted)
    const staffRows = appState.staff.map((emp, idx) => ({
      id: emp.id,
      name: emp.name,
      role: emp.role || '',
      target_hours: Number(emp.targetHours) || 0,
      color: emp.color || '#1F4E3D',
      sort_order: idx,
      updated_at: now
    }));

    if (staffRows.length) {
      const { error: stErr } = await client.from('staff_members').upsert(staffRows);
      if (stErr) {
        emitStatus('error', stErr.message);
        throw stErr;
      }
    }
    const existingStaffRes = await client.from('staff_members').select('id');
    if (!existingStaffRes.error && existingStaffRes.data) {
      const keepIds = new Set(appState.staff.map((e) => e.id));
      const toDelete = existingStaffRes.data.map((r) => r.id).filter((id) => !keepIds.has(id));
      if (toDelete.length) {
        await client.from('staff_members').delete().in('id', toDelete);
      }
    }

    // 3. Sync shift_presets
    const presetRows = appState.presets.map((p, idx) => ({
      id: p.id,
      label: p.label || '',
      blocks: p.blocks || [],
      category: p.category || 'morning',
      sort_order: idx,
      updated_at: now
    }));
    if (presetRows.length) {
      const { error: prErr } = await client.from('shift_presets').upsert(presetRows);
      if (prErr) {
        emitStatus('error', prErr.message);
        throw prErr;
      }
    }
    const existingPreRes = await client.from('shift_presets').select('id');
    if (!existingPreRes.error && existingPreRes.data) {
      const keepPre = new Set(appState.presets.map((p) => p.id));
      const delPre = existingPreRes.data.map((r) => r.id).filter((id) => !keepPre.has(id));
      if (delPre.length) {
        await client.from('shift_presets').delete().in('id', delPre);
      }
    }

    // 4. Sync schedule_entries per month
    const validStaffIds = new Set(appState.staff.map((e) => e.id));
    const entryRows = [];
    const activeMonths = Object.keys(appState.schedules || {});

    activeMonths.forEach((monthKey) => {
      const monthObj = appState.schedules[monthKey] || {};
      Object.keys(monthObj).forEach((dayStr) => {
        const dayNum = parseInt(dayStr, 10);
        const dayMap = monthObj[dayStr] || {};
        Object.keys(dayMap).forEach((empId) => {
          if (!validStaffIds.has(empId)) return;
          const entry = dayMap[empId];
          if (!entry) return;
          entryRows.push({
            month_key: monthKey,
            day: dayNum,
            staff_id: empId,
            entry_type: entry.type,
            blocks: entry.blocks || [],
            category: entry.category || null,
            note: entry.note || '',
            manual_hours: entry.manualHours !== null && entry.manualHours !== undefined ? entry.manualHours : null,
            updated_at: now
          });
        });
      });
    });

    // Clear and re-insert schedule entries cleanly (handles cell deletions cleanly)
    const { error: delEntErr } = await client.from('schedule_entries').delete().neq('id', -1);
    if (delEntErr) {
      emitStatus('error', delEntErr.message);
      throw delEntErr;
    }

    if (entryRows.length) {
      // Chunk inserts by 250 rows to stay well within limits
      for (let i = 0; i < entryRows.length; i += 250) {
        const chunk = entryRows.slice(i, i + 250);
        const { error: insErr } = await client.from('schedule_entries').insert(chunk);
        if (insErr) {
          emitStatus('error', insErr.message);
          throw insErr;
        }
      }
    }

    emitStatus('synced');
    return true;
  }

  function scheduleAutoPush(getStateFn) {
    if (!client) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      pushState(getStateFn()).catch((err) => {
        console.warn('Auto-sync to Supabase failed:', err);
      });
    }, 900);
  }

  window.TA191_CLOUD = {
    initClient,
    getConfig: () => currentConfig,
    getUser: () => currentUser,
    isConfigured: () => !!client,
    checkAuthorized,
    saveStoredConfig,
    signIn,
    signOut,
    pullState,
    pushState,
    scheduleAutoPush
  };
})();
