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
  let authSubscription = null;

  const core = window.TA191_SYNC_CORE;
  const CACHE_KEY = 'ta191_cloud_cache_v2';
  const PAGE = 500;
  const RETRY_MS = 20000;
  let baseline = null; // last version of every row known to be on the server
  let hooks = null;
  let queue = Promise.resolve();
  let epoch = 0;
  let lastFullSync = 0;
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

      if (authSubscription) authSubscription.unsubscribe();
      const sub = client.auth.onAuthStateChange((_event, session) => {
        currentUser = (session && session.user) || null;
        emitStatus(currentUser ? 'connected' : 'configured', currentUser ? currentUser.email : '');
      });
      authSubscription = sub && sub.data && sub.data.subscription;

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
      const err = new Error(
        (authCheck.error && authCheck.error.message) || String(authCheck.reason).toUpperCase()
      );
      err.code = authCheck.reason;
      err.details = authCheck.error;
      throw err;
    }

    emitStatus('connected', currentUser ? currentUser.email : '');
    return authCheck.profile;
  }

  async function signOut() {
    if (!client) return;
    const { error } = (await client.auth.signOut()) || {};
    if (error) {
      // Server unreachable: still remove the session from this device.
      try {
        const ref = new URL(currentConfig.url).hostname.split('.')[0];
        localStorage.removeItem(`sb-${ref}-auth-token`);
      } catch (_) {}
      window.location.reload();
    }
    currentUser = null;
    emitStatus('configured');
  }

  // ------------------------------------------------------------------------
  // SYNC ENGINE — writes only what changed, never wipes a table
  // ------------------------------------------------------------------------
  function cacheId() {
    return currentUser && currentConfig
      ? `${currentConfig.url}|${currentConfig.schema}|${currentUser.id}`
      : null;
  }

  /** Last copy saved on this device for this user and database (or null). */
  function readCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY));
      return c && c.id && c.id === cacheId() && c.state && c.baseline ? c : null;
    } catch (_) {
      return null;
    }
  }

  function persist(state) {
    if (!baseline || !cacheId()) return;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ id: cacheId(), state, baseline }));
    } catch (err) {
      console.warn('Could not cache schedule:', err);
    }
  }

  function clearCache() {
    try { localStorage.removeItem(CACHE_KEY); } catch (_) {}
  }

  /** Forget the in-memory session; anything still in flight is ignored. */
  function resetSession() {
    epoch += 1;
    clearTimeout(syncTimer);
    baseline = null;
    hooks = null;
    lastFullSync = 0;
  }

  function hasPending(state) {
    return !!baseline && !core.isEmptyDiff(core.diff(baseline, core.stateToRows(state)));
  }

  async function run(query) {
    const { data, error } = await query;
    if (error) throw error;
    return data;
  }

  /** Reads every page: the API caps how many rows one request returns. */
  async function fetchAll(table, idCol, filter) {
    const out = [];
    for (;;) {
      let q = client.from(table).select('*');
      if (filter) q = filter(q);
      const page = await run(q.order(idCol, { ascending: true }).range(out.length, out.length + PAGE - 1));
      if (!page || !page.length) return out;
      out.push(...page);
    }
  }

  async function fetchRows(months) {
    const [settings, staff, presets, entries] = await Promise.all([
      fetchAll('roster_settings', 'id', (q) => q.eq('id', 'default')),
      fetchAll('staff_members', 'id'),
      fetchAll('shift_presets', 'id'),
      months && !months.length
        ? []
        : fetchAll('schedule_entries', 'id', months ? (q) => q.in('month_key', months) : null)
    ]);
    const rows = core.emptyRows();
    const ids = {};
    const add = (table, list) => list.forEach((r) => {
      rows[table][core.rowKey(table, r)] = core.norm[table](r);
    });
    add('settings', settings);
    add('staff', staff);
    add('presets', presets);
    add('entries', entries);
    entries.forEach((r) => { ids[core.rowKey('entries', r)] = r.id; });
    return { rows, ids };
  }

  async function writeDiff(d, entryIds) {
    const updated_at = new Date().toISOString();
    const stamp = (list) => list.map((r) => Object.assign({}, r, { updated_at }));
    const upsert = async (table, list, onConflict) => {
      for (let i = 0; i < list.length; i += 250) {
        await run(client.from(table).upsert(stamp(list.slice(i, i + 250)), { onConflict }));
      }
    };
    const remove = async (table, ids) => {
      for (let i = 0; i < ids.length; i += 100) {
        await run(client.from(table).delete().in('id', ids.slice(i, i + 100)));
      }
    };
    await upsert('roster_settings', d.settings.upsert, 'id');
    await upsert('staff_members', d.staff.upsert, 'id');
    await upsert('shift_presets', d.presets.upsert, 'id');
    await upsert('schedule_entries', d.entries.upsert, 'month_key,day,staff_id');
    await remove('schedule_entries', d.entries.remove.map((k) => entryIds[k]).filter((id) => id !== undefined));
    await remove('shift_presets', d.presets.remove);
    await remove('staff_members', d.staff.remove);
  }

  async function syncOnce(full) {
    const myEpoch = epoch;
    const h = hooks;
    if (!client || !currentUser || !h) return;
    emitStatus('syncing');
    try {
      const base = baseline || core.emptyRows();
      const start = h.getState();
      const local = start ? core.stateToRows(start) : base;
      const months = full || !baseline ? null : core.touchedMonths(base, local);
      const { rows: remote, ids } = await fetchRows(months);
      if (epoch !== myEpoch) return;

      const scope = (r) => (months ? core.filterEntries(r, months, true) : r);
      const merged = h.canWrite() ? core.merge(scope(base), scope(local), remote) : { rows: remote, conflicts: [] };
      if (h.canWrite()) {
        const d = core.diff(remote, merged.rows);
        if (!core.isEmptyDiff(d)) await writeDiff(d, ids);
        if (epoch !== myEpoch) return;
      }

      const rows = merged.rows;
      if (months) {
        Object.assign(rows.entries, core.filterEntries(base, months, false).entries);
        Object.keys(rows.entries).forEach((k) => {
          if (!rows.staff[rows.entries[k].staff_id]) delete rows.entries[k];
        });
      }
      baseline = rows;
      if (!months) lastFullSync = Date.now();

      // Keep anything edited while the request was running.
      const now = h.getState();
      const nowRows = now ? core.stateToRows(now) : local;
      const again = core.merge(local, nowRows, rows);
      const next = core.rowsToState(again.rows, window.TA191_DEFAULTS);
      persist(next);
      h.apply(next, {
        changed: !now || !core.isEmptyDiff(core.diff(nowRows, again.rows)),
        conflicts: merged.conflicts.concat(again.conflicts)
      });
      emitStatus('synced');
      if (h.canWrite() && now && !core.isEmptyDiff(core.diff(local, nowRows))) scheduleSync();
    } catch (err) {
      if (epoch === myEpoch) {
        emitStatus('error', err.message || 'Sync error');
        // Nothing is lost: the edit stays on this device and is sent again.
        if (baseline) scheduleSync(RETRY_MS);
      }
      throw err;
    }
  }

  /** One sync at a time, in order. */
  function sync(full) {
    const next = queue.catch(() => {}).then(() => syncOnce(full));
    queue = next;
    return next;
  }

  function scheduleSync(delay) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      sync(false).catch((err) => console.warn('Auto-sync to Supabase failed:', err));
    }, delay || 900);
  }

  /**
   * Start working with the cloud copy. `h` = { getState, apply, canWrite }.
   * Rejects if the schedule could not be loaded; nothing is written then.
   */
  function start(h) {
    resetSession();
    hooks = h;
    const cached = readCache();
    baseline = cached ? cached.baseline : null;
    return sync(true);
  }

  function refreshIfStale(maxAgeMs) {
    if (hooks && baseline && Date.now() - lastFullSync > maxAgeMs) {
      sync(true).catch((err) => console.warn('Refresh failed:', err));
    }
  }

  window.TA191_CLOUD = {
    initClient,
    hasConfig: () => !!loadStoredConfig(),
    getConfig: () => currentConfig,
    getUser: () => currentUser,
    isConfigured: () => !!client,
    checkAuthorized,
    saveStoredConfig,
    signIn,
    signOut,
    start,
    sync,
    scheduleSync,
    refreshIfStale,
    hasPending,
    readCache,
    persist,
    clearCache,
    resetSession
  };
})();
