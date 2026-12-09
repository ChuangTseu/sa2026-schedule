/* ==========================================================================
   SIGGRAPH Asia 2026 — Custom Schedule Companion (app.js)
   Zero-dependency, offline-first, MYT-aware conference planner
   ========================================================================== */

(() => {
  'use strict';

  const APP_VERSION = 'v1.14.0';
  const STORAGE_KEY = 'sa2026_saved_v1';
  const SYNCED_KEY = 'sa2026_synced_v1';
  const ATTENDED_KEY = 'sa2026_attended_v1';
  const GOING_KEY = 'sa2026_going_v1';
  const SKIPPED_KEY = 'sa2026_skipped_v1';
  const HIDDEN_KEY = 'sa2026_hidden_v1';
  const NOTES_KEY = 'sa2026_notes_v1';
  const HIDE_SKIPPED_KEY = 'sa2026_hide_skipped_v1';
  const INCLUDE_HIDDEN_KEY = 'sa2026_include_hidden_v1';
  const TYPE_ORDER_KEY = 'sa2026_type_order_v1';
  const TIMELINE_GROUP_KEY = 'sa2026_tl_group_v1';
  const THEME_KEY = 'sa2026_theme_v1';
  const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
  const NOW_GRACE_MIN = 10;

  // Curated HSL accents per program type (balanced for both light & dark modes)
  const TYPE_COLORS = {
    'Technical Papers': 'hsl(12, 74%, 48%)',
    'Courses': 'hsl(208, 72%, 44%)',
    'Keynote': 'hsl(38, 88%, 42%)',
    'Featured Session': 'hsl(342, 68%, 46%)',
    'Real-Time Live!': 'hsl(162, 68%, 36%)',
    'Computer Animation Festival': 'hsl(24, 82%, 46%)',
    'Emerging Technologies': 'hsl(178, 66%, 35%)',
    'Technical Communications': 'hsl(196, 65%, 42%)',
    'Art Papers': 'hsl(328, 56%, 46%)',
    'Art Gallery': 'hsl(312, 48%, 46%)',
    'Workshops': 'hsl(142, 52%, 38%)',
    'Birds of a Feather': 'hsl(92, 52%, 38%)',
    'Games': 'hsl(224, 64%, 48%)',
    'XR': 'hsl(186, 70%, 38%)',
    'Poster': 'hsl(46, 72%, 42%)',
    "Educator's Forum": 'hsl(202, 54%, 45%)',
    'Exhibitor Talks': 'hsl(28, 48%, 45%)',
    'Exhibition': 'hsl(214, 18%, 48%)',
    'Networking': 'hsl(152, 45%, 40%)',
    'Student Volunteers': 'hsl(205, 28%, 48%)',
    'General Location': 'hsl(35, 14%, 48%)',
  };

  const QUICK_GROUPS = {
    papers: ['Technical Papers', 'Technical Communications', 'Art Papers'],
    courses: ['Courses'],
    keynotes: ['Keynote', 'Featured Session'],
    showcase: ['Real-Time Live!', 'Computer Animation Festival'],
    workshops: ['Workshops', 'Birds of a Feather', "Educator's Forum"],
    etech: ['Emerging Technologies', 'XR', 'Games', 'Art Gallery', 'Exhibition', 'Exhibitor Talks', 'Poster'],
  };

  // State
  const state = {
    data: null,
    sessionById: new Map(),
    presLookup: new Map(), // "sessRecId::presId" -> { session, pres }
    saved: new Set(), // "s:<sessRecId>" or "p:<sessRecId>::<presId>"
    synced: new Set(), // keys imported from Linklings .ics or manually marked synced
    attended: new Set(), // keys marked as attended ("s:..." or "p:...")
    going: new Set(), // keys hearted as 100% "Going" (shown on vertical My Schedule calendar)
    skipped: new Set(), // starred keys marked as "Won't Go" (excluded from conflicts & upcoming)
    hidden: new Set(), // session IDs hidden from Agenda & Timeline
    notes: new Map(), // "s:<sessRecId>" or "p:<sessRecId>::<presId>" -> personal note text
    notesDirty: false,
    showHiddenOnly: false,
    includeHidden: false, // show hidden sessions inline (dimmed/dashed) in Agenda & Timeline
    hideSkipped: false,
    typeOrder: [], // custom user order for Timeline Program Type rows
    gcalShowPicker: false, // expand starred quick-picker below My Schedule calendar
    myFilter: 'all', // 'all' | 'going' | 'upcoming' | 'attended' | 'noted' | 'skipped' | 'unsynced' | 'synced'
    expandedCards: new Set(),
    day: '2026-12-01',
    view: 'list', // 'list' | 'timeline' | 'my' | 'schedule'
    query: '',
    quick: '', // '', 'now', 'papers', ...
    starredOnly: false,
    type: '',
    topic: '',
    floor: '',
    room: '',
    passTier: '',
    hideAllDay: true,
    timelineGroup: 'room', // 'room' | 'type'
    timelineZoom: 150, // px per hour
    timelinePreserveScroll: null,
    drawerSessionId: null,
  };

  // DOM refs
  const $ = (id) => document.getElementById(id);
  const els = {
    mytClock: $('mytClock'),
    myScheduleTopBtn: $('myScheduleTopBtn'),
    myCountBadge: $('myCountBadge'),
    conflictDot: $('conflictDot'),
    themeToggleBtn: $('themeToggleBtn'),
    themeIcon: $('themeIcon'),
    dayStrip: $('dayStrip'),
    searchRow: $('searchRow'),
    searchInput: $('searchInput'),
    searchClearBtn: $('searchClearBtn'),
    filterToggleBtn: $('filterToggleBtn'),
    filterCountBadge: $('filterCountBadge'),
    quickChips: $('quickChips'),
    filterPanel: $('filterPanel'),
    typeFilter: $('typeFilter'),
    topicFilter: $('topicFilter'),
    floorFilter: $('floorFilter'),
    roomFilter: $('roomFilter'),
    passFilter: $('passFilter'),
    hideAllDayToggle: $('hideAllDayToggle'),
    hideSkippedToggle: $('hideSkippedToggle'),
    includeHiddenToggle: $('includeHiddenToggle'),
    resetFiltersBtn: $('resetFiltersBtn'),
    resultSummary: $('resultSummary'),
    dataMeta: $('dataMeta'),
    mainContent: $('mainContent'),
    icsFileInput: $('icsFileInput'),
    jsonFileInput: $('jsonFileInput'),
    drawerBackdrop: $('drawerBackdrop'),
    detailDrawer: $('detailDrawer'),
    drawerBadges: $('drawerBadges'),
    drawerBody: $('drawerBody'),
    drawerCloseBtn: $('drawerCloseBtn'),
    toast: $('toast'),
  };

  /* ------------------------------------------------------------------------
     Time & Formatting Helpers (MYT UTC+8)
     ------------------------------------------------------------------------ */

  function getMytNow() {
    const nowUtc = Date.now();
    const myt = new Date(nowUtc + MYT_OFFSET_MS);
    const yyyy = myt.getUTCFullYear();
    const mm = String(myt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(myt.getUTCDate()).padStart(2, '0');
    const hh = myt.getUTCHours();
    const mi = myt.getUTCMinutes();
    return {
      date: `${yyyy}-${mm}-${dd}`,
      minutes: hh * 60 + mi,
      label: `${String(hh).padStart(2, '0')}:${String(mi).padStart(2, '0')}`,
    };
  }

  function fmtMin(m) {
    const norm = ((m % 1440) + 1440) % 1440;
    const h = Math.floor(norm / 60);
    const min = norm % 60;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  function fmtDuration(startMin, endMin) {
    const diff = Math.max(0, endMin - startMin);
    const h = Math.floor(diff / 60);
    const m = diff % 60;
    if (h && m) return `${h}h ${m}m`;
    if (h) return `${h}h`;
    return `${m}m`;
  }

  function shortFloor(floor) {
    if (!floor || floor === 'Other') return '';
    const m = floor.match(/Level\s*(\d+M?)/i);
    return m ? `L${m[1]}` : floor;
  }

  function shortRoomBadge(room, floor) {
    if (!room) return shortFloor(floor);
    const clean = room.replace(/,\s*Level\s*\d+M?/i, '').trim();
    let m;
    if ((m = clean.match(/Meeting Room\s+(\d+(?:\s*[\/&]\s*\d+)?)/i))) {
      return m[1].replace(/\s*[\/&]\s*/g, '/');
    }
    if ((m = clean.match(/Conference Hall\s+(\d+)/i))) return `Conf ${m[1]}`;
    if (/Conference Hall Foyer/i.test(clean)) return 'Conf Foyer';
    if (/Plenary Hall/i.test(clean)) return 'Plenary L1';
    if (/Plenary Theatre/i.test(clean)) return 'Theatre L3';
    if (/Exhibition Halls?\s+6.*Talk Stage/i.test(clean)) return 'H6 Stage';
    if (/Exhibition Halls?\s+6/i.test(clean)) return 'Hall 6';
    if (/Exhibition Halls?\s+7/i.test(clean)) return 'Hall 7';
    if ((m = clean.match(/Hospitality Suite\s+(\w+)/i))) return `Suite ${m[1]}`;
    if ((m = clean.match(/Club Suite\s+(\w+)/i))) return `Club ${m[1]}`;
    const first = clean.split(',')[0].trim();
    return first.length > 12 ? `${first.slice(0, 11)}…` : first;
  }

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function highlightText(text, tokens) {
    const safe = escHtml(text);
    if (!tokens || !tokens.length) return safe;
    const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
    if (!escaped.length) return safe;
    const re = new RegExp(`(${escaped.join('|')})`, 'gi');
    return safe.replace(re, '<mark>$1</mark>');
  }

  function catColor(type) {
    return TYPE_COLORS[type] || 'hsl(210, 22%, 46%)';
  }

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('visible');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => els.toast.classList.remove('visible'), 2800);
  }

  /* ------------------------------------------------------------------------
     Saved Schedule Persistence, Personal Notes & Lossless Backup Restore
     ------------------------------------------------------------------------ */

  function encodeUtf8Base64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeUtf8Base64Url(b64url) {
    let b64 = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function buildBackupState(compact = false) {
    const notesObj = {};
    for (const [k, v] of state.notes.entries()) {
      if (typeof v === 'string' && v.trim()) notesObj[k] = v;
    }
    if (compact) {
      const out = { v: 2 };
      if (state.saved.size) out.s = [...state.saved];
      if (state.attended.size) out.a = [...state.attended];
      if (state.going.size) out.g = [...state.going];
      if (state.skipped.size) out.k = [...state.skipped];
      if (state.hidden.size) out.h = [...state.hidden];
      if (state.synced.size) out.y = [...state.synced];
      if (Object.keys(notesObj).length) out.n = notesObj;
      if (state.typeOrder.length) out.to = [...state.typeOrder];
      if (state.hideSkipped) out.hs = 1;
      if (state.includeHidden) out.ih = 1;
      if (state.timelineGroup !== 'room') out.tg = state.timelineGroup;
      return out;
    }
    return {
      v: 2,
      saved: [...state.saved],
      attended: [...state.attended],
      going: [...state.going],
      skipped: [...state.skipped],
      hidden: [...state.hidden],
      synced: [...state.synced],
      notes: notesObj,
      typeOrder: [...state.typeOrder],
      hideSkipped: Boolean(state.hideSkipped),
      includeHidden: Boolean(state.includeHidden),
      timelineGroup: state.timelineGroup,
    };
  }

  function applyBackupState(payload, { replace = false } = {}) {
    if (!payload) return null;

    // Support legacy v1 array of saved keys
    if (Array.isArray(payload)) {
      if (replace) state.saved.clear();
      let added = 0;
      payload.forEach((k) => {
        if (typeof k === 'string' && !state.saved.has(k)) {
          state.saved.add(k);
          added++;
        }
      });
      persistSaved();
      return { legacy: true, saved: added, totalChanges: added };
    }

    if (typeof payload !== 'object') return null;

    const savedArr = Array.isArray(payload.saved) ? payload.saved : (Array.isArray(payload.s) ? payload.s : []);
    const attendedArr = Array.isArray(payload.attended) ? payload.attended : (Array.isArray(payload.a) ? payload.a : []);
    const goingArr = Array.isArray(payload.going) ? payload.going : (Array.isArray(payload.g) ? payload.g : []);
    const skippedArr = Array.isArray(payload.skipped) ? payload.skipped : (Array.isArray(payload.k) ? payload.k : []);
    const hiddenArr = Array.isArray(payload.hidden) ? payload.hidden : (Array.isArray(payload.h) ? payload.h : []);
    const syncedArr = Array.isArray(payload.synced) ? payload.synced : (Array.isArray(payload.y) ? payload.y : []);
    const notesObj = (payload.notes && typeof payload.notes === 'object') ? payload.notes : ((payload.n && typeof payload.n === 'object') ? payload.n : {});
    const typeOrderArr = Array.isArray(payload.typeOrder) ? payload.typeOrder : (Array.isArray(payload.to) ? payload.to : null);

    if (replace) {
      state.saved.clear();
      state.attended.clear();
      state.going.clear();
      state.skipped.clear();
      state.hidden.clear();
      state.synced.clear();
      state.notes.clear();
    }

    const mergeSet = (set, arr) => {
      let c = 0;
      for (const item of arr) {
        if (typeof item === 'string' && item && !set.has(item)) {
          set.add(item);
          c++;
        }
      }
      return c;
    };

    const counts = {
      saved: mergeSet(state.saved, savedArr),
      attended: mergeSet(state.attended, attendedArr),
      going: mergeSet(state.going, goingArr),
      skipped: mergeSet(state.skipped, skippedArr),
      hidden: mergeSet(state.hidden, hiddenArr),
      synced: mergeSet(state.synced, syncedArr),
      notes: 0,
    };

    for (const [k, v] of Object.entries(notesObj)) {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        if (replace || state.notes.get(k) !== v) {
          state.notes.set(k, v);
          counts.notes++;
        }
      }
    }

    if (typeOrderArr && (replace || typeOrderArr.length)) {
      state.typeOrder = typeOrderArr.filter((x) => typeof x === 'string');
    }
    if ('hideSkipped' in payload || 'hs' in payload) {
      state.hideSkipped = Boolean(payload.hideSkipped ?? payload.hs);
      if (els.hideSkippedToggle) els.hideSkippedToggle.checked = state.hideSkipped;
    }
    if ('includeHidden' in payload || 'ih' in payload) {
      state.includeHidden = Boolean(payload.includeHidden ?? payload.ih);
      if (els.includeHiddenToggle) els.includeHiddenToggle.checked = state.includeHidden;
    }
    const tg = payload.timelineGroup || payload.tg;
    if (tg === 'room' || tg === 'type') {
      state.timelineGroup = tg;
    }

    persistSaved();
    counts.totalChanges = counts.saved + counts.attended + counts.going + counts.skipped + counts.hidden + counts.notes;
    return counts;
  }

  function formatRestoreToast(res, sourceLabel) {
    if (!res) return '';
    if (res.legacy) {
      return res.saved > 0
        ? `Restored ${res.saved} starred item${res.saved === 1 ? '' : 's'} from ${sourceLabel}`
        : `Already up to date with ${sourceLabel}`;
    }
    const parts = [];
    if (res.saved) parts.push(`${res.saved} starred`);
    if (res.attended) parts.push(`${res.attended} attended`);
    if (res.going) parts.push(`${res.going} going`);
    if (res.skipped) parts.push(`${res.skipped} won't go`);
    if (res.hidden) parts.push(`${res.hidden} hidden`);
    if (res.notes) parts.push(`${res.notes} note${res.notes === 1 ? '' : 's'}`);
    if (!parts.length) return `Restored full state from ${sourceLabel} ✓`;
    return `Restored from ${sourceLabel}: ${parts.join(', ')}`;
  }

  function tryRestoreFromUrlHash(rerender = false) {
    if (!location.hash || !location.hash.startsWith('#plan=')) return false;
    try {
      const encoded = location.hash.slice(6);
      const jsonStr = decodeUtf8Base64Url(encoded);
      const imported = JSON.parse(jsonStr);
      const res = applyBackupState(imported, { replace: false });
      history.replaceState(null, '', location.pathname + location.search);
      if (rerender && state.data) {
        updateSavedIndicators();
        render();
      }
      const msg = formatRestoreToast(res, 'backup link');
      if (msg) setTimeout(() => showToast(msg), rerender ? 50 : 300);
      return true;
    } catch (_) {
      return false;
    }
  }

  function loadSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) arr.forEach((k) => state.saved.add(k));
      }
      const rawSync = localStorage.getItem(SYNCED_KEY);
      if (rawSync) {
        const arrS = JSON.parse(rawSync);
        if (Array.isArray(arrS)) arrS.forEach((k) => state.synced.add(k));
      }
      const rawAtt = localStorage.getItem(ATTENDED_KEY);
      if (rawAtt) {
        const arrA = JSON.parse(rawAtt);
        if (Array.isArray(arrA)) arrA.forEach((k) => state.attended.add(k));
      }
      const rawGo = localStorage.getItem(GOING_KEY);
      if (rawGo) {
        const arrG = JSON.parse(rawGo);
        if (Array.isArray(arrG)) arrG.forEach((k) => state.going.add(k));
      }
      const rawSkip = localStorage.getItem(SKIPPED_KEY);
      if (rawSkip) {
        const arrSk = JSON.parse(rawSkip);
        if (Array.isArray(arrSk)) arrSk.forEach((k) => state.skipped.add(k));
      }
      const rawHid = localStorage.getItem(HIDDEN_KEY);
      if (rawHid) {
        const arrH = JSON.parse(rawHid);
        if (Array.isArray(arrH)) arrH.forEach((id) => state.hidden.add(id));
      }
      const rawNotes = localStorage.getItem(NOTES_KEY);
      if (rawNotes) {
        const objN = JSON.parse(rawNotes);
        if (objN && typeof objN === 'object') {
          for (const [k, v] of Object.entries(objN)) {
            if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
              state.notes.set(k, v);
            }
          }
        }
      }
      const rawHideSkip = localStorage.getItem(HIDE_SKIPPED_KEY);
      if (rawHideSkip === '1' || rawHideSkip === 'true') state.hideSkipped = true;
      const rawIncHid = localStorage.getItem(INCLUDE_HIDDEN_KEY);
      if (rawIncHid === '1' || rawIncHid === 'true') state.includeHidden = true;
      const rawTypeOrder = localStorage.getItem(TYPE_ORDER_KEY);
      if (rawTypeOrder) {
        const arrT = JSON.parse(rawTypeOrder);
        if (Array.isArray(arrT)) state.typeOrder = arrT.filter((x) => typeof x === 'string');
      }
      const rawTlGroup = localStorage.getItem(TIMELINE_GROUP_KEY);
      if (rawTlGroup === 'room' || rawTlGroup === 'type') state.timelineGroup = rawTlGroup;
    } catch (_) {}

    tryRestoreFromUrlHash(false);
  }

  function persistSaved() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...state.saved]));
      localStorage.setItem(SYNCED_KEY, JSON.stringify([...state.synced]));
      localStorage.setItem(ATTENDED_KEY, JSON.stringify([...state.attended]));
      localStorage.setItem(GOING_KEY, JSON.stringify([...state.going]));
      localStorage.setItem(SKIPPED_KEY, JSON.stringify([...state.skipped]));
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...state.hidden]));
      const notesObj = {};
      for (const [k, v] of state.notes.entries()) {
        if (typeof v === 'string' && v.trim()) notesObj[k] = v;
      }
      localStorage.setItem(NOTES_KEY, JSON.stringify(notesObj));
      localStorage.setItem(HIDE_SKIPPED_KEY, state.hideSkipped ? '1' : '0');
      localStorage.setItem(INCLUDE_HIDDEN_KEY, state.includeHidden ? '1' : '0');
      localStorage.setItem(TYPE_ORDER_KEY, JSON.stringify(state.typeOrder));
      localStorage.setItem(TIMELINE_GROUP_KEY, state.timelineGroup);
    } catch (_) {}
  }

  function getNote(key) {
    return state.notes.get(key) || '';
  }

  function setNote(key, text) {
    const val = String(text || '');
    if (val.trim()) {
      state.notes.set(key, val);
    } else {
      state.notes.delete(key);
    }
    state.notesDirty = true;
    persistSaved();
  }

  function getSessionNoteCount(sess) {
    let count = state.notes.has(`s:${sess.id}`) ? 1 : 0;
    for (const p of sess.presentations || []) {
      if (state.notes.has(`p:${sess.id}::${p.id}`)) count++;
    }
    return count;
  }

  function getEndedMinutesAgo(item, now) {
    if (item.date !== now.date) return -1;
    if (now.minutes >= item.endMin) return now.minutes - item.endMin;
    return -1;
  }

  function toggleHidden(sessId) {
    if (state.hidden.has(sessId)) {
      state.hidden.delete(sessId);
      if (state.hidden.size === 0) state.showHiddenOnly = false;
      persistSaved();
      showToast('Unhidden — restored to Agenda & Timeline');
      return false;
    }
    state.hidden.add(sessId);
    persistSaved();
    showToast('Hidden from agenda — restore anytime via Hidden button');
    return true;
  }

  function toggleSaveSession(sessId) {
    const key = `s:${sessId}`;
    if (state.saved.has(key)) {
      state.saved.delete(key);
    } else {
      state.saved.add(key);
    }
    persistSaved();
    updateSavedIndicators();
  }

  function toggleSavePres(sessId, presId) {
    const key = `p:${sessId}::${presId}`;
    if (state.saved.has(key)) {
      state.saved.delete(key);
    } else {
      state.saved.add(key);
    }
    persistSaved();
    updateSavedIndicators();
  }

  function toggleGoing(key) {
    if (state.going.has(key)) {
      state.going.delete(key);
      persistSaved();
      updateSavedIndicators();
      showToast('Removed from My Schedule');
      return false;
    }
    state.going.add(key);
    state.saved.add(key);
    state.skipped.delete(key);
    persistSaved();
    updateSavedIndicators();
    showToast('Added to My Schedule ♥');
    return true;
  }

  function toggleAttended(key) {
    if (state.attended.has(key)) {
      state.attended.delete(key);
      persistSaved();
      updateSavedIndicators();
      showToast('Unmarked as attended');
      return false;
    }
    state.attended.add(key);
    state.skipped.delete(key);
    persistSaved();
    updateSavedIndicators();
    showToast('Marked as attended ✓');
    return true;
  }

  function toggleSkipped(key) {
    if (state.skipped.has(key)) {
      state.skipped.delete(key);
      persistSaved();
      updateSavedIndicators();
      showToast('Restored to planned schedule');
      return false;
    }
    // If tapping Undo Won't Go on a parent session that is implicitly Won't Go via all starred children, restore its starred children
    if (key.startsWith('s:')) {
      const sess = state.sessionById.get(key.slice(2));
      if (sess && isSessionEffectivelySkipped(sess)) {
        for (const p of sess.presentations || []) {
          const pk = `p:${sess.id}::${p.id}`;
          if (state.saved.has(pk)) state.skipped.delete(pk);
        }
        persistSaved();
        updateSavedIndicators();
        showToast('Restored starred talks to planned schedule');
        return false;
      }
    }
    state.skipped.add(key);
    state.attended.delete(key);
    state.going.delete(key);
    persistSaved();
    updateSavedIndicators();
    showToast("Marked Won't Go (kept starred to read later)");
    return true;
  }

  function isSessionEffectivelySkipped(sess) {
    if (!sess) return false;
    if (state.skipped.has(`s:${sess.id}`)) return true;
    // Parent starred solely via starred sub-sessions is effectively Won't Go if ALL starred sub-sessions are Won't Go
    if (!state.saved.has(`s:${sess.id}`) && sess.presentations && sess.presentations.length > 0) {
      let starredChildren = 0;
      let skippedStarredChildren = 0;
      for (const p of sess.presentations) {
        const pk = `p:${sess.id}::${p.id}`;
        if (state.saved.has(pk)) {
          starredChildren++;
          if (state.skipped.has(pk)) skippedStarredChildren++;
        }
      }
      if (starredChildren > 0 && skippedStarredChildren === starredChildren) return true;
    }
    return false;
  }

  function getSessionSaveState(sess) {
    const whole = state.saved.has(`s:${sess.id}`);
    let childCount = 0;
    for (const p of sess.presentations) {
      if (state.saved.has(`p:${sess.id}::${p.id}`)) childCount++;
    }
    return { whole, childCount, any: whole || childCount > 0 };
  }

  function getSessionGoingState(sess) {
    const whole = state.going.has(`s:${sess.id}`);
    let childCount = 0;
    for (const p of sess.presentations) {
      if (state.going.has(`p:${sess.id}::${p.id}`)) childCount++;
    }
    return { whole, childCount, any: whole || childCount > 0 };
  }

  function getSessionAttendState(sess) {
    const whole = state.attended.has(`s:${sess.id}`);
    let childCount = 0;
    for (const p of sess.presentations) {
      if (state.attended.has(`p:${sess.id}::${p.id}`)) childCount++;
    }
    return { whole, childCount, any: whole || childCount > 0 };
  }

  /* ------------------------------------------------------------------------
     Conflict Detection across My Plan
     ------------------------------------------------------------------------ */

  function buildEntriesFromKeys(keyIterable) {
    const entries = [];
    for (const key of keyIterable) {
      if (key.startsWith('s:')) {
        const sid = key.slice(2);
        const s = state.sessionById.get(sid);
        if (!s) continue;
        entries.push({
          key,
          kind: 'session',
          session: s,
          pres: null,
          date: s.date,
          startMin: s.startMin,
          endMin: s.endMin,
          startUtc: s.startUtc,
          endUtc: s.endUtc,
          title: s.title,
          type: s.type,
          room: s.room,
          floor: s.floor,
          url: s.url,
        });
      } else if (key.startsWith('p:')) {
        const rec = state.presLookup.get(key.slice(2));
        if (!rec) continue;
        const { session: s, pres: p } = rec;
        // Skip conflict-double-counting if parent session is ALSO starred (still show in list under parent or separately)
        entries.push({
          key,
          kind: 'paper',
          session: s,
          pres: p,
          date: s.date,
          startMin: p.startMin,
          endMin: p.endMin,
          startUtc: p.startUtc,
          endUtc: p.endUtc,
          title: p.title,
          type: s.type,
          room: s.room,
          floor: s.floor,
          url: p.url || s.url,
        });
      }
    }
    entries.sort((a, b) => (a.date.localeCompare(b.date) || a.startMin - b.startMin || a.endMin - b.endMin));
    return entries;
  }

  function getMyPlanEntries() {
    return buildEntriesFromKeys(state.saved);
  }

  function getGoingEntries() {
    return buildEntriesFromKeys(state.going);
  }

  function getAttendedEntries() {
    return buildEntriesFromKeys(state.attended);
  }

  function getMyScheduleEntries() {
    return buildEntriesFromKeys(new Set([...state.going, ...state.attended]));
  }

  function getNotedEntries() {
    return buildEntriesFromKeys([...state.notes.keys()]);
  }

  function copyAttendedRecap() {
    const list = getAttendedEntries();
    if (!list.length) return;
    const dayLabels = new Map(state.data.meta.days.map((d) => [d.date, d.full]));
    const byDay = new Map();
    for (const e of list) {
      if (!byDay.has(e.date)) byDay.set(e.date, []);
      byDay.get(e.date).push(e);
    }
    const md = ['# SIGGRAPH Asia 2026 — Attended Sessions & Papers\n'];
    for (const [date, items] of byDay.entries()) {
      md.push(`## ${dayLabels.get(date) || date}`);
      for (const e of items) {
        const timeStr = `${fmtMin(e.startMin)}–${fmtMin(e.endMin)}`;
        const insts = e.kind === 'paper' && e.pres && e.pres.institutions.length
          ? ` — *${e.pres.institutions.slice(0, 3).join(', ')}*`
          : '';
        const sessionNote = e.kind === 'paper' ? ` *(in ${e.session.title})*` : '';
        md.push(`- **${timeStr}** · [${e.title}](${e.url}) (${e.type}${e.room ? `, ${e.room}` : ''})${sessionNote}${insts}`);
        const note = getNote(e.key).trim();
        if (note) {
          md.push(`  > ${note.replace(/\n/g, '\n  > ')}`);
        }
      }
      md.push('');
    }
    const skippedList = buildEntriesFromKeys([...state.skipped].filter((k) => state.saved.has(k)));
    if (skippedList.length) {
      md.push('## Watch / Read Later (Starred · Won\'t Go)');
      for (const e of skippedList) {
        const insts = e.kind === 'paper' && e.pres && e.pres.institutions.length
          ? ` — *${e.pres.institutions.slice(0, 3).join(', ')}*`
          : '';
        md.push(`- [${e.title}](${e.url}) (${e.type})${insts}`);
        const note = getNote(e.key).trim();
        if (note) {
          md.push(`  > ${note.replace(/\n/g, '\n  > ')}`);
        }
      }
      md.push('');
    }
    const text = md.join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(`Copied Markdown recap (${list.length} attended${skippedList.length ? `, ${skippedList.length} read later` : ''})!`));
    } else {
      prompt('Copy your attended recap (Markdown):', text);
    }
  }

  function computeConflicts(entries) {
    const conflictsByKey = new Map(); // key -> array of conflicting entry titles
    // Ignore all-day passive items (> 4 hours) AND items marked "Won't Go"
    const timed = entries.filter((e) => (e.endMin - e.startMin) <= 240 && !state.skipped.has(e.key));

    for (let i = 0; i < timed.length; i++) {
      for (let j = i + 1; j < timed.length; j++) {
        const a = timed[i];
        const b = timed[j];
        if (a.date !== b.date) continue;
        // Don't flag a child paper as conflicting with its own parent session!
        if (a.session.id === b.session.id) continue;
        if (a.startMin < b.endMin && b.startMin < a.endMin) {
          if (!conflictsByKey.has(a.key)) conflictsByKey.set(a.key, []);
          if (!conflictsByKey.has(b.key)) conflictsByKey.set(b.key, []);
          conflictsByKey.get(a.key).push(b.title);
          conflictsByKey.get(b.key).push(a.title);
        }
      }
    }
    return conflictsByKey;
  }

  function updateSavedIndicators() {
    const entries = getMyPlanEntries();
    const conflicts = computeConflicts(entries);
    els.myCountBadge.textContent = entries.length;
    els.conflictDot.classList.toggle('visible', conflicts.size > 0);
    els.myScheduleTopBtn.classList.toggle('active', state.view === 'my' || entries.length > 0);
  }

  /* ------------------------------------------------------------------------
     Search Indexing & Filtering
     ------------------------------------------------------------------------ */

  function buildSearchIndex(sessions) {
    // Defensive disambiguation if any two sessions share the same id (e.g., multi-talk Exhibitor Sessions)
    const idCounts = new Map();
    for (const s of sessions) idCounts.set(s.id, (idCounts.get(s.id) || 0) + 1);
    const usedIds = new Set();
    for (let i = 0; i < sessions.length; i++) {
      const s = sessions[i];
      if (idCounts.get(s.id) > 1) {
        const suf = s.singlePresId || String(s.startMin);
        let cand = `${s.id}__${suf}`;
        if (usedIds.has(cand)) cand = `${s.id}__${suf}_${i}`;
        s.id = cand;
      }
      usedIds.add(s.id);
    }

    for (const s of sessions) {
      state.sessionById.set(s.id, s);

      const peopleText = (s.presenters || []).map((p) => `${p.name} ${(p.insts || []).join(' ')}`).join(' ');
      const presParts = [];

      for (const p of s.presentations || []) {
        state.presLookup.set(`${s.id}::${p.id}`, { session: s, pres: p });
        const pPeople = (p.presenters || []).map((x) => `${x.name} ${(x.insts || []).join(' ')}`).join(' ');
        p._search = `${p.title} ${pPeople} ${(p.institutions || []).join(' ')} ${p.abstract || ''}`.toLowerCase();
        presParts.push(p._search);
      }

      s._isAllDay = (s.endMin - s.startMin) > 240 || s.type === 'General Location';
      s._search = [
        s.title,
        s.type,
        s.room,
        s.floor,
        (s.chairs || []).join(' '),
        (s.topics || []).join(' '),
        (s.institutions || []).join(' '),
        peopleText,
        s.abstract || '',
        presParts.join(' '),
      ]
        .join(' ')
        .toLowerCase();
    }

    // Prune any stale hidden IDs that no longer exist (e.g. pre-disambiguation colliding IDs)
    let prunedHidden = false;
    for (const hid of [...state.hidden]) {
      if (!state.sessionById.has(hid)) {
        state.hidden.delete(hid);
        prunedHidden = true;
      }
    }
    if (prunedHidden) persistSaved();
  }

  function getFilteredSessions() {
    const now = getMytNow();
    const tokens = state.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const out = [];

    for (const s of state.data.sessions) {
      const isHid = state.hidden.has(s.id);
      if (state.showHiddenOnly) {
        if (!isHid) continue;
        if (state.day !== 'all' && s.date !== state.day) continue;
        if (tokens.length && !tokens.every((t) => s._search.includes(t))) continue;
        out.push(s);
        continue;
      }

      if (isHid && !state.includeHidden) continue;
      if (state.hideSkipped && isSessionEffectivelySkipped(s)) continue;
      if (state.day !== 'all' && s.date !== state.day) continue;

      if (state.starredOnly) {
        const wholeOk = state.saved.has(`s:${s.id}`) && !(state.hideSkipped && state.skipped.has(`s:${s.id}`));
        const childOk = (s.presentations || []).some((p) => {
          const pk = `p:${s.id}::${p.id}`;
          return state.saved.has(pk) && !(state.hideSkipped && state.skipped.has(pk));
        });
        if (!wholeOk && !childOk) continue;
      }

      // Hide all-day booths unless explicitly searching, starring, or filtering for Exhibition/General Location
      const explicitExpo = state.type === 'Exhibition' || state.type === 'General Location' || state.quick === 'etech' || state.starredOnly;
      if (state.hideAllDay && s._isAllDay && !tokens.length && !explicitExpo) continue;

      if (state.type && s.type !== state.type) continue;
      if (state.topic && !(s.topics || []).includes(state.topic)) continue;
      if (state.floor && s.floor !== state.floor) continue;
      if (state.room && s.room !== state.room) continue;
      if (state.passTier && !(s.passTiers || []).includes(state.passTier)) continue;

      if (state.quick) {
        if (state.quick === 'now') {
          if (s.date !== now.date) continue;
          // Live, starting within 90m, OR ended within the last 10m grace window
          const isLive = s.startMin <= now.minutes && s.endMin > now.minutes;
          const isSoon = s.startMin > now.minutes && s.startMin <= now.minutes + 90;
          const endedAgo = getEndedMinutesAgo(s, now);
          const isRecentEnd = endedAgo >= 0 && endedAgo <= NOW_GRACE_MIN;
          if (!isLive && !isSoon && !isRecentEnd) continue;
        } else if (state.quick === 'keyevents') {
          if (!s.isKeyEvent) continue;
        } else if (QUICK_GROUPS[state.quick]) {
          if (!QUICK_GROUPS[state.quick].includes(s.type)) continue;
        }
      }

      if (tokens.length) {
        if (!tokens.every((t) => s._search.includes(t))) continue;
      }

      out.push(s);
    }
    return { sessions: out, tokens };
  }

  function countActiveAdvancedFilters() {
    let n = 0;
    if (state.type) n++;
    if (state.topic) n++;
    if (state.floor) n++;
    if (state.room) n++;
    if (state.passTier) n++;
    return n;
  }

  function syncFilterBadges() {
    const n = countActiveAdvancedFilters();
    els.filterCountBadge.textContent = n;
    els.filterCountBadge.style.display = n > 0 ? 'inline-block' : 'none';
    els.filterToggleBtn.classList.toggle('has-filters', n > 0);
  }

  /* ------------------------------------------------------------------------
     Rendering: Day Strip
     ------------------------------------------------------------------------ */

  function renderDayStrip() {
    const now = getMytNow();
    const counts = new Map();
    if (state.view === 'schedule') {
      for (const e of getMyScheduleEntries()) {
        counts.set(e.date, (counts.get(e.date) || 0) + 1);
      }
    } else {
      for (const s of state.data.sessions) {
        if (state.hidden.has(s.id) && !state.includeHidden) continue;
        if (state.hideSkipped && isSessionEffectivelySkipped(s)) continue;
        if (state.hideAllDay && s._isAllDay && !state.query.trim()) continue;
        counts.set(s.date, (counts.get(s.date) || 0) + 1);
      }
    }

    const pills = state.data.meta.days.map((d) => {
      const isToday = d.date === now.date;
      const cnt = counts.get(d.date) || 0;
      const active = state.day === d.date ? 'active' : '';
      return `<button class="day-pill ${active}" data-day="${d.date}" role="tab" aria-selected="${state.day === d.date}" type="button">
        ${isToday ? '<span class="today-tag" title="Today in KL"></span>' : ''}
        <span>${escHtml(d.label)}</span>
        <span class="day-cnt">${cnt}</span>
      </button>`;
    });

    if (state.view !== 'schedule') {
      const totalCnt = [...counts.values()].reduce((a, b) => a + b, 0);
      pills.push(`<button class="day-pill ${state.day === 'all' ? 'active' : ''}" data-day="all" role="tab" aria-selected="${state.day === 'all'}" type="button">
        <span>All Days</span>
        <span class="day-cnt">${totalCnt}</span>
      </button>`);
    }

    els.dayStrip.innerHTML = pills.join('');
  }

  /* ------------------------------------------------------------------------
     Rendering: Agenda List View
     ------------------------------------------------------------------------ */

  function renderAgendaList(sessions, tokens, conflictsByKey) {
    const hiddenBanner = state.showHiddenOnly
      ? `<div class="hidden-banner">
          <span><strong>Hidden Sessions</strong> (${state.hidden.size} hidden across conference) — tap <strong>Restore</strong> on any session to put it back in your Agenda &amp; Timeline.</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${state.day !== 'all' ? '<button class="secondary-btn" data-action="hidden-all-days" type="button" style="padding:5px 10px;font-size:12px;">All Days</button>' : ''}
            <button class="secondary-btn" data-action="restore-all-hidden" type="button" style="padding:5px 10px;font-size:12px;">Restore All</button>
            <button class="primary-btn" data-action="toggle-hidden-view" type="button" style="padding:5px 11px;font-size:12px;">← Back to Agenda</button>
          </div>
        </div>`
      : '';

    if (!sessions.length) {
      if (state.showHiddenOnly) {
        els.mainContent.innerHTML = hiddenBanner + `<div class="empty-state">
          <h3>No hidden sessions${state.day !== 'all' ? ' on this day' : ''}</h3>
          <p>${state.hidden.size > 0 ? `You have ${state.hidden.size} hidden session${state.hidden.size === 1 ? '' : 's'} on other days.` : 'You have no hidden sessions.'}</p>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
            ${state.hidden.size > 0 && state.day !== 'all' ? '<button class="secondary-btn" data-action="hidden-all-days" type="button">Show All Hidden Days</button>' : ''}
            <button class="primary-btn" data-action="toggle-hidden-view" type="button">← Back to Agenda</button>
          </div>
        </div>`;
        return;
      }

      let otherDayNote = '';
      if (state.day !== 'all' && tokens.length) {
        const otherMatches = state.data.sessions.filter(
          (s) => (!state.hidden.has(s.id) || state.includeHidden) && !(state.hideSkipped && isSessionEffectivelySkipped(s)) && s.date !== state.day && tokens.every((t) => s._search.includes(t))
        ).length;
        if (otherMatches > 0) {
          otherDayNote = `<p>Found <strong>${otherMatches}</strong> match${otherMatches === 1 ? '' : 'es'} on other conference days.</p>
          <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
            <button class="primary-btn" id="emptyAllDaysBtn" type="button">Search All Days (${otherMatches})</button>
            <button class="secondary-btn" id="emptyResetBtn" type="button">Reset Filters</button>
          </div>`;
        }
      }
      els.mainContent.innerHTML = `<div class="empty-state">
        <h3>No matching sessions${state.day !== 'all' ? ' on this day' : ''}</h3>
        ${otherDayNote || `<p>Try clearing your search query, switching to <strong>All Days</strong>, or relaxing one of the active filters.</p>
        <button class="secondary-btn" id="emptyResetBtn" type="button">Reset Filters</button>`}
      </div>`;
      const allBtn = $('emptyAllDaysBtn');
      if (allBtn) allBtn.addEventListener('click', () => { state.day = 'all'; render(); });
      const btn = $('emptyResetBtn');
      if (btn) btn.addEventListener('click', resetAllFilters);
      return;
    }

    const now = getMytNow();
    const dayLabels = new Map(state.data.meta.days.map((d) => [d.date, d.full]));

    // Group by date + startMin
    const groups = new Map();
    for (const s of sessions) {
      const gKey = `${s.date}|${s.startMin}`;
      if (!groups.has(gKey)) groups.set(gKey, { date: s.date, startMin: s.startMin, items: [] });
      groups.get(gKey).items.push(s);
    }

    const htmlParts = [hiddenBanner];
    for (const g of groups.values()) {
      const dayTag = state.day === 'all' ? `<span class="time-group-day">${escHtml(dayLabels.get(g.date) || g.date)}</span>` : '';
      htmlParts.push(`<section class="time-group">
        <div class="time-group-header">
          <span class="time-group-clock">${fmtMin(g.startMin)} MYT</span>
          ${dayTag}
          <span class="time-group-count">${g.items.length} ${g.items.length === 1 ? 'session' : 'sessions'}</span>
        </div>
        <div class="cards-grid">
          ${g.items.map((s) => renderSessionCard(s, tokens, now, conflictsByKey)).join('')}
        </div>
      </section>`);
    }

    els.mainContent.innerHTML = htmlParts.join('');
  }

  function renderSessionCard(s, tokens, now, conflictsByKey) {
    const saveState = getSessionSaveState(s);
    const goingState = getSessionGoingState(s);
    const attendState = getSessionAttendState(s);
    const isHidden = state.hidden.has(s.id);
    const conflictList = conflictsByKey.get(`s:${s.id}`) || [];
    const hasConflict = conflictList.length > 0;

    const isLive = s.date === now.date && s.startMin <= now.minutes && s.endMin > now.minutes;
    const minsUntil = s.date === now.date ? s.startMin - now.minutes : -1;
    const isSoon = minsUntil > 0 && minsUntil <= 45;
    const endedAgo = getEndedMinutesAgo(s, now);
    const isRecentEnd = endedAgo >= 0 && endedAgo <= NOW_GRACE_MIN;
    const isPast = s.date < now.date || (s.date === now.date && s.endMin <= now.minutes);

    const hasPapers = s.presentations && s.presentations.length > 0;
    const matchingPapers = tokens.length && hasPapers
      ? s.presentations.filter((p) => tokens.every((t) => p._search.includes(t)))
      : [];
    const starredChildPapers = hasPapers
      ? s.presentations.filter((p) => (state.saved.has(`p:${s.id}::${p.id}`) || state.going.has(`p:${s.id}::${p.id}`)) && !(state.hideSkipped && state.skipped.has(`p:${s.id}::${p.id}`)))
      : [];
    const showInlinePapers = hasPapers && (state.expandedCards.has(s.id) || matchingPapers.length > 0 || starredChildPapers.length > 0);
    const papersToShow = state.expandedCards.has(s.id)
      ? s.presentations
      : (matchingPapers.length > 0 ? matchingPapers : starredChildPapers);

    const starClass = saveState.whole ? 'starred' : (saveState.childCount > 0 ? 'partial' : '');
    const starSymbol = saveState.whole ? '★' : (saveState.childCount > 0 ? '★' : '☆');
    const starTitle = saveState.whole
      ? 'Remove session from My Plan'
      : (saveState.childCount > 0 ? `${saveState.childCount} paper(s) starred — click to star whole session` : 'Add session to My Plan');

    const floorTag = shortFloor(s.floor);
    const presentersLine = (s.presenters || []).slice(0, 5).map((p) => p.name).join(', ')
      + ((s.presenters || []).length > 5 ? ` +${s.presenters.length - 5}` : '');
    const instLine = (s.institutions || []).slice(0, 4).join(' · ')
      + ((s.institutions || []).length > 4 ? ` +${s.institutions.length - 4}` : '');

    const isSkipped = isSessionEffectivelySkipped(s);
    const isHiddenInline = isHidden && !state.showHiddenOnly;
    const dimPast = isPast && !isRecentEnd && !isSkipped && !isHiddenInline && !state.showHiddenOnly;
    const sessNote = getNote(`s:${s.id}`).trim();
    const noteCount = getSessionNoteCount(s);

    let timeBadge = '';
    if (isLive) timeBadge = '<span class="live-badge">● LIVE</span>';
    else if (isSoon) timeBadge = `<span class="live-badge">IN ${minsUntil}M</span>`;
    else if (isRecentEnd) timeBadge = `<span class="recent-ended-badge">${endedAgo === 0 ? 'Just ended' : `Ended ${endedAgo}m ago`}</span>`;
    else if (isPast && !attendState.any && !isSkipped) timeBadge = '<span class="floor-pill">Ended</span>';

    return `<article class="session-card ${saveState.any && !isSkipped ? 'is-starred' : ''} ${attendState.any ? 'is-attended' : ''} ${isSkipped ? 'is-skipped' : ''} ${isHiddenInline ? 'is-hidden-inline' : ''} ${hasConflict ? 'has-conflict' : ''}" style="--cat-color: ${catColor(s.type)};${dimPast ? 'opacity:0.64;' : ''}" data-session-id="${escHtml(s.id)}">
      <div class="card-top">
        <div class="card-meta-badges">
          <span class="type-badge">${escHtml(s.type)}</span>
          ${isHiddenInline ? '<span class="hidden-pill">Hidden</span>' : ''}
          ${goingState.whole ? '<span class="going-badge">♥ Going</span>' : (goingState.childCount > 0 ? `<span class="going-badge">♥ ${goingState.childCount} Going</span>` : '')}
          ${s.isKeyEvent ? '<span class="key-badge">Key Event</span>' : ''}
          ${isSkipped ? '<span class="floor-pill">✕ Won\'t Go</span>' : ''}
          ${attendState.whole ? '<span class="live-badge">✓ Attended</span>' : (attendState.childCount > 0 ? `<span class="live-badge">✓ ${attendState.childCount} Attended</span>` : '')}
          ${noteCount > 0 ? `<span class="note-badge" title="Personal note saved">📝 ${noteCount > 1 ? `${noteCount} Notes` : 'Note'}</span>` : ''}
          ${timeBadge}
          ${hasConflict ? `<span class="conflict-badge" title="Overlaps with: ${escHtml(conflictList.join(', '))}">Conflict</span>` : ''}
        </div>
        <div class="card-actions">
          ${saveState.whole || isSkipped ? `<button class="skip-btn ${isSkipped ? 'skipped' : ''}" data-action="toggle-skipped" data-key="s:${escHtml(s.id)}" type="button" title="${isSkipped ? 'Undo Won\'t Go' : 'Won\'t go (keep starred to read later)'}" aria-label="Won't go">✕</button>` : ''}
          <button class="going-btn ${goingState.whole ? 'going' : ''}" data-action="toggle-going" data-key="s:${escHtml(s.id)}" type="button" title="${goingState.whole ? 'Remove from My Schedule (Going)' : 'Definitely going — add to My Schedule'}" aria-label="Going">${goingState.whole ? '♥' : '♡'}</button>
          <button class="attend-btn ${attendState.whole ? 'attended' : ''}" data-action="toggle-attended" data-key="s:${escHtml(s.id)}" type="button" title="${attendState.whole ? 'Unmark as attended' : 'Mark session as attended'}" aria-label="Mark attended">✓</button>
          <button class="star-btn ${starClass}" data-action="star-session" data-sid="${escHtml(s.id)}" type="button" title="${escHtml(starTitle)}" aria-label="${escHtml(starTitle)}">${starSymbol}</button>
        </div>
      </div>

      <h3 class="card-title" data-action="open-drawer" data-sid="${escHtml(s.id)}">${highlightText(s.title, tokens)}</h3>

      <div class="card-info-line">
        <span class="mono-time">${fmtMin(s.startMin)}–${fmtMin(s.endMin)} · ${fmtDuration(s.startMin, s.endMin)}</span>
        ${s.room ? `<span class="room-chip">${floorTag ? `<span class="floor-pill">${escHtml(floorTag)}</span>` : ''}<span>${highlightText(s.room.replace(/,\s*Level\s*\d+M?/i, ''), tokens)}</span></span>` : ''}
      </div>

      ${presentersLine ? `<div class="card-people">${highlightText(presentersLine, tokens)}</div>` : ''}
      ${instLine ? `<div class="card-insts">${highlightText(instLine, tokens)}</div>` : ''}
      ${!hasPapers && s.abstract ? `<div class="card-abstract-preview">${highlightText(s.abstract, tokens)}</div>` : ''}
      ${sessNote ? `<div class="card-note-preview" data-action="open-drawer" data-sid="${escHtml(s.id)}" title="Click to edit note">${escHtml(sessNote)}</div>` : ''}

      ${showInlinePapers ? `<div class="inline-papers">
        ${papersToShow.map((p) => {
          const pKey = `p:${s.id}::${p.id}`;
          const pStarred = state.saved.has(pKey);
          const pGoing = state.going.has(pKey);
          const pAttended = state.attended.has(pKey);
          const pSkipped = state.skipped.has(pKey);
          const pAuthors = (p.presenters || []).slice(0, 4).map((x) => x.name).join(', ') + ((p.presenters || []).length > 4 ? ' et al.' : '');
          const pInsts = (p.institutions || []).slice(0, 3).join(' · ');
          const isMatch = tokens.length > 0 && tokens.every((t) => p._search.includes(t));
          return `<div class="mini-paper ${isMatch ? 'is-match' : ''}" ${pSkipped ? 'style="opacity:0.58;border-style:dashed;"' : ''}>
            <div class="paper-card-bar">
              <div class="mini-paper-time">#${p.num} · ${fmtMin(p.startMin)}–${fmtMin(p.endMin)}${pGoing ? ' · <span style="color:var(--going)">♥ Going</span>' : ''}${pSkipped ? ' · ✕ Won\'t Go' : ''}</div>
              <div class="card-actions">
                ${pStarred || pSkipped ? `<button class="mini-skip-btn ${pSkipped ? 'skipped' : ''}" data-action="toggle-skipped" data-key="${escHtml(pKey)}" type="button" title="${pSkipped ? 'Undo Won\'t Go' : 'Won\'t go (keep starred)'}">✕</button>` : ''}
                <button class="mini-going-btn ${pGoing ? 'going' : ''}" data-action="toggle-going" data-key="${escHtml(pKey)}" type="button" title="${pGoing ? 'Remove from My Schedule' : 'Definitely going — add to My Schedule'}">${pGoing ? '♥' : '♡'}</button>
                <button class="mini-attend-btn ${pAttended ? 'attended' : ''}" data-action="toggle-attended" data-key="${escHtml(pKey)}" type="button" title="${pAttended ? 'Unmark attended' : 'Mark paper attended'}">✓</button>
                <button class="mini-star-btn ${pStarred ? 'starred' : ''}" data-action="star-paper" data-sid="${escHtml(s.id)}" data-pid="${escHtml(p.id)}" type="button" title="Star this individual paper">${pStarred ? '★' : '☆'}</button>
              </div>
            </div>
            <div class="paper-card-main">
              ${p.image ? `<img class="mini-paper-thumb" src="${escHtml(p.image)}" alt="" loading="lazy" />` : ''}
              <div class="mini-paper-body">
                <div class="mini-paper-title" data-action="open-drawer" data-sid="${escHtml(s.id)}" data-pid="${escHtml(p.id)}" ${pSkipped ? 'style="text-decoration:line-through;"' : ''}>${highlightText(p.title, tokens)}</div>
              </div>
            </div>
            ${pAuthors || pInsts ? `<div class="mini-paper-meta">${highlightText(pAuthors, tokens)}${pInsts ? ` · ${highlightText(pInsts, tokens)}` : ''}</div>` : ''}
          </div>`;
        }).join('')}
      </div>` : ''}

      <div class="card-footer">
        ${isFastForwardSession(s) ? (() => {
          const stats = getTechPaperStats();
          return `<button class="expand-papers-btn" data-action="open-drawer" data-sid="${escHtml(s.id)}" type="button" style="border-color:color-mix(in srgb, var(--accent) 45%, var(--border));color:var(--accent-ink);background:var(--accent-soft);">
            ⚡ Rapid-Star All ${stats.total} Tech Papers${stats.starred > 0 ? ` (${stats.starred} ★)` : ''}
          </button>`;
        })() : (hasPapers ? `<button class="expand-papers-btn" data-action="toggle-papers" data-sid="${escHtml(s.id)}" type="button">
          ${state.expandedCards.has(s.id) ? '▾ Hide' : '▸ Show'} ${s.presentations.length} ${s.presentations.length === 1 ? 'talk' : 'papers/talks'}
          ${saveState.childCount > 0 ? ` (${saveState.childCount} ★)` : ''}
        </button>` : `<span style="font-size:11.5px;color:var(--ink-3);">${s.topics.slice(0, 2).map(escHtml).join(' · ')}</span>`)}
        <div style="display:inline-flex;align-items:center;gap:4px;margin-left:auto;">
          <button class="details-link-btn" data-action="toggle-hidden" data-sid="${escHtml(s.id)}" type="button" style="margin-left:0;${isHidden ? 'color:var(--accent);font-weight:700;' : ''}" title="${isHidden ? 'Unhide session in Agenda & Timeline' : 'Hide session from Agenda & Timeline'}">${isHidden ? 'Unhide' : 'Hide'}</button>
          <button class="details-link-btn" data-action="open-drawer" data-sid="${escHtml(s.id)}" type="button" style="margin-left:0;">Details →</button>
        </div>
      </div>
    </article>`;
  }

  /* ------------------------------------------------------------------------
     Rendering: Parallel-Track Timeline Grid View
     ------------------------------------------------------------------------ */

  function getCanonicalTypeOrder(extraTypes = []) {
    const allTypes = [...new Set([...(state.data ? state.data.meta.types : []), ...extraTypes])].sort((a, b) => a.localeCompare(b));
    if (!state.typeOrder.length) return allTypes;
    const kept = state.typeOrder.filter((t) => allTypes.includes(t));
    const rest = allTypes.filter((t) => !kept.includes(t));
    return [...kept, ...rest];
  }

  function openTypeReorderDrawer() {
    state.drawerSessionId = null;

    // Count sessions per type on the currently active day (plus conference-wide total)
    const activeDay = state.day === 'all' ? null : state.day;
    const dayCounts = new Map();
    const totalCounts = new Map();
    for (const s of state.data.sessions) {
      totalCounts.set(s.type, (totalCounts.get(s.type) || 0) + 1);
      if (!activeDay || s.date === activeDay) {
        dayCounts.set(s.type, (dayCounts.get(s.type) || 0) + 1);
      }
    }

    const order = getCanonicalTypeOrder([...totalCounts.keys()]);
    const dayObj = activeDay ? state.data.meta.days.find((d) => d.date === activeDay) : null;
    const dayShort = dayObj ? dayObj.label : 'All Days';

    els.drawerBadges.innerHTML = `
      <span class="type-badge" style="--cat-color:var(--accent)">Timeline Layout</span>
      <span class="floor-pill">${order.length} Program Types</span>
    `;

    const buildRowsHtml = (list) => list.map((t) => {
      const todayN = dayCounts.get(t) || 0;
      const totN = totalCounts.get(t) || 0;
      const cntText = activeDay
        ? (todayN > 0 ? `${todayN} on ${dayShort}` : `0 today · ${totN} total`)
        : `${totN} total`;
      return `<div class="reorder-item ${activeDay && todayN === 0 ? 'is-empty-today' : ''}" data-type="${escHtml(t)}" style="--cat-color:${catColor(t)}">
        <div class="reorder-handle" title="Drag to reorder" aria-label="Drag ${escHtml(t)}">⋮⋮</div>
        <span class="reorder-dot" aria-hidden="true"></span>
        <span class="reorder-name">${escHtml(t)}</span>
        <span class="reorder-count">${escHtml(cntText)}</span>
        <button class="reorder-top-btn" data-pin-top="${escHtml(t)}" type="button" title="Send to top" aria-label="Move ${escHtml(t)} to top">⤒</button>
      </div>`;
    }).join('');

    els.drawerBody.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <h2 class="drawer-title" id="drawerTitle" style="margin:0;">Reorder Program Types</h2>
        <div style="display:flex;gap:8px;align-items:center;">
          <button class="secondary-btn" id="drawerResetOrderBtn" type="button" style="padding:6px 10px;font-size:12px;">↺ Reset A–Z</button>
          <button class="primary-btn" id="drawerDoneOrderBtn" type="button" style="padding:6px 12px;font-size:12px;">Done</button>
        </div>
      </div>
      <div style="font-size:12.5px;color:var(--ink-2);line-height:1.45;">
        Drag the <strong>⋮⋮</strong> handle to freely reorder rows on your Timeline (or tap <strong>⤒</strong> to jump a track straight to the top). Changes apply immediately and are saved across all days.
      </div>
      <div class="reorder-list" id="reorderTypeList">
        ${buildRowsHtml(order)}
      </div>
    `;

    const listEl = $('reorderTypeList');

    const commitOrderFromDom = () => {
      const nextOrder = [...listEl.querySelectorAll('.reorder-item')].map((el) => el.dataset.type);
      const sh = $('timelineShell');
      if (sh) state.timelinePreserveScroll = sh.scrollLeft;
      state.typeOrder = nextOrder;
      persistSaved();
      render();
    };

    $('drawerDoneOrderBtn').addEventListener('click', closeDrawer);
    $('drawerResetOrderBtn').addEventListener('click', () => {
      const sh = $('timelineShell');
      if (sh) state.timelinePreserveScroll = sh.scrollLeft;
      state.typeOrder = [];
      persistSaved();
      const alpha = getCanonicalTypeOrder([...totalCounts.keys()]);
      listEl.innerHTML = buildRowsHtml(alpha);
      render();
      showToast('Reset Program Type rows to A–Z');
    });

    listEl.addEventListener('click', (ev) => {
      const topBtn = ev.target.closest('[data-pin-top]');
      if (!topBtn) return;
      ev.stopPropagation();
      const row = topBtn.closest('.reorder-item');
      if (row && listEl.firstElementChild !== row) {
        listEl.insertBefore(row, listEl.firstElementChild);
        commitOrderFromDom();
        els.drawerBody.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });

    // Silky Pointer Events drag-and-drop (works seamlessly on mobile touch AND desktop mouse)
    let activeDrag = null;
    let scrollRaf = null;

    const swapAtClientY = (clientY) => {
      if (!activeDrag) return;
      const { item } = activeDrag;
      const siblings = [...listEl.querySelectorAll('.reorder-item')].filter((el) => el !== item);
      let insertBeforeEl = null;
      for (const sib of siblings) {
        const r = sib.getBoundingClientRect();
        if (clientY < r.top + r.height / 2) {
          insertBeforeEl = sib;
          break;
        }
      }
      if (insertBeforeEl) {
        if (item.nextSibling !== insertBeforeEl) listEl.insertBefore(item, insertBeforeEl);
      } else if (listEl.lastElementChild !== item) {
        listEl.appendChild(item);
      }
    };

    const stopAutoScroll = () => {
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = null;
      }
    };

    const autoScrollStep = () => {
      if (!activeDrag) {
        scrollRaf = null;
        return;
      }
      const bodyRect = els.drawerBody.getBoundingClientRect();
      const edge = 60;
      let delta = 0;
      if (activeDrag.clientY < bodyRect.top + edge) {
        delta = -Math.ceil(((bodyRect.top + edge - activeDrag.clientY) / edge) * 14);
      } else if (activeDrag.clientY > bodyRect.bottom - edge) {
        delta = Math.ceil(((activeDrag.clientY - (bodyRect.bottom - edge)) / edge) * 14);
      }
      if (delta !== 0) {
        els.drawerBody.scrollTop += delta;
        swapAtClientY(activeDrag.clientY);
      }
      scrollRaf = requestAnimationFrame(autoScrollStep);
    };

    const onTouchMovePrevent = (ev) => {
      if (activeDrag) ev.preventDefault();
    };

    const onPointerMove = (ev) => {
      if (!activeDrag || ev.pointerId !== activeDrag.pointerId) return;
      ev.preventDefault();
      activeDrag.clientY = ev.clientY;
      activeDrag.ghost.style.top = `${ev.clientY - activeDrag.offsetY}px`;
      swapAtClientY(ev.clientY);
    };

    const finishDrag = (ev) => {
      if (!activeDrag || (ev && ev.pointerId !== undefined && ev.pointerId !== activeDrag.pointerId)) return;
      stopAutoScroll();
      const { pointerId } = activeDrag;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      window.removeEventListener('touchmove', onTouchMovePrevent);
      try { listEl.releasePointerCapture(pointerId); } catch (_) {}
      document.querySelectorAll('.reorder-ghost').forEach((g) => g.remove());
      listEl.querySelectorAll('.is-drag-placeholder').forEach((el) => el.classList.remove('is-drag-placeholder'));
      activeDrag = null;
      commitOrderFromDom();
    };

    listEl.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      if (ev.target.closest('[data-pin-top]')) return;
      const handle = ev.target.closest('.reorder-handle');
      const item = ev.target.closest('.reorder-item');
      if (!item) return;
      // On touch, require grabbing the ⋮⋮ handle so vertical scrolling outside the handle stays natural;
      // on mouse, dragging from anywhere on the row works immediately.
      if (ev.pointerType !== 'mouse' && !handle) return;

      if (activeDrag) finishDrag();

      ev.preventDefault();
      const rect = item.getBoundingClientRect();
      const ghost = item.cloneNode(true);
      ghost.classList.add('reorder-ghost');
      ghost.style.left = `${rect.left}px`;
      ghost.style.top = `${rect.top}px`;
      ghost.style.width = `${rect.width}px`;
      document.body.appendChild(ghost);

      item.classList.add('is-drag-placeholder');
      // Capture on static listEl (NOT handle/item, because moving item via insertBefore breaks capture in Chrome!)
      try { listEl.setPointerCapture(ev.pointerId); } catch (_) {}

      activeDrag = {
        item,
        ghost,
        pointerId: ev.pointerId,
        offsetY: ev.clientY - rect.top,
        clientY: ev.clientY,
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
      window.addEventListener('touchmove', onTouchMovePrevent, { passive: false });
      scrollRaf = requestAnimationFrame(autoScrollStep);
    });

    els.drawerBackdrop.classList.add('open');
    els.detailDrawer.classList.add('open');
    document.body.style.overflow = 'hidden';
    els.drawerBody.scrollTop = 0;
  }

  function renderTimelineView(sessions) {
    const prevScrollOverride = state.timelinePreserveScroll;
    state.timelinePreserveScroll = null;

    // Timeline works best for a single day — if 'all' is selected, pick today or Tue Dec 1
    let activeDay = state.day;
    if (activeDay === 'all') {
      const now = getMytNow();
      const validDays = state.data.meta.days.map((d) => d.date);
      activeDay = validDays.includes(now.date) ? now.date : '2026-12-01';
      state.day = activeDay;
      renderDayStrip();
      sessions = getFilteredSessions().sessions;
    }

    // Snapshot current Timeline scroll position before DOM rebuild (if staying on the same day)
    const prevShell = $('timelineShell');
    const prevSnap = prevShell && prevShell.dataset.day === activeDay
      ? {
          scrollLeft: prevShell.scrollLeft,
          scrollTop: prevShell.scrollTop,
          clientWidth: prevShell.clientWidth,
          minStart: Number(prevShell.dataset.minStart),
          pxPerHour: Number(prevShell.dataset.pxPerHour),
        }
      : null;

    if (!sessions.length) {
      els.mainContent.innerHTML = `<div class="empty-state">
        <h3>No timed sessions for this view</h3>
        <p>Try picking another conference day or clearing filters.</p>
        <button class="secondary-btn" id="emptyResetBtn" type="button">Reset Filters</button>
      </div>`;
      const btn = $('emptyResetBtn');
      if (btn) btn.addEventListener('click', resetAllFilters);
      return;
    }

    const startHour = Math.max(7, Math.floor(Math.min(...sessions.map((s) => s.startMin)) / 60));
    const endHour = Math.min(23, Math.ceil(Math.max(...sessions.map((s) => s.endMin)) / 60));
    const totalHours = Math.max(4, endHour - startHour);
    const pxPerHour = state.timelineZoom;
    const trackWidth = totalHours * pxPerHour;
    const minStart = startHour * 60;

    // Group into lanes by Room or Type
    const laneMap = new Map();
    for (const s of sessions) {
      const key = state.timelineGroup === 'room' ? (s.room || 'Unassigned Venue') : s.type;
      if (!laneMap.has(key)) {
        laneMap.set(key, {
          name: key,
          sub: state.timelineGroup === 'room' ? s.floor : '',
          floorSort: state.data.meta.floors.indexOf(s.floor),
          items: [],
        });
      }
      laneMap.get(key).items.push(s);
    }

    const isTypeMode = state.timelineGroup === 'type';
    const typeRank = isTypeMode && state.typeOrder.length
      ? new Map(state.typeOrder.map((t, idx) => [t, idx]))
      : null;

    const lanes = [...laneMap.values()].sort((a, b) => {
      if (state.timelineGroup === 'room') {
        const fa = a.floorSort === -1 ? 99 : a.floorSort;
        const fb = b.floorSort === -1 ? 99 : b.floorSort;
        if (fa !== fb) return fa - fb;
      } else if (typeRank) {
        const ra = typeRank.has(a.name) ? typeRank.get(a.name) : 9999;
        const rb = typeRank.has(b.name) ? typeRank.get(b.name) : 9999;
        if (ra !== rb) return ra - rb;
      }
      return a.name.localeCompare(b.name);
    });

    // Pack overlapping sessions inside a single lane into sub-rows
    const packedLanes = lanes.map((lane) => {
      const rows = [];
      const sorted = [...lane.items].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
      for (const item of sorted) {
        let placed = false;
        for (const r of rows) {
          if (r[r.length - 1].endMin <= item.startMin) {
            r.push(item);
            placed = true;
            break;
          }
        }
        if (!placed) rows.push([item]);
      }
      return { ...lane, rows };
    });

    const now = getMytNow();
    const showNowLine = activeDay === now.date && now.minutes >= minStart && now.minutes <= endHour * 60;
    const nowLeftPx = ((now.minutes - minStart) / 60) * pxPerHour;

    const hourHeaders = [];
    for (let h = startHour; h < endHour; h++) {
      const left = (h - startHour) * pxPerHour;
      hourHeaders.push(`<div class="tl-hour-label" style="left:${left}px;width:${pxPerHour}px">${String(h).padStart(2, '0')}:00</div>`);
    }

    const laneHtml = packedLanes.map((lane) => {
      const hasSubInLane = lane.items.some((s) => s.presentations && s.presentations.length > 0);
      const rowH = hasSubInLane ? 84 : 62;
      const laneHeight = Math.max(rowH + 6, lane.rows.length * rowH + 8);
      const blocks = [];
      lane.rows.forEach((row, rIdx) => {
        row.forEach((s) => {
          const left = ((s.startMin - minStart) / 60) * pxPerHour;
          const width = Math.max(44, ((s.endMin - s.startMin) / 60) * pxPerHour - 3);
          const top = 6 + rIdx * rowH;
          const saveState = getSessionSaveState(s);
          const goingState = getSessionGoingState(s);
          const attendState = getSessionAttendState(s);
          const sessSkipped = isSessionEffectivelySkipped(s);
          const sessHidden = state.hidden.has(s.id);
          const hasSub = s.presentations && s.presentations.length > 0;
          const pCnt = hasSub ? ` · ${s.presentations.length} talks` : '';
          const prefix = `${sessHidden ? '⊘ ' : ''}${sessSkipped ? '✕ ' : ''}${attendState.any ? '✓ ' : ''}${goingState.any ? '<span class="tl-going-pip">♥</span>' : ''}${saveState.any ? '<span class="tl-star-pip">★</span>' : ''}`;

          let subHtml = '';
          if (hasSub) {
            const sessDur = Math.max(1, s.endMin - s.startMin);
            const n = s.presentations.length;
            const distinctTimes = new Set(s.presentations.map((p) => `${p.startMin}-${p.endMin}`)).size > 1;
            const showTitles = pxPerHour >= 220;
            const segs = s.presentations.map((p, idx) => {
              let lPct;
              let wPct;
              if (distinctTimes) {
                const relStart = Math.max(0, Math.min(sessDur, p.startMin - s.startMin));
                const relEnd = Math.max(relStart + 1, Math.min(sessDur, p.endMin - s.startMin));
                lPct = (relStart / sessDur) * 100;
                wPct = ((relEnd - relStart) / sessDur) * 100;
              } else {
                lPct = (idx / n) * 100;
                wPct = (1 / n) * 100;
              }
              const pKey = `p:${s.id}::${p.id}`;
              const pStarred = state.saved.has(pKey);
              const pGoing = state.going.has(pKey);
              const pAttended = state.attended.has(pKey);
              const pSkipped = state.skipped.has(pKey);
              const segCls = pSkipped
                ? 'is-skipped'
                : `${pStarred || pGoing ? 'is-starred' : ''} ${pAttended ? 'is-attended' : ''}`.trim();
              const segPrefix = `${pSkipped ? '✕' : (pAttended ? '✓' : '')}${pGoing && !pSkipped ? '<span class="tl-going-pip">♥</span>' : ''}${pStarred && !pSkipped && !pGoing ? '<span class="tl-sub-star">★</span>' : ''}#${p.num}`;
              const tip = `#${p.num} · ${fmtMin(p.startMin)}–${fmtMin(p.endMin)} · ${p.title}${pGoing ? ' (♥ Going)' : ''}${pSkipped ? " (Won't Go)" : ''}`;
              return `<div class="tl-subtalk ${segCls}" style="left:${lPct.toFixed(2)}%;width:calc(${wPct.toFixed(2)}% - 2px);" data-action="open-drawer" data-sid="${escHtml(s.id)}" data-pid="${escHtml(p.id)}" title="${escHtml(tip)}">
                <span>${segPrefix}</span>${showTitles ? `<span class="tl-subtalk-label">${escHtml(p.title)}</span>` : ''}
              </div>`;
            }).join('');
            subHtml = `<div class="tl-subtrack">${segs}</div>`;
          }

          blocks.push(`<div class="tl-block ${hasSub ? 'has-subtalks' : ''} ${saveState.any && !sessSkipped && !sessHidden ? 'is-starred' : ''} ${goingState.any && !sessSkipped && !sessHidden ? 'is-going' : ''} ${sessSkipped ? 'is-skipped' : ''} ${sessHidden ? 'is-hidden-inline' : ''}" style="left:${left}px;width:${width}px;top:${top}px;--cat-color:${catColor(s.type)}" data-action="open-drawer" data-sid="${escHtml(s.id)}" title="${escHtml(s.title)} (${fmtMin(s.startMin)}–${fmtMin(s.endMin)})${goingState.any ? ' · ♥ Going' : ''}${sessHidden ? ' · Hidden' : ''}">
            <div>
              <div class="tl-block-title">${prefix}${escHtml(s.title)}</div>
              <div class="tl-block-sub">${fmtMin(s.startMin)}–${fmtMin(s.endMin)} · ${escHtml(s.type)}${pCnt}</div>
            </div>
            ${subHtml}
          </div>`);
        });
      });

      const cleanName = state.timelineGroup === 'room' ? lane.name.replace(/,\s*Level\s*\d+M?/i, '') : lane.name;
      return `<div class="tl-lane" style="height:${laneHeight}px">
        <div class="tl-lane-label ${isTypeMode ? 'is-type-lane' : ''}" ${isTypeMode ? `style="--cat-color:${catColor(lane.name)}"` : ''}>
          <div class="tl-lane-name">${escHtml(cleanName)}</div>
          <div class="tl-lane-sub">${escHtml(lane.sub || `${lane.items.length} ${lane.items.length === 1 ? 'session' : 'sessions'}`)}</div>
        </div>
        <div class="tl-lane-track" style="width:${trackWidth}px;min-width:${trackWidth}px;--px-per-hour:${pxPerHour}px">
          ${blocks.join('')}
          ${showNowLine ? `<div class="tl-now-line" style="left:${nowLeftPx}px"></div>` : ''}
        </div>
      </div>`;
    }).join('');

    els.mainContent.innerHTML = `
      <div class="timeline-toolbar">
        <div class="timeline-toolbar-group">
          <strong>Group rows by:</strong>
          <button class="qchip ${state.timelineGroup === 'room' ? 'active' : ''}" id="tlGroupRoom" type="button">KLCC Room / Floor</button>
          <button class="qchip ${state.timelineGroup === 'type' ? 'active' : ''}" id="tlGroupType" type="button">Program Type</button>
          ${isTypeMode ? `<button class="qchip ${state.typeOrder.length > 0 ? 'active' : ''}" id="tlReorderTypesBtn" type="button" title="Open menu to drag & reorder Program Type rows">⇅ Reorder Rows</button>` : ''}
        </div>
        <div class="timeline-toolbar-group">
          <span>Zoom:</span>
          <button class="qchip ${state.timelineZoom === 110 ? 'active' : ''}" data-zoom="110" type="button">Compact</button>
          <button class="qchip ${state.timelineZoom === 150 ? 'active' : ''}" data-zoom="150" type="button">Standard</button>
          <button class="qchip ${state.timelineZoom === 220 ? 'active' : ''}" data-zoom="220" type="button">Wide</button>
          <button class="qchip ${state.timelineZoom === 340 ? 'active' : ''}" data-zoom="340" type="button">XL</button>
          ${showNowLine ? '<button class="qchip live-chip active" id="tlJumpNow" type="button">Jump to NOW</button>' : ''}
        </div>
      </div>
      <div class="timeline-shell" id="timelineShell" data-day="${escHtml(activeDay)}" data-min-start="${minStart}" data-px-per-hour="${pxPerHour}">
        <div class="timeline-inner">
          <div class="tl-header-row">
            <div class="tl-corner">${state.timelineGroup === 'room' ? 'Room / Floor' : 'Program Track'}</div>
            <div class="tl-axis" style="width:${trackWidth}px;min-width:${trackWidth}px">${hourHeaders.join('')}</div>
          </div>
          ${laneHtml}
        </div>
      </div>`;

    $('tlGroupRoom').addEventListener('click', () => {
      state.timelineGroup = 'room';
      persistSaved();
      render();
    });
    $('tlGroupType').addEventListener('click', () => {
      state.timelineGroup = 'type';
      persistSaved();
      render();
    });
    const reorderBtn = $('tlReorderTypesBtn');
    if (reorderBtn) {
      reorderBtn.addEventListener('click', openTypeReorderDrawer);
    }
    els.mainContent.querySelectorAll('[data-zoom]').forEach((b) => {
      b.addEventListener('click', () => { state.timelineZoom = Number(b.dataset.zoom); render(); });
    });

    const shell = $('timelineShell');
    if (shell) {
      if (showNowLine) {
        const scrollNow = () => {
          const curNow = getMytNow();
          const curPx = ((curNow.minutes - minStart) / 60) * pxPerHour;
          shell.querySelectorAll('.tl-now-line').forEach((ln) => { ln.style.left = `${curPx}px`; });
          shell.scrollTo({ left: Math.max(0, curPx - 140), behavior: 'smooth' });
        };
        const jumpBtn = $('tlJumpNow');
        if (jumpBtn) jumpBtn.addEventListener('click', scrollNow);
      }
      if (prevSnap) {
        let targetLeft = prevSnap.scrollLeft;
        if (Number.isFinite(prevSnap.minStart) && Number.isFinite(prevSnap.pxPerHour) && prevSnap.pxPerHour > 0) {
          if (prevSnap.pxPerHour === pxPerHour) {
            targetLeft = Math.max(0, prevSnap.scrollLeft - ((minStart - prevSnap.minStart) / 60) * pxPerHour);
          } else {
            const centerMin = prevSnap.minStart + ((prevSnap.scrollLeft + prevSnap.clientWidth / 2) / prevSnap.pxPerHour) * 60;
            targetLeft = Math.max(0, ((centerMin - minStart) / 60) * pxPerHour - shell.clientWidth / 2);
          }
        }
        shell.scrollLeft = targetLeft;
        shell.scrollTop = prevSnap.scrollTop;
      } else if (prevScrollOverride !== null) {
        shell.scrollLeft = prevScrollOverride;
      } else if (showNowLine) {
        shell.scrollLeft = Math.max(0, nowLeftPx - 140);
      }
    }
  }

  /* ------------------------------------------------------------------------
     Rendering: My Schedule View (with Conflicts + .ics Import/Export + Backup Link)
     ------------------------------------------------------------------------ */

  function renderMyScheduleView() {
    const now = getMytNow();
    const isUpcoming = (e) => !state.skipped.has(e.key) && (e.date > now.date || (e.date === now.date && (e.endMin + NOW_GRACE_MIN) >= now.minutes));
    const entries = getMyPlanEntries();
    const goingEntries = getGoingEntries();
    const attendedEntries = getAttendedEntries();
    const notedEntries = getNotedEntries();
    const goingTotal = goingEntries.length;
    const upcomingTotal = entries.filter(isUpcoming).length;
    const skippedTotal = entries.filter((e) => state.skipped.has(e.key)).length;
    const unsyncedTotal = entries.filter((e) => !state.synced.has(e.key)).length;
    const syncedTotal = entries.length - unsyncedTotal;
    const attendedTotal = attendedEntries.length;
    const notedTotal = notedEntries.length;
    const hasAnyData = entries.length > 0 || attendedTotal > 0 || goingTotal > 0 || state.hidden.size > 0 || notedTotal > 0;

    const baseEntries = state.myFilter === 'attended'
      ? attendedEntries
      : (state.myFilter === 'going'
        ? goingEntries
        : (state.myFilter === 'noted' ? notedEntries : entries));
    const dayFiltered = state.day === 'all' ? baseEntries : baseEntries.filter((e) => e.date === state.day);
    const filtered = dayFiltered.filter((e) => {
      if (state.myFilter === 'upcoming') return isUpcoming(e);
      if (state.myFilter === 'skipped') return state.skipped.has(e.key);
      if (state.myFilter === 'unsynced') return !state.synced.has(e.key);
      if (state.myFilter === 'synced') return state.synced.has(e.key);
      return true;
    });
    const conflictsByKey = computeConflicts(entries);
    const dayLabels = new Map(state.data.meta.days.map((d) => [d.date, d.full]));

    const toolbar = `
      <div class="my-toolbar">
        <div class="my-toolbar-info">
          <h2>My SIGGRAPH Asia Plan</h2>
          <p><strong>${entries.length}</strong> saved · <strong>${goingTotal}</strong> going ♥ · <strong>${attendedTotal}</strong> attended${notedTotal ? ` · <strong>${notedTotal}</strong> noted 📝` : ''}${skippedTotal ? ` · <strong>${skippedTotal}</strong> won't go` : ''}${upcomingTotal ? ` · <strong>${upcomingTotal}</strong> upcoming` : ''}.</p>
        </div>
        <div class="my-actions">
          <button class="primary-btn" id="downloadJourneyBtn" type="button" ${hasAnyData ? '' : 'disabled'} title="Download complete SIGGRAPH journey (attended, starred-missed, notes & full state backup) as JSON">↓ Download Journey (.json)</button>
          <button class="secondary-btn" id="importJsonBtn" type="button" title="Restore full state (stars, going, attended, hidden, notes) from an exported Journey JSON">↑ Import Journey (.json)</button>
          <button class="secondary-btn" id="copyBackupBtn" type="button" ${hasAnyData ? '' : 'disabled'} title="Copy full-state backup link (stars, going, attended, won't go, hidden, notes & row order)">⧉ Copy Backup Link</button>
          ${(attendedTotal > 0 || skippedTotal > 0) ? `<button class="secondary-btn" id="copyRecapBtn" type="button">📋 Copy Recap (.md)</button>` : ''}
          <button class="secondary-btn" id="exportIcsBtn" type="button" ${entries.length ? '' : 'disabled'}>↓ Export .ics</button>
          <button class="secondary-btn" id="importIcsBtn" type="button">↑ Import Linklings .ics</button>
          <a class="secondary-btn" href="https://sa2026.conference-schedule.org/my-schedule/" target="_blank" rel="noopener" style="text-decoration:none;">Linklings My Schedule ↗</a>
          ${entries.length ? '<button class="text-btn" id="clearPlanBtn" type="button">Clear All</button>' : ''}
        </div>
      </div>
      ${(entries.length || attendedTotal || goingTotal || notedTotal) ? `<div class="quick-chips" style="margin-bottom:14px;">
        <button class="qchip live-chip ${state.myFilter === 'attended' ? 'active' : ''}" data-my-filter="attended" type="button">✓ Attended (${attendedTotal})</button>
        <button class="qchip ${state.myFilter === 'going' ? 'active' : ''}" data-my-filter="going" type="button">♥ Going (${goingTotal})</button>
        <button class="qchip ${state.myFilter === 'all' ? 'active' : ''}" data-my-filter="all" type="button">All Saved (${entries.length})</button>
        <button class="qchip ${state.myFilter === 'noted' ? 'active' : ''}" data-my-filter="noted" type="button">📝 Noted (${notedTotal})</button>
        <button class="qchip ${state.myFilter === 'skipped' ? 'active' : ''}" data-my-filter="skipped" type="button">✕ Won't Go (${skippedTotal})</button>
        <button class="qchip live-chip ${state.myFilter === 'upcoming' ? 'active' : ''}" data-my-filter="upcoming" type="button"><span class="live-dot"></span>Upcoming (${upcomingTotal})</button>
        <button class="qchip ${state.myFilter === 'unsynced' ? 'active' : ''}" data-my-filter="unsynced" type="button">New · Not in Linklings (${unsyncedTotal})</button>
        <button class="qchip ${state.myFilter === 'synced' ? 'active' : ''}" data-my-filter="synced" type="button">✓ In Linklings (${syncedTotal})</button>
        ${unsyncedTotal > 0 ? `<button class="qchip" id="markAllSyncedBtn" type="button" title="Mark all currently saved items as already in Linklings">✓ Mark All Synced</button>` : ''}
      </div>` : ''}`;

    const conflictBanner = state.myFilter !== 'attended' && state.myFilter !== 'skipped' && state.myFilter !== 'noted' && conflictsByKey.size > 0
      ? `<div class="conflict-banner"><span aria-hidden="true">⚠</span><span>You have <strong>${conflictsByKey.size}</strong> overlapping planned items — tap <strong>♥</strong> on the ones you're 100% going to (they'll appear on your <strong>My Schedule</strong> calendar), or <strong>✕</strong> on any you'll skip.</span></div>`
      : '';

    let bodyHtml = '';
    if (!entries.length && !attendedTotal && !goingTotal && !notedTotal) {
      bodyHtml = `<div class="empty-state">
        <h3>Your plan is empty</h3>
        <p>Tap <strong>☆</strong> to bookmark interesting sessions, import a <strong>Journey (.json)</strong> backup from another device, or import your Linklings <code>.ics</code> right here!</p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button class="primary-btn" id="emptyImportJsonBtn" type="button">↑ Import Journey (.json)</button>
          <button class="secondary-btn" id="emptyImportBtn" type="button">↑ Import Linklings .ics</button>
          <a class="secondary-btn" href="https://sa2026.conference-schedule.org/my-schedule/" target="_blank" rel="noopener" style="text-decoration:none;">Open Linklings My Schedule ↗</a>
          <button class="secondary-btn" id="emptyBrowseBtn" type="button">Browse Schedule</button>
        </div>
      </div>`;
    } else if (!filtered.length) {
      bodyHtml = `<div class="empty-state">
        <h3>${state.myFilter === 'going' ? 'No "♥ Going" items on this day yet' : (state.myFilter === 'upcoming' ? 'Nothing left ahead on this day' : (state.myFilter === 'skipped' ? 'No "Won\'t Go" items yet' : (state.myFilter === 'attended' ? 'No attended sessions yet' : (state.myFilter === 'noted' ? 'No personal notes on this day yet' : (state.myFilter === 'unsynced' ? 'All caught up!' : 'Nothing matching this filter on this day')))))}</h3>
        <p>${state.myFilter === 'going'
          ? (goingTotal === 0 ? 'Tap the <strong>♡</strong> heart on any session or paper you\'re 100% going to — it will populate your vertical Google Calendar view in <strong>My Schedule</strong>.' : `You have ${goingTotal} confirmed ♥ Going item${goingTotal === 1 ? '' : 's'} on other days.`)
          : (state.myFilter === 'upcoming'
            ? (upcomingTotal === 0 ? 'All your planned sessions have finished.' : `You have ${upcomingTotal} upcoming starred item${upcomingTotal === 1 ? '' : 's'} across the conference.`)
            : (state.myFilter === 'skipped'
              ? (skippedTotal === 0 ? 'Tap <strong>✕</strong> on any starred talk you can\'t attend to clear its conflict while keeping it bookmarked here to read or watch later.' : `You have ${skippedTotal} skipped item${skippedTotal === 1 ? '' : 's'} on other days.`)
              : (state.myFilter === 'attended'
                ? (attendedTotal === 0 ? 'Tap the <strong>✓</strong> button on any session or paper you go to and it will appear here.' : `You have ${attendedTotal} attended item${attendedTotal === 1 ? '' : 's'} on other days.`)
                : (state.myFilter === 'noted'
                  ? (notedTotal === 0 ? 'Open any session or paper drawer and jot down quick takeaways, ideas, or follow-ups — they auto-save and export cleanly into your Journey JSON.' : `You have ${notedTotal} noted item${notedTotal === 1 ? '' : 's'} on other days.`)
                  : (state.myFilter === 'unsynced'
                    ? (unsyncedTotal === 0 ? 'Every saved item is marked synced with Linklings.' : `You have ${unsyncedTotal} new unsynced item${unsyncedTotal === 1 ? '' : 's'} on other days.`)
                    : `You have ${entries.length} starred item${entries.length === 1 ? '' : 's'} across all days.`)))))}</p>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          ${state.day !== 'all' ? '<button class="secondary-btn" id="showAllMyDaysBtn" type="button">Show All Days</button>' : ''}
          ${state.myFilter !== 'all' ? '<button class="secondary-btn" id="showAllMyFilterBtn" type="button">Show All Saved</button>' : ''}
        </div>
      </div>`;
    } else {
      // Group by day
      const byDay = new Map();
      for (const e of filtered) {
        if (!byDay.has(e.date)) byDay.set(e.date, []);
        byDay.get(e.date).push(e);
      }

      const sections = [];
      for (const [date, list] of byDay.entries()) {
        sections.push(`<section class="time-group">
          <div class="time-group-header">
            <span class="time-group-clock">${escHtml(dayLabels.get(date) || date)}</span>
            <span class="time-group-count">${list.length} shown</span>
          </div>
          <div class="cards-grid">
            ${list.map((e) => {
              const conflicts = conflictsByKey.get(e.key) || [];
              const hasConf = conflicts.length > 0 && state.myFilter !== 'attended' && state.myFilter !== 'skipped' && state.myFilter !== 'noted';
              const isStarred = state.saved.has(e.key);
              const isGoing = state.going.has(e.key);
              const isSynced = state.synced.has(e.key);
              const isAttended = state.attended.has(e.key);
              const isSkipped = state.skipped.has(e.key);
              const itemNote = getNote(e.key).trim();
              const isLive = !isSkipped && e.date === now.date && e.startMin <= now.minutes && e.endMin > now.minutes;
              const minsUntil = e.date === now.date ? e.startMin - now.minutes : -1;
              const isSoon = !isSkipped && minsUntil > 0 && minsUntil <= 60;
              const endedAgo = getEndedMinutesAgo(e, now);
              const isRecentEnd = !isSkipped && endedAgo >= 0 && endedAgo <= NOW_GRACE_MIN;
              const isPast = e.date < now.date || (e.date === now.date && e.endMin <= now.minutes);
              const floorTag = shortFloor(e.floor);
              const subNote = e.kind === 'paper'
                ? `<div class="card-insts">Paper in: ${escHtml(e.session.title)}</div>`
                : (e.session.presentations.length ? `<div class="card-insts">Full session (${e.session.presentations.length} talks)</div>` : '');

              let myTimeBadge = '';
              if (isLive) myTimeBadge = '<span class="live-badge">● LIVE</span>';
              else if (isSoon) myTimeBadge = `<span class="live-badge">IN ${minsUntil}M</span>`;
              else if (isRecentEnd) myTimeBadge = `<span class="recent-ended-badge">${endedAgo === 0 ? 'Just ended' : `Ended ${endedAgo}m ago`}</span>`;
              else if (isPast && !isAttended && !isSkipped) myTimeBadge = '<span class="floor-pill">Ended</span>';

              return `<article class="session-card ${isStarred && !isSkipped ? 'is-starred' : ''} ${isAttended ? 'is-attended' : ''} ${isSkipped ? 'is-skipped' : ''} ${hasConf ? 'has-conflict' : ''}" style="--cat-color:${catColor(e.type)};${isPast && !isRecentEnd && !isSkipped && state.myFilter === 'all' ? 'opacity:0.68;' : ''}">
                <div class="card-top">
                  <div class="card-meta-badges">
                    <span class="type-badge">${escHtml(e.type)}</span>
                    ${isGoing ? '<span class="going-badge">♥ Going</span>' : ''}
                    ${e.kind === 'paper' ? '<span class="key-badge">Paper Pick</span>' : ''}
                    ${isSkipped ? '<span class="floor-pill">✕ Won\'t Go</span>' : ''}
                    ${myTimeBadge}
                    ${isAttended ? '<span class="live-badge">✓ Attended</span>' : ''}
                    ${itemNote ? '<span class="note-badge">📝 Note</span>' : ''}
                    ${isStarred ? (isSynced
                      ? '<span class="floor-pill" title="Imported from or marked synced with Linklings">✓ Linklings</span>'
                      : '<span class="key-badge" title="Starred in this app — not yet marked in Linklings">New in App</span>') : ''}
                    ${hasConf ? '<span class="conflict-badge">⚠ Overlap</span>' : ''}
                  </div>
                  <div class="card-actions">
                    <button class="skip-btn ${isSkipped ? 'skipped' : ''}" data-action="toggle-skipped" data-key="${escHtml(e.key)}" type="button" title="${isSkipped ? 'Undo Won\'t Go' : 'Won\'t go (keep starred to read later)'}">✕</button>
                    <button class="going-btn ${isGoing ? 'going' : ''}" data-action="toggle-going" data-key="${escHtml(e.key)}" type="button" title="${isGoing ? 'Remove from My Schedule (Going)' : 'Definitely going — add to My Schedule'}">${isGoing ? '♥' : '♡'}</button>
                    <button class="attend-btn ${isAttended ? 'attended' : ''}" data-action="toggle-attended" data-key="${escHtml(e.key)}" type="button" title="${isAttended ? 'Unmark attended' : 'Mark as attended'}">✓</button>
                    <button class="star-btn ${isStarred ? 'starred' : ''}" data-action="${e.kind === 'paper' ? 'star-paper' : 'star-session'}" data-sid="${escHtml(e.session.id)}" ${e.pres ? `data-pid="${escHtml(e.pres.id)}"` : ''} type="button" title="${isStarred ? 'Remove from My Plan' : 'Add to My Plan'}">${isStarred ? '★' : '☆'}</button>
                  </div>
                </div>
                <h3 class="card-title" data-action="open-drawer" data-sid="${escHtml(e.session.id)}" ${e.pres ? `data-pid="${escHtml(e.pres.id)}"` : ''}>${escHtml(e.title)}</h3>
                <div class="card-info-line">
                  <span class="mono-time">${fmtMin(e.startMin)}–${fmtMin(e.endMin)} · ${fmtDuration(e.startMin, e.endMin)}</span>
                  ${e.room ? `<span class="room-chip">${floorTag ? `<span class="floor-pill">${escHtml(floorTag)}</span>` : ''}<span>${escHtml(e.room.replace(/,\s*Level\s*\d+M?/i, ''))}</span></span>` : ''}
                </div>
                ${subNote}
                ${itemNote ? `<div class="card-note-preview" data-action="open-drawer" data-sid="${escHtml(e.session.id)}" ${e.pres ? `data-pid="${escHtml(e.pres.id)}"` : ''} title="Click to edit note">${escHtml(itemNote)}</div>` : ''}
                ${hasConf ? `<div style="font-size:12px;color:var(--conflict);font-weight:600;">Overlaps with: ${escHtml(conflicts.slice(0, 2).join('; '))}${conflicts.length > 2 ? ` +${conflicts.length - 2} more` : ''}</div>` : ''}
                <div class="card-footer">
                  <a class="expand-papers-btn" href="${escHtml(e.url)}" target="_blank" rel="noopener" style="text-decoration:none;">Open on Linklings ↗</a>
                  <div style="display:inline-flex;align-items:center;gap:4px;margin-left:auto;">
                    <button class="details-link-btn" data-action="open-drawer" data-sid="${escHtml(e.session.id)}" ${e.pres ? `data-pid="${escHtml(e.pres.id)}"` : ''} type="button" style="margin-left:0;">${itemNote ? '📝 Edit Note' : '📝 Add Note'}</button>
                    ${isStarred ? `<button class="details-link-btn" data-action="toggle-synced" data-key="${escHtml(e.key)}" type="button" style="margin-left:0;">${isSynced ? 'Mark Unsynced' : '✓ Mark Synced'}</button>` : ''}
                  </div>
                </div>
              </article>`;
            }).join('')}
          </div>
        </section>`);
      }
      bodyHtml = sections.join('');
    }

    els.mainContent.innerHTML = toolbar + conflictBanner + bodyHtml;

    els.mainContent.querySelectorAll('[data-my-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.myFilter = btn.dataset.myFilter;
        render();
      });
    });

    const markAllBtn = $('markAllSyncedBtn');
    if (markAllBtn) {
      markAllBtn.addEventListener('click', () => {
        entries.forEach((e) => state.synced.add(e.key));
        persistSaved();
        render();
        showToast(`Marked all ${entries.length} saved items as synced with Linklings ✓`);
      });
    }

    const dlJsonBtn = $('downloadJourneyBtn');
    if (dlJsonBtn) dlJsonBtn.addEventListener('click', downloadJourneyJson);
    const impJsonBtn = $('importJsonBtn');
    if (impJsonBtn) impJsonBtn.addEventListener('click', () => els.jsonFileInput.click());
    const emptyImpJson = $('emptyImportJsonBtn');
    if (emptyImpJson) emptyImpJson.addEventListener('click', () => els.jsonFileInput.click());

    const recapBtn = $('copyRecapBtn');
    if (recapBtn) recapBtn.addEventListener('click', copyAttendedRecap);

    const expBtn = $('exportIcsBtn');
    if (expBtn) expBtn.addEventListener('click', () => exportIcs(entries, 'sa2026-my-schedule.ics'));
    const impBtn = $('importIcsBtn');
    if (impBtn) impBtn.addEventListener('click', () => els.icsFileInput.click());
    const emptyImp = $('emptyImportBtn');
    if (emptyImp) emptyImp.addEventListener('click', () => els.icsFileInput.click());
    const emptyBrowse = $('emptyBrowseBtn');
    if (emptyBrowse) emptyBrowse.addEventListener('click', () => setView('list'));
    const showAllBtn = $('showAllMyDaysBtn');
    if (showAllBtn) showAllBtn.addEventListener('click', () => { state.day = 'all'; render(); });
    const showAllFilterBtn = $('showAllMyFilterBtn');
    if (showAllFilterBtn) showAllFilterBtn.addEventListener('click', () => { state.myFilter = 'all'; render(); });
    const copyBtn = $('copyBackupBtn');
    if (copyBtn) copyBtn.addEventListener('click', copyBackupLink);
    const clearBtn = $('clearPlanBtn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (confirm(`Remove all ${entries.length} items from My Plan?`)) {
          state.saved.clear();
          state.synced.clear();
          persistSaved();
          updateSavedIndicators();
          render();
          showToast('Cleared My Plan');
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     Rendering: Vertical Google Calendar Day View ("My Schedule" — ♥ Going)
     ------------------------------------------------------------------------ */

  function layoutGcalEvents(events) {
    const sorted = [...events].sort((a, b) => (a.startMin - b.startMin) || ((b.endMin - b.startMin) - (a.endMin - a.startMin)));
    const clusters = [];
    let cur = [];
    let clusterEnd = -1;
    for (const ev of sorted) {
      if (!cur.length || ev.startMin < clusterEnd) {
        cur.push(ev);
        clusterEnd = Math.max(clusterEnd, ev.endMin);
      } else {
        clusters.push(cur);
        cur = [ev];
        clusterEnd = ev.endMin;
      }
    }
    if (cur.length) clusters.push(cur);

    const laidOut = [];
    for (const cluster of clusters) {
      const colEnds = [];
      const placed = cluster.map((ev) => {
        let colIdx = colEnds.findIndex((endM) => endM <= ev.startMin);
        if (colIdx === -1) {
          colIdx = colEnds.length;
          colEnds.push(ev.endMin);
        } else {
          colEnds[colIdx] = ev.endMin;
        }
        return { ev, colIdx };
      });
      const colCount = Math.max(1, colEnds.length);
      for (const p of placed) {
        laidOut.push({ ...p, colCount });
      }
    }
    return laidOut;
  }

  function renderMyScheduleCalendarView() {
    const now = getMytNow();
    const validDays = state.data.meta.days.map((d) => d.date);
    const allSched = getMyScheduleEntries();

    // Vertical Google Calendar view always focuses on a single day
    let activeDay = state.day;
    if (!validDays.includes(activeDay)) {
      activeDay = validDays.includes(now.date) ? now.date : (allSched[0] ? allSched[0].date : '2026-12-01');
      state.day = activeDay;
      renderDayStrip();
    }

    const prevShell = $('gcalShell');
    const prevScrollTop = prevShell && prevShell.dataset.day === activeDay ? prevShell.scrollTop : null;

    const dayObj = state.data.meta.days.find((d) => d.date === activeDay);
    const dayItems = allSched.filter((e) => e.date === activeDay);
    const dayGoingCount = dayItems.filter((e) => state.going.has(e.key)).length;
    const dayAttendedCount = dayItems.filter((e) => state.attended.has(e.key)).length;
    const allDayItems = dayItems.filter((e) => (e.endMin - e.startMin) > 240);
    const timedItems = dayItems.filter((e) => (e.endMin - e.startMin) <= 240);

    // Starred (non-skipped) items on this day for the quick lock-in picker
    const dayStarred = getMyPlanEntries().filter((e) => e.date === activeDay && !state.skipped.has(e.key));

    const PX_PER_HOUR = 108;
    const minTimedStart = timedItems.length ? Math.min(...timedItems.map((e) => e.startMin)) : 9 * 60;
    const maxTimedEnd = timedItems.length ? Math.max(...timedItems.map((e) => e.endMin)) : 19 * 60;
    const startHour = Math.max(7, Math.min(8, Math.floor(minTimedStart / 60)));
    const endHour = Math.min(23, Math.max(20, Math.ceil(maxTimedEnd / 60)));
    const totalHours = Math.max(8, endHour - startHour);
    const minStart = startHour * 60;
    const gridHeight = totalHours * PX_PER_HOUR;

    const showNowLine = activeDay === now.date && now.minutes >= minStart && now.minutes <= endHour * 60;
    const nowTopPx = ((now.minutes - minStart) / 60) * PX_PER_HOUR;

    const subBits = [`<strong>${dayItems.length}</strong> on this day`];
    if (dayGoingCount) subBits.push(`<strong>${dayGoingCount}</strong> going ♥`);
    if (dayAttendedCount) subBits.push(`<strong>${dayAttendedCount}</strong> attended ✓`);
    subBits.push(`<strong>${allSched.length}</strong> total`);

    const toolbarHtml = `
      <div class="gcal-toolbar">
        <div>
          <h2>${escHtml(dayObj ? dayObj.full : activeDay)}</h2>
          <p>${subBits.join(' · ')}.</p>
        </div>
        <div class="gcal-actions">
          ${showNowLine ? '<button class="qchip live-chip active" id="gcalJumpNowBtn" type="button">● Jump to NOW</button>' : ''}
          <button class="primary-btn" id="gcalExportIcsBtn" type="button" ${allSched.length ? '' : 'disabled'}>↓ Export .ics</button>
        </div>
      </div>`;

    const allDayHtml = allDayItems.length
      ? `<div class="gcal-allday">
          <span class="gcal-allday-label">All day</span>
          ${allDayItems.map((e) => `<button class="gcal-allday-chip" style="--cat-color:${catColor(e.type)}" data-action="open-drawer" data-sid="${escHtml(e.session.id)}" ${e.pres ? `data-pid="${escHtml(e.pres.id)}"` : ''} type="button">
            <span>${state.attended.has(e.key) ? '✓ ' : ''}${escHtml(e.title)}</span>
          </button>`).join('')}
        </div>`
      : '';

    let calendarHtml = '';
    if (!dayItems.length) {
      calendarHtml = `<div class="empty-state" style="padding:32px 18px;">
        <h3>Nothing on your schedule for ${escHtml(dayObj ? dayObj.label : activeDay)}</h3>
        <p>Tap <strong>♡</strong> on sessions you're 100% going to (or <strong>✓</strong> on ones you've attended) — they'll appear here on your vertical day calendar with rooms, times, and a live NOW line.</p>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
          <button class="primary-btn" id="gcalGoTimelineBtn" type="button">Open Timeline</button>
          <button class="secondary-btn" id="gcalGoPlanBtn" type="button">Pick from My Plan</button>
        </div>
      </div>`;
    } else {
      const hourRows = [];
      for (let h = startHour; h < endHour; h++) {
        hourRows.push(`<div class="gcal-hour-row" style="height:${PX_PER_HOUR}px">
          <div class="gcal-time-label">${String(h).padStart(2, '0')}:00</div>
        </div>`);
      }

      const laidOut = layoutGcalEvents(timedItems);
      const eventsHtml = laidOut.map(({ ev, colIdx, colCount }) => {
        const durMin = Math.max(10, ev.endMin - ev.startMin);
        const topPx = ((ev.startMin - minStart) / 60) * PX_PER_HOUR;
        const heightPx = Math.max(19, (durMin / 60) * PX_PER_HOUR - 2);
        const leftPct = (colIdx / colCount) * 100;
        const widthPct = 100 / colCount;
        const isCompact = heightPx < 46;
        const isMedium = heightPx >= 46 && heightPx < 78;

        const isAttended = state.attended.has(ev.key);
        const isLive = ev.date === now.date && ev.startMin <= now.minutes && ev.endMin > now.minutes;
        const endedAgo = getEndedMinutesAgo(ev, now);
        const isRecentEnd = endedAgo >= 0 && endedAgo <= NOW_GRACE_MIN;
        const isPast = (ev.date < now.date || (ev.date === now.date && ev.endMin <= now.minutes)) && !isRecentEnd;
        const floorTag = shortFloor(ev.floor);
        const shortRoom = (ev.room || '').replace(/,\s*Level\s*\d+M?/i, '');
        const roomPillText = shortRoomBadge(ev.room, ev.floor);

        const statusTag = isLive
          ? '<span class="live-badge" style="padding:0 5px;font-size:9.5px;">● LIVE</span>'
          : (isRecentEnd
            ? `<span class="recent-ended-badge" style="padding:0 5px;font-size:9.5px;">${endedAgo === 0 ? 'Just ended' : `-${endedAgo}m`}</span>`
            : (isAttended ? `<span class="live-badge" style="padding:0 5px;font-size:9.5px;">${isCompact ? '✓' : '✓ Attended'}</span>` : ''));

        if (isCompact) {
          return `<div class="gcal-event is-compact ${isPast ? 'is-past' : ''}" style="top:${topPx.toFixed(1)}px;height:${heightPx.toFixed(1)}px;left:${leftPct.toFixed(2)}%;width:calc(${widthPct.toFixed(2)}% - 4px);--cat-color:${catColor(ev.type)}" data-action="open-drawer" data-sid="${escHtml(ev.session.id)}" ${ev.pres ? `data-pid="${escHtml(ev.pres.id)}"` : ''} title="${escHtml(ev.title)} (${fmtMin(ev.startMin)}–${fmtMin(ev.endMin)}${shortRoom ? ` · ${shortRoom}` : ''})">
            <span class="gcal-event-time">${fmtMin(ev.startMin)}</span>
            <span class="gcal-event-title">${escHtml(ev.title)}</span>
            ${roomPillText ? `<span class="gcal-room-pill">${escHtml(roomPillText)}</span>` : ''}
            ${statusTag}
          </div>`;
        }

        return `<div class="gcal-event ${isPast ? 'is-past' : ''}" style="top:${topPx.toFixed(1)}px;height:${heightPx.toFixed(1)}px;left:${leftPct.toFixed(2)}%;width:calc(${widthPct.toFixed(2)}% - 4px);--cat-color:${catColor(ev.type)}" data-action="open-drawer" data-sid="${escHtml(ev.session.id)}" ${ev.pres ? `data-pid="${escHtml(ev.pres.id)}"` : ''} title="${escHtml(ev.title)} (${fmtMin(ev.startMin)}–${fmtMin(ev.endMin)})">
          <div class="gcal-event-top">
            <span>${fmtMin(ev.startMin)}–${fmtMin(ev.endMin)}${ev.kind === 'paper' ? ' · Paper' : ''}</span>
            <span style="display:inline-flex;align-items:center;gap:4px;">${colCount > 1 ? '<span style="color:var(--conflict);" title="Overlaps with another scheduled item">⚠</span>' : ''}${statusTag}</span>
          </div>
          <div class="gcal-event-title" ${isMedium ? 'style="-webkit-line-clamp:1;"' : ''}>${escHtml(ev.title)}</div>
          ${shortRoom || floorTag ? `<div class="gcal-event-meta">${floorTag ? `<span class="floor-pill" style="font-size:9.5px;padding:0 4px;">${escHtml(floorTag)}</span>` : ''}<span>${escHtml(shortRoom)}</span></div>` : ''}
          ${!isMedium && ev.kind === 'paper' ? `<div class="gcal-event-meta" style="opacity:0.8;">in: ${escHtml(ev.session.title)}</div>` : ''}
        </div>`;
      }).join('');

      calendarHtml = `<div class="gcal-shell" id="gcalShell" data-day="${escHtml(activeDay)}" data-min-start="${minStart}" data-px-per-hour="${PX_PER_HOUR}">
        <div class="gcal-grid" style="height:${gridHeight}px">
          ${hourRows.join('')}
          <div class="gcal-events-layer">${eventsHtml}</div>
          ${showNowLine ? `<div class="gcal-now-line" style="top:${nowTopPx.toFixed(1)}px"><span class="gcal-now-pill">${escHtml(now.label)}</span><span class="gcal-now-dot"></span></div>` : ''}
        </div>
      </div>`;
    }

    // Quick lock-in picker from today's Starred items (expanded automatically when day has 0 scheduled items!)
    const showPickerList = !dayItems.length || state.gcalShowPicker;
    const pickerHtml = dayStarred.length
      ? `<div class="gcal-picker">
          <div class="gcal-picker-head" id="gcalPickerToggle">
            <h3>${showPickerList ? '▾' : '▸'} Lock in from your Starred items on ${escHtml(dayObj ? dayObj.label : activeDay)} (${dayStarred.length})</h3>
            <span style="font-size:11.5px;color:var(--ink-3);">Tap ♡ to add to calendar</span>
          </div>
          ${showPickerList ? `<div class="gcal-picker-list">
            ${dayStarred.map((e) => {
              const isG = state.going.has(e.key);
              const isA = state.attended.has(e.key);
              const floorTag = shortFloor(e.floor);
              const shortRoom = (e.room || '').replace(/,\s*Level\s*\d+M?/i, '');
              return `<div class="gcal-picker-row ${isG ? 'is-going' : ''}">
                <button class="going-btn ${isG ? 'going' : ''}" data-action="toggle-going" data-key="${escHtml(e.key)}" type="button" title="${isG ? 'Remove from My Schedule' : 'Add to My Schedule'}">${isG ? '♥' : '♡'}</button>
                <div style="flex:1;min-width:0;cursor:pointer;" data-action="open-drawer" data-sid="${escHtml(e.session.id)}" ${e.pres ? `data-pid="${escHtml(e.pres.id)}"` : ''}>
                  <div style="font-family:var(--font-mono);font-size:11px;color:var(--ink-3);">${fmtMin(e.startMin)}–${fmtMin(e.endMin)} · ${escHtml(e.type)}${shortRoom ? ` · ${floorTag ? `${floorTag} ` : ''}${escHtml(shortRoom)}` : ''}${isA ? ' · <span style="color:var(--live);font-weight:700;">✓ Attended</span>' : ''}</div>
                  <div style="font-size:13px;font-weight:700;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(e.title)}</div>
                </div>
              </div>`;
            }).join('')}
          </div>` : ''}
        </div>`
      : '';

    els.mainContent.innerHTML = toolbarHtml + allDayHtml + calendarHtml + pickerHtml;

    const expBtn = $('gcalExportIcsBtn');
    if (expBtn) expBtn.addEventListener('click', () => exportIcs(allSched, 'sa2026-my-schedule-calendar.ics'));
    const goTl = $('gcalGoTimelineBtn');
    if (goTl) goTl.addEventListener('click', () => setView('timeline'));
    const goPl = $('gcalGoPlanBtn');
    if (goPl) goPl.addEventListener('click', () => setView('my'));
    const pickerToggle = $('gcalPickerToggle');
    if (pickerToggle) {
      pickerToggle.addEventListener('click', () => {
        state.gcalShowPicker = !showPickerList;
        render();
      });
    }

    const gcalShell = $('gcalShell');
    if (gcalShell) {
      const jumpBtn = $('gcalJumpNowBtn');
      if (jumpBtn && showNowLine) {
        jumpBtn.addEventListener('click', () => {
          const curNow = getMytNow();
          const curTop = ((curNow.minutes - minStart) / 60) * PX_PER_HOUR;
          const nowLn = gcalShell.querySelector('.gcal-now-line');
          if (nowLn) {
            nowLn.style.top = `${curTop.toFixed(1)}px`;
            const pill = nowLn.querySelector('.gcal-now-pill');
            if (pill) pill.textContent = curNow.label;
          }
          gcalShell.scrollTo({ top: Math.max(0, curTop - 120), behavior: 'smooth' });
        });
      }
      if (prevScrollTop !== null) {
        gcalShell.scrollTop = prevScrollTop;
      } else if (showNowLine) {
        gcalShell.scrollTop = Math.max(0, nowTopPx - 120);
      } else if (timedItems.length) {
        const firstTop = ((Math.min(...timedItems.map((e) => e.startMin)) - minStart) / 60) * PX_PER_HOUR;
        gcalShell.scrollTop = Math.max(0, firstTop - 36);
      }
    }
  }

  /* ------------------------------------------------------------------------
     Technical Papers Fast Forward Rapid-Star Companion
     ------------------------------------------------------------------------ */

  function isFastForwardSession(s) {
    return Boolean(s && (s.sessionId === 'sess169' || /technical papers fast forward/i.test(s.title)));
  }

  function getTechPaperSessions() {
    if (!state.data) return [];
    return state.data.sessions.filter(
      (s) => s.type === 'Technical Papers' && s.presentations && s.presentations.length > 0
    );
  }

  function getTechPaperStats() {
    const sessions = getTechPaperSessions();
    let total = 0;
    let starred = 0;
    for (const s of sessions) {
      for (const p of s.presentations) {
        total++;
        if (state.saved.has(`p:${s.id}::${p.id}`)) starred++;
      }
    }
    return { sessions: sessions.length, total, starred };
  }

  function findFastForwardSessionId() {
    if (!state.data) return null;
    const found = state.data.sessions.find((s) => isFastForwardSession(s));
    return found ? found.id : null;
  }

  const ffUi = {
    query: '',
    day: 'all',
    starredOnly: false,
    mode: 'auto', // 'auto' (stage order if available else session), 'stage', 'session'
  };

  function renderFastForwardList(container) {
    const tpSessions = getTechPaperSessions();
    const dayShort = new Map(state.data.meta.days.map((d) => [d.date, d.label]));
    const explicitOrder = (state.data.meta && state.data.meta.fastForwardOrder) || [];
    const hasStageOrder = explicitOrder.length >= 50;
    const activeMode = ffUi.mode === 'auto' ? (hasStageOrder ? 'stage' : 'session') : ffUi.mode;

    const tokens = ffUi.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const stats = getTechPaperStats();

    const starredBtn = $('ffStarredOnlyBtn');
    if (starredBtn) {
      starredBtn.textContent = `★ Starred (${stats.starred})`;
      starredBtn.classList.toggle('active', ffUi.starredOnly);
    }

    const matchPaper = (s, p) => {
      if (ffUi.day !== 'all' && s.date !== ffUi.day) return false;
      if (ffUi.starredOnly && !state.saved.has(`p:${s.id}::${p.id}`)) return false;
      if (!tokens.length) return true;
      const hay = `${s.title.toLowerCase()} ${p._search}`;
      return tokens.every((t) => hay.includes(t));
    };

    const renderPaperRow = (s, p, stageNum = null) => {
      const pKey = `p:${s.id}::${p.id}`;
      const pStarred = state.saved.has(pKey);
      const authors = (p.presenters || []).slice(0, 4).map((a) => a.name).join(', ') + ((p.presenters || []).length > 4 ? ' et al.' : '');
      const insts = (p.institutions || []).slice(0, 3).join(' · ');
      const dLbl = dayShort.get(s.date) || s.date;
      const fl = shortFloor(s.floor);
      const roomShort = (s.room || '').replace(/,\s*Level\s*\d+M?/i, '');
      const slotMeta = stageNum !== null
        ? `#${stageNum} · ${dLbl} ${fmtMin(p.startMin)}–${fmtMin(p.endMin)} · ${roomShort}${fl ? ` (${fl})` : ''}`
        : `#${p.num} · ${fmtMin(p.startMin)}–${fmtMin(p.endMin)}`;

      return `<div class="ff-paper-card ${pStarred ? 'is-starred' : ''}" data-ff-paper-card="${escHtml(pKey)}">
        <div class="ff-paper-row">
          ${p.image ? `<img class="ff-paper-thumb" src="${escHtml(p.image)}" alt="" loading="lazy" />` : ''}
          <div class="ff-paper-body">
            <div class="mini-paper-time">${escHtml(slotMeta)}</div>
            <div class="ff-paper-title" data-action="ff-toggle-abs">${highlightText(p.title, tokens)}</div>
            <div class="ff-paper-sub">
              ${stageNum !== null ? `<strong>${escHtml(s.title)}</strong> · ` : ''}${highlightText(authors, tokens)}${insts ? ` — ${highlightText(insts, tokens)}` : ''}
            </div>
          </div>
          <button class="star-btn ${pStarred ? 'starred' : ''}" data-action="ff-star-paper" data-sid="${escHtml(s.id)}" data-pid="${escHtml(p.id)}" type="button" title="Star this paper's actual talk slot (${escHtml(dLbl)} ${fmtMin(p.startMin)})">${pStarred ? '★' : '☆'}</button>
        </div>
        ${p.abstract
          ? `<div class="ff-paper-abs">${highlightText(p.abstract, tokens)}<div style="margin-top:6px;"><a href="${escHtml(p.url)}" target="_blank" rel="noopener">Official Linklings page ↗</a></div></div>`
          : `<div class="ff-paper-abs"><a href="${escHtml(p.url)}" target="_blank" rel="noopener">Read abstract on official Linklings page ↗</a></div>`}
      </div>`;
    };

    if (activeMode === 'stage' && hasStageOrder) {
      const byPresId = new Map();
      for (const s of tpSessions) {
        for (const p of s.presentations) {
          if (p.presId && !byPresId.has(p.presId)) byPresId.set(p.presId, { s, p });
        }
      }
      const rows = [];
      let idx = 0;
      for (const pid of explicitOrder) {
        const rec = byPresId.get(pid);
        if (!rec) continue;
        idx++;
        if (matchPaper(rec.s, rec.p)) rows.push(renderPaperRow(rec.s, rec.p, idx));
      }
      container.innerHTML = rows.length
        ? `<div style="display:flex;flex-direction:column;gap:7px;">${rows.join('')}</div>`
        : `<div class="empty-state" style="padding:28px 16px;"><h3>No matching papers</h3><p>Try clearing your filter.</p></div>`;
      return;
    }

    const blocks = [];
    for (const s of tpSessions) {
      const matched = s.presentations.filter((p) => matchPaper(s, p));
      if (!matched.length) continue;
      const wholeStarred = state.saved.has(`s:${s.id}`);
      const dLbl = dayShort.get(s.date) || s.date;
      const fl = shortFloor(s.floor);
      const roomShort = (s.room || '').replace(/,\s*Level\s*\d+M?/i, '');
      blocks.push(`<div class="ff-session-block">
        <div class="ff-session-head">
          <div style="min-width:0;">
            <div class="ff-session-title">${highlightText(s.title, tokens)}</div>
            <div class="ff-session-meta">${escHtml(dLbl)} · ${fmtMin(s.startMin)}–${fmtMin(s.endMin)} · ${escHtml(roomShort)}${fl ? ` (${escHtml(fl)})` : ''}</div>
          </div>
          <button class="qchip ${wholeStarred ? 'active' : ''}" data-action="ff-star-session" data-sid="${escHtml(s.id)}" type="button" title="Star this entire Technical Papers session">${wholeStarred ? '★ Session' : '☆ Session'}</button>
        </div>
        ${matched.map((p) => renderPaperRow(s, p, null)).join('')}
      </div>`);
    }

    container.innerHTML = blocks.length
      ? blocks.join('')
      : `<div class="empty-state" style="padding:28px 16px;"><h3>No matching papers</h3><p>Try clearing your Fast Forward filter or switching off Starred Only.</p></div>`;
  }

  /* ------------------------------------------------------------------------
     Detail Slide-Over Drawer
     ------------------------------------------------------------------------ */

  function openDrawer(sessId, highlightPresId = null) {
    const s = state.sessionById.get(sessId);
    if (!s) return;
    state.drawerSessionId = sessId;

    const saveState = getSessionSaveState(s);
    const goingState = getSessionGoingState(s);
    const attendState = getSessionAttendState(s);
    const sessSkipped = isSessionEffectivelySkipped(s);
    const dayObj = state.data.meta.days.find((d) => d.date === s.date);
    const isFF = isFastForwardSession(s);

    els.drawerBadges.innerHTML = `
      <span class="type-badge" style="--cat-color:${catColor(s.type)}">${escHtml(s.type)}</span>
      ${state.hidden.has(s.id) ? '<span class="hidden-pill">Hidden</span>' : ''}
      ${goingState.whole ? '<span class="going-badge">♥ Going</span>' : ''}
      ${sessSkipped ? '<span class="floor-pill">✕ Won\'t Go</span>' : ''}
      ${attendState.whole ? '<span class="live-badge">✓ Attended</span>' : ''}
      ${isFF ? '<span class="key-badge">⚡ Rapid-Star Mode</span>' : (s.isKeyEvent ? '<span class="key-badge">Key Event</span>' : '')}
      ${s.floor && s.floor !== 'Other' ? `<span class="floor-pill">${escHtml(s.floor)}</span>` : ''}
    `;

    const presentersHtml = (s.presenters || []).length
      ? `<div>
          <h4 class="drawer-section-title">Speakers / Presenters</h4>
          <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;font-size:13.5px;">
            ${s.presenters.map((p) => `<div><strong>${escHtml(p.name)}</strong>${p.insts && p.insts.length ? ` <span style="color:var(--ink-3)">— ${escHtml(p.insts.join(', '))}</span>` : ''}</div>`).join('')}
          </div>
        </div>`
      : '';

    const papersHtml = (s.presentations || []).length
      ? `<div>
          <h4 class="drawer-section-title">Papers &amp; Talks (${s.presentations.length})</h4>
          <div style="display:flex;flex-direction:column;gap:10px;margin-top:8px;">
            ${s.presentations.map((p) => {
              const pKey = `p:${s.id}::${p.id}`;
              const pStarred = state.saved.has(pKey);
              const pGoing = state.going.has(pKey);
              const pAttended = state.attended.has(pKey);
              const pSkipped = state.skipped.has(pKey);
              const pNote = getNote(pKey);
              const hasPNote = Boolean(pNote.trim());
              const isFocus = highlightPresId && p.id === highlightPresId;
              const authorNames = (p.presenters || []).map((a) => escHtml(a.name)).join(', ');
              const dedupInsts = (p.institutions || []).length
                ? p.institutions
                : [...new Set((p.presenters || []).flatMap((a) => a.insts || []))];
              const instLine = dedupInsts.map(escHtml).join(' · ');

              return `<div class="drawer-paper-card ${pStarred && !pSkipped ? 'is-starred' : ''}" id="dp-${escHtml(p.id)}" style="${isFocus ? 'box-shadow:0 0 0 2px var(--accent);' : ''}${pSkipped ? 'opacity:0.62;border-style:dashed;' : ''}">
                <div class="paper-card-bar">
                  <div class="mini-paper-time">#${p.num} · ${fmtMin(p.startMin)}–${fmtMin(p.endMin)} MYT${pGoing ? ' · <span style="color:var(--going)">♥ Going</span>' : ''}${pAttended ? ' · <span style="color:var(--live)">✓ Attended</span>' : ''}${pSkipped ? ' · <span>✕ Won\'t Go</span>' : ''}${hasPNote ? ' · <span style="color:var(--accent-ink)">📝</span>' : ''}</div>
                  <div class="card-actions">
                    ${pStarred || pSkipped ? `<button class="skip-btn ${pSkipped ? 'skipped' : ''}" data-action="toggle-skipped" data-key="${escHtml(pKey)}" type="button" title="${pSkipped ? 'Undo Won\'t Go' : 'Won\'t go (keep starred to read later)'}">✕</button>` : ''}
                    <button class="going-btn ${pGoing ? 'going' : ''}" data-action="toggle-going" data-key="${escHtml(pKey)}" type="button" title="${pGoing ? 'Remove from My Schedule (Going)' : 'Definitely going — add to My Schedule'}">${pGoing ? '♥' : '♡'}</button>
                    <button class="attend-btn ${pAttended ? 'attended' : ''}" data-action="toggle-attended" data-key="${escHtml(pKey)}" type="button" title="${pAttended ? 'Unmark attended' : 'Mark paper attended'}">✓</button>
                    <button class="star-btn ${pStarred ? 'starred' : ''}" data-action="star-paper" data-sid="${escHtml(s.id)}" data-pid="${escHtml(p.id)}" type="button" title="Star this paper">${pStarred ? '★' : '☆'}</button>
                  </div>
                </div>
                <div class="paper-card-main">
                  ${p.image ? `<img class="drawer-paper-img" src="${escHtml(p.image)}" alt="" loading="lazy" />` : ''}
                  <div style="flex:1;min-width:0;">
                    <div class="drawer-paper-title" ${pSkipped ? 'style="text-decoration:line-through;"' : ''}>${escHtml(p.title)}</div>
                  </div>
                </div>
                ${authorNames ? `<div class="drawer-paper-authors">${authorNames}</div>` : ''}
                ${instLine ? `<div class="paper-inst-line">${instLine}</div>` : ''}
                ${p.abstract ? `<div class="drawer-paper-abstract">${escHtml(p.abstract)}</div>` : ''}
                <div class="paper-note-box ${hasPNote ? 'open' : ''}" data-paper-note-box="${escHtml(pKey)}">
                  <div class="drawer-notes-header">
                    <span style="font-size:11px;font-weight:700;color:var(--ink-3);text-transform:uppercase;letter-spacing:0.05em;">📝 Paper Note</span>
                    <span class="drawer-notes-status" data-note-status="${escHtml(pKey)}">${hasPNote ? 'Saved' : 'Auto-saves'}</span>
                  </div>
                  <textarea class="paper-note-textarea" data-note-key="${escHtml(pKey)}" placeholder="Quick takeaway, trick, or demo idea for this paper…">${escHtml(pNote)}</textarea>
                </div>
                <div style="display:flex;gap:10px;align-items:center;font-size:12px;flex-wrap:wrap;">
                  <button class="text-btn paper-note-toggle ${hasPNote ? 'has-note' : ''}" data-paper-note-toggle="${escHtml(pKey)}" type="button" style="padding:2px 6px;">${hasPNote ? '📝 Hide Note' : '📝 Add Note'}</button>
                  <button class="text-btn" data-action="export-single-paper" data-sid="${escHtml(s.id)}" data-pid="${escHtml(p.id)}" type="button" style="padding:2px 6px;">↓ .ics</button>
                  <a href="${escHtml(p.url)}" target="_blank" rel="noopener">Official Linklings page ↗</a>
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>`
      : '';

    const ffStats = isFF ? getTechPaperStats() : null;
    const hasStageOrder = isFF && ((state.data.meta && state.data.meta.fastForwardOrder) || []).length >= 50;
    const ffSectionHtml = isFF
      ? `<div style="font-size:13px;color:var(--ink-2);line-height:1.45;">
          Tap <strong>☆</strong> on any paper below as it flashes on stage—it immediately adds that paper's <strong>real Tue–Fri 20-minute talk slot</strong> (with room &amp; conflict detection) to <strong>My Plan</strong>. Tap any title to peek at its abstract.
        </div>
        <div class="ff-controls">
          <div class="ff-controls-row">
            <input id="ffSearchInput" class="ff-search" type="search" value="${escHtml(ffUi.query)}" placeholder="Quick-filter ${ffStats.total} papers by title, session, author, or lab…" autocomplete="off" />
            <button id="ffStarredOnlyBtn" class="qchip ${ffUi.starredOnly ? 'active' : ''}" type="button">★ Starred (${ffStats.starred})</button>
          </div>
          <div class="ff-controls-row">
            <button class="qchip live-chip active" id="ffJumpNowBtn" type="button" style="font-size:11.5px;">● Jump to Now</button>
            <button class="qchip" id="ffJumpLastBtn" type="button" style="font-size:11.5px;">↓ Last Starred</button>
            ${hasStageOrder ? `
              <button class="qchip ${ffUi.mode !== 'session' ? 'active' : ''}" id="ffModeStage" type="button" style="font-size:11.5px;">Stage Order</button>
              <button class="qchip ${ffUi.mode === 'session' ? 'active' : ''}" id="ffModeSession" type="button" style="font-size:11.5px;">By Session</button>
            ` : ''}
            <select id="ffDayFilter" class="filter-select" style="width:auto;height:30px;font-size:11.5px;">
              <option value="all" ${ffUi.day === 'all' ? 'selected' : ''}>All Days (${ffStats.sessions})</option>
              ${state.data.meta.days.filter((d) => d.date !== '2026-11-30').map((d) => `<option value="${d.date}" ${ffUi.day === d.date ? 'selected' : ''}>${escHtml(d.label)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div id="ffListContainer"></div>`
      : '';

    const sessNoteKey = `s:${s.id}`;
    const sessNoteVal = getNote(sessNoteKey);
    const hasSessNote = Boolean(sessNoteVal.trim());

    els.drawerBody.innerHTML = `
      <h2 class="drawer-title" id="drawerTitle">${escHtml(s.title)}</h2>

      <div class="drawer-facts">
        <div>
          <div class="fact-label">When (KL Time)</div>
          <div class="fact-value">${escHtml(dayObj ? dayObj.full : s.date)}<br><span class="mono-time">${fmtMin(s.startMin)}–${fmtMin(s.endMin)} (${fmtDuration(s.startMin, s.endMin)})</span></div>
        </div>
        <div>
          <div class="fact-label">Where (KLCC)</div>
          <div class="fact-value">${escHtml(s.room || 'TBA')}</div>
        </div>
        ${s.chairs && s.chairs.length ? `<div>
          <div class="fact-label">Session Chair</div>
          <div class="fact-value">${escHtml(s.chairs.join(', '))}</div>
        </div>` : ''}
      </div>

      <div class="drawer-action-row">
        ${state.hidden.has(s.id) ? `<button class="primary-btn" data-action="toggle-hidden" data-sid="${escHtml(s.id)}" type="button">👁 Unhide</button>` : ''}
        <button class="secondary-btn" data-action="toggle-going" data-key="s:${escHtml(s.id)}" type="button" ${goingState.whole ? 'style="background:var(--going-soft);border-color:color-mix(in srgb, var(--going) 55%, var(--border));color:var(--going);font-weight:700;"' : ''}>
          ${goingState.whole ? '♥ Going' : '♡ Going'}
        </button>
        <button class="${saveState.whole || state.hidden.has(s.id) ? 'secondary-btn' : 'primary-btn'}" data-action="star-session" data-sid="${escHtml(s.id)}" type="button">
          ${saveState.whole ? '★ Saved in My Plan' : '☆ Add Session to My Plan'}
        </button>
        <button class="secondary-btn" data-action="toggle-attended" data-key="s:${escHtml(s.id)}" type="button" ${attendState.whole ? 'style="background:var(--live-soft);border-color:color-mix(in srgb, var(--live) 55%, var(--border));color:var(--live);"' : ''}>
          ${attendState.whole ? '✓ Attended' : '✓ Mark Attended'}
        </button>
        ${saveState.whole || sessSkipped ? `<button class="secondary-btn" data-action="toggle-skipped" data-key="s:${escHtml(s.id)}" type="button" ${sessSkipped ? 'style="border-style:dashed;opacity:0.85;"' : ''}>
          ${sessSkipped ? '✕ Won\'t Go (Undo)' : '✕ Won\'t Go'}
        </button>` : ''}
        ${!state.hidden.has(s.id) ? `<button class="secondary-btn" data-action="toggle-hidden" data-sid="${escHtml(s.id)}" type="button">Hide</button>` : ''}
        <button class="secondary-btn" id="drawerExportIcsBtn" type="button">↓ .ics</button>
        <a class="secondary-btn" href="${escHtml(s.url)}" target="_blank" rel="noopener">Official Page ↗</a>
      </div>

      <div class="drawer-notes-box ${hasSessNote ? 'has-note' : ''}" id="drawerSessionNoteBox">
        <div class="drawer-notes-header">
          <h4 class="drawer-section-title" style="margin:0;">📝 Personal Notes</h4>
          <span class="drawer-notes-status" data-note-status="${escHtml(sessNoteKey)}">${hasSessNote ? 'Saved' : 'Auto-saves locally'}</span>
        </div>
        <textarea id="drawerSessionNote" class="drawer-notes-textarea" data-note-key="${escHtml(sessNoteKey)}" placeholder="Quick takeaways, standout ideas, people met, or demo inspiration…">${escHtml(sessNoteVal)}</textarea>
      </div>

      ${s.image ? `<img class="drawer-teaser" src="${escHtml(s.image)}" alt="" />` : ''}

      ${s.abstract ? `<div>
        <h4 class="drawer-section-title">Description / Abstract</h4>
        <p class="drawer-abstract" style="margin-top:6px;">${escHtml(s.abstract)}</p>
      </div>` : ''}

      ${presentersHtml}
      ${ffSectionHtml}
      ${papersHtml}

      ${(s.topics.length || s.passTiers.length) ? `<div>
        <h4 class="drawer-section-title">Topics &amp; Pass Access</h4>
        <div class="tag-row" style="margin-top:7px;">
          ${s.topics.map((t) => `<span class="topic-pill">${escHtml(t)}</span>`).join('')}
          ${s.passTiers.map((t) => `<span class="topic-pill" style="opacity:0.78;">${escHtml(t)}</span>`).join('')}
        </div>
      </div>` : ''}
    `;

    // Wire auto-saving session & per-paper notes inside drawer
    const bindNoteTextarea = (ta) => {
      const key = ta.dataset.noteKey;
      const statusEl = els.drawerBody.querySelector(`[data-note-status="${CSS.escape(key)}"]`);
      const boxEl = ta.closest('.drawer-notes-box');
      let saveTimer = null;

      const autoResize = () => {
        ta.style.height = 'auto';
        ta.style.height = `${Math.max(ta.classList.contains('paper-note-textarea') ? 54 : 74, ta.scrollHeight)}px`;
      };
      autoResize();

      const commit = () => {
        clearTimeout(saveTimer);
        setNote(key, ta.value);
        const filled = Boolean(ta.value.trim());
        if (boxEl) boxEl.classList.toggle('has-note', filled);
        const toggleBtn = els.drawerBody.querySelector(`[data-paper-note-toggle="${CSS.escape(key)}"]`);
        if (toggleBtn) {
          toggleBtn.classList.toggle('has-note', filled);
        }
        if (statusEl) {
          statusEl.textContent = filled ? 'Saved ✓' : 'Cleared';
          statusEl.classList.toggle('is-saved', filled);
        }
      };

      ta.addEventListener('input', () => {
        autoResize();
        if (statusEl) {
          statusEl.textContent = 'Saving…';
          statusEl.classList.remove('is-saved');
        }
        clearTimeout(saveTimer);
        saveTimer = setTimeout(commit, 180);
      });
      ta.addEventListener('blur', commit);
    };

    els.drawerBody.querySelectorAll('textarea[data-note-key]').forEach(bindNoteTextarea);

    els.drawerBody.querySelectorAll('[data-paper-note-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.paperNoteToggle;
        const box = els.drawerBody.querySelector(`[data-paper-note-box="${CSS.escape(key)}"]`);
        if (!box) return;
        const willOpen = !box.classList.contains('open');
        box.classList.toggle('open', willOpen);
        const hasVal = Boolean(getNote(key).trim());
        btn.textContent = willOpen ? '📝 Hide Note' : (hasVal ? '📝 Edit Note' : '📝 Add Note');
        if (willOpen) {
          const ta = box.querySelector('textarea');
          if (ta) {
            ta.style.height = 'auto';
            ta.style.height = `${Math.max(54, ta.scrollHeight)}px`;
            ta.focus();
          }
        }
      });
    });

    $('drawerExportIcsBtn').addEventListener('click', () => {
      exportIcs([{
        key: `s:${s.id}`,
        kind: 'session',
        session: s,
        pres: null,
        startUtc: s.startUtc,
        endUtc: s.endUtc,
        title: s.title,
        room: s.room,
        url: s.url,
      }], `${s.sessionId}.ics`);
    });

    if (isFF) {
      const ffContainer = $('ffListContainer');
      renderFastForwardList(ffContainer);

      const flashCard = (cardEl) => {
        if (!cardEl) return;
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        cardEl.classList.remove('ff-jump-flash');
        void cardEl.offsetWidth;
        cardEl.classList.add('ff-jump-flash');
        setTimeout(() => cardEl.classList.remove('ff-jump-flash'), 1800);
      };

      const ensureUnfilteredIfMissing = (selector) => {
        let el = selector ? ffContainer.querySelector(selector) : null;
        if (el) return el;
        if (ffUi.query || ffUi.day !== 'all' || ffUi.starredOnly) {
          ffUi.query = '';
          ffUi.day = 'all';
          ffUi.starredOnly = false;
          const inp = $('ffSearchInput');
          if (inp) inp.value = '';
          const daySel = $('ffDayFilter');
          if (daySel) daySel.value = 'all';
          renderFastForwardList(ffContainer);
          el = selector ? ffContainer.querySelector(selector) : null;
        }
        return el;
      };

      $('ffJumpNowBtn').addEventListener('click', () => {
        if (ffUi.query || ffUi.day !== 'all' || ffUi.starredOnly) {
          ffUi.query = '';
          ffUi.day = 'all';
          ffUi.starredOnly = false;
          const inp = $('ffSearchInput');
          if (inp) inp.value = '';
          const daySel = $('ffDayFilter');
          if (daySel) daySel.value = 'all';
          renderFastForwardList(ffContainer);
        }
        const cards = [...ffContainer.querySelectorAll('.ff-paper-card')];
        if (!cards.length) return;
        const now = getMytNow();
        const dur = Math.max(1, s.endMin - s.startMin);
        let frac = (now.minutes - s.startMin) / dur;
        if (now.date < s.date || frac < 0) frac = 0;
        if (now.date > s.date || frac > 1) frac = 1;
        const idx = Math.min(cards.length - 1, Math.max(0, Math.floor(frac * cards.length)));
        flashCard(cards[idx]);
        showToast(`Estimated position: #${idx + 1} of ${cards.length} (${now.label} MYT)`);
      });

      $('ffJumpLastBtn').addEventListener('click', () => {
        let lastKey = null;
        try { lastKey = localStorage.getItem('sa2026_last_ff_star'); } catch (_) {}

        let target = lastKey && state.saved.has(lastKey)
          ? ensureUnfilteredIfMissing(`[data-ff-paper-card="${CSS.escape(lastKey)}"]`)
          : null;

        if (!target) {
          // Fallback: jump to the furthest-down starred paper in the Fast Forward list
          if (ffUi.query || ffUi.day !== 'all') {
            ffUi.query = '';
            ffUi.day = 'all';
            const inp = $('ffSearchInput');
            if (inp) inp.value = '';
            const daySel = $('ffDayFilter');
            if (daySel) daySel.value = 'all';
            renderFastForwardList(ffContainer);
          }
          const starredCards = [...ffContainer.querySelectorAll('.ff-paper-card.is-starred')];
          if (starredCards.length) {
            target = starredCards[starredCards.length - 1];
          }
        }

        if (target) {
          flashCard(target);
          showToast('Jumped to last starred paper');
        } else {
          showToast('No tech papers starred yet — tap ☆ on any paper first!');
        }
      });

      let ffTimer = null;
      const ffInput = $('ffSearchInput');
      ffInput.addEventListener('input', () => {
        clearTimeout(ffTimer);
        ffTimer = setTimeout(() => {
          ffUi.query = ffInput.value;
          renderFastForwardList(ffContainer);
        }, 90);
      });
      $('ffStarredOnlyBtn').addEventListener('click', () => {
        ffUi.starredOnly = !ffUi.starredOnly;
        renderFastForwardList(ffContainer);
      });
      $('ffDayFilter').addEventListener('change', (ev) => {
        ffUi.day = ev.target.value;
        renderFastForwardList(ffContainer);
      });
      const mStage = $('ffModeStage');
      const mSess = $('ffModeSession');
      if (mStage && mSess) {
        mStage.addEventListener('click', () => {
          ffUi.mode = 'stage';
          mStage.classList.add('active');
          mSess.classList.remove('active');
          renderFastForwardList(ffContainer);
        });
        mSess.addEventListener('click', () => {
          ffUi.mode = 'session';
          mSess.classList.add('active');
          mStage.classList.remove('active');
          renderFastForwardList(ffContainer);
        });
      }
    }

    els.drawerBackdrop.classList.add('open');
    els.detailDrawer.classList.add('open');
    document.body.style.overflow = 'hidden';

    if (highlightPresId) {
      setTimeout(() => {
        const target = document.getElementById(`dp-${highlightPresId}`);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 220);
    }
  }

  function closeDrawer() {
    if (els.drawerBody) {
      els.drawerBody.querySelectorAll('textarea[data-note-key]').forEach((ta) => {
        const key = ta.dataset.noteKey;
        if (key && getNote(key) !== ta.value) {
          setNote(key, ta.value);
        }
      });
    }
    state.drawerSessionId = null;
    document.querySelectorAll('.reorder-ghost').forEach((g) => g.remove());
    els.drawerBackdrop.classList.remove('open');
    els.detailDrawer.classList.remove('open');
    document.body.style.overflow = '';
    if (state.notesDirty) {
      state.notesDirty = false;
      render();
    }
  }

  /* ------------------------------------------------------------------------
     .ics Export & Import + Backup Link
     ------------------------------------------------------------------------ */

  function toIcsUtc(iso) {
    return iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  }

  function icsEscape(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  function exportIcs(entries, filename) {
    if (!entries.length) return;
    const stamp = toIcsUtc(new Date().toISOString());
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SIGGRAPH Asia 2026 Custom Schedule//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:SIGGRAPH Asia 2026',
    ];

    for (const e of entries) {
      const descParts = [];
      if (e.kind === 'paper') {
        descParts.push(`Session: ${e.session.title}`);
        if (e.pres && e.pres.presenters.length) {
          descParts.push(`Authors: ${e.pres.presenters.map((p) => p.name).join(', ')}`);
        }
        if (e.pres && e.pres.abstract) descParts.push(e.pres.abstract.slice(0, 600));
      } else {
        descParts.push(`Type: ${e.session.type}`);
        if (e.session.presentations.length) {
          descParts.push(`Talks:\n` + e.session.presentations.map((p) => `• ${fmtMin(p.startMin)} ${p.title}`).join('\n'));
        } else if (e.session.abstract) {
          descParts.push(e.session.abstract.slice(0, 600));
        }
      }
      descParts.push(`Official link: ${e.url}`);

      lines.push(
        'BEGIN:VEVENT',
        `UID:${icsEscape(e.key)}@sa2026.custom`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${toIcsUtc(e.startUtc)}`,
        `DTEND:${toIcsUtc(e.endUtc)}`,
        `SUMMARY:${icsEscape(e.title)}`,
        `LOCATION:${icsEscape(e.room ? `${e.room}, KLCC` : 'KLCC, Kuala Lumpur')}`,
        `DESCRIPTION:${icsEscape(descParts.join('\n\n'))}`,
        `URL:${e.url}`,
        'END:VEVENT'
      );
    }

    lines.push('END:VCALENDAR');
    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    showToast(`Exported ${entries.length} event${entries.length === 1 ? '' : 's'} to ${filename}`);
  }

  function handleIcsImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
      const events = text.split('BEGIN:VEVENT').slice(1);
      let matched = 0;
      let newlyAdded = 0;

      const decodeHtml = (t) => String(t || '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');
      const normTitle = (t) => decodeHtml(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

      const findByPresId = (pid, preferredSessId = '') => {
        if (preferredSessId) {
          for (const s of state.data.sessions) {
            if (s.sessionId === preferredSessId) {
              const p = s.presentations.find((x) => x.presId === pid);
              if (p) return `p:${s.id}::${p.id}`;
              if (s.singlePresId === pid) return `s:${s.id}`;
            }
          }
        }
        // Fallback across all sessions (handles Fast Forward sess169--papers_XXXX!)
        for (const s of state.data.sessions) {
          if (s.singlePresId === pid) return `s:${s.id}`;
          const p = s.presentations.find((x) => x.presId === pid);
          if (p) return `p:${s.id}::${p.id}`;
        }
        return null;
      };

      for (const raw of events) {
        const block = raw.split('END:VEVENT')[0];
        const getField = (name) => {
          const m = block.match(new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, 'm'));
          return m ? m[1].replace(/\\n/g, '\n').replace(/\\,/g, ',').replace(/\\;/g, ';').trim() : '';
        };
        const uid = getField('UID');
        const summary = getField('SUMMARY');
        const url = getField('URL');
        const desc = getField('DESCRIPTION');
        const dtStart = getField('DTSTART');
        const dateHint = dtStart.match(/^(\d{4})(\d{2})(\d{2})/) ? `${RegExp.$1}-${RegExp.$2}-${RegExp.$3}` : '';

        // Strategy 1: match sessXXX--presID or id=presID in UID / URL / DESCRIPTION
        const combined = `${uid} ${url} ${desc}`;
        let foundKey = null;

        const mPair = combined.match(/(sess\d+)--([a-zA-Z0-9_]+)/);
        if (mPair) {
          foundKey = findByPresId(mPair[2], mPair[1]);
        }

        if (!foundKey) {
          const mId = combined.match(/[?&]id=([a-zA-Z0-9_]+)/);
          if (mId) foundKey = findByPresId(mId[1]);
        }

        // Strategy 1b: match standalone sessXXX (for whole-session events without id=)
        if (!foundKey) {
          const mSess = combined.match(/\b(sess\d+)\b/);
          if (mSess) {
            const sid = mSess[1];
            const candidates = state.data.sessions.filter((s) => s.sessionId === sid);
            if (candidates.length === 1) {
              foundKey = `s:${candidates[0].id}`;
            } else if (candidates.length > 1) {
              const best = candidates.find((s) => !dateHint || s.date === dateHint || Math.abs(Date.parse(s.date) - Date.parse(dateHint)) <= 86400000) || candidates[0];
              foundKey = `s:${best.id}`;
            }
          }
        }

        // Strategy 2: match normalized SUMMARY (+ optional DTSTART day)
        if (!foundKey && summary) {
          const ns = normTitle(summary);
          for (const s of state.data.sessions) {
            if (normTitle(s.title) === ns && (!dateHint || s.date === dateHint || Math.abs(Date.parse(s.date) - Date.parse(dateHint)) <= 86400000)) {
              foundKey = `s:${s.id}`;
              break;
            }
            for (const p of s.presentations) {
              if (normTitle(p.title) === ns) {
                foundKey = `p:${s.id}::${p.id}`;
                break;
              }
            }
            if (foundKey) break;
          }
        }

        if (foundKey) {
          if (!state.saved.has(foundKey)) newlyAdded++;
          state.saved.add(foundKey);
          state.synced.add(foundKey);
          matched++;
        }
      }

      persistSaved();
      updateSavedIndicators();
      render();
      showToast(matched > 0
        ? `File had ${events.length} events: matched ${matched} (${newlyAdded} new) & marked synced ✓`
        : `No matching SIGGRAPH Asia 2026 events found in ${file.name} (${events.length} events)`);
    };
    reader.readAsText(file);
  }

  function copyBackupLink() {
    const payload = buildBackupState(true);
    const encoded = encodeUtf8Base64Url(JSON.stringify(payload));
    const url = `${location.origin}${location.pathname}#plan=${encoded}`;
    const noteCount = state.notes.size;
    const summaryParts = [];
    if (state.saved.size) summaryParts.push(`${state.saved.size} starred`);
    if (state.attended.size) summaryParts.push(`${state.attended.size} attended`);
    if (state.going.size) summaryParts.push(`${state.going.size} going`);
    if (state.skipped.size) summaryParts.push(`${state.skipped.size} won't go`);
    if (state.hidden.size) summaryParts.push(`${state.hidden.size} hidden`);
    if (noteCount) summaryParts.push(`${noteCount} note${noteCount === 1 ? '' : 's'}`);
    const toastMsg = summaryParts.length
      ? `Full backup link copied (${summaryParts.join(', ')})!`
      : 'Full backup link copied!';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast(toastMsg));
    } else {
      prompt('Copy your full schedule backup link:', url);
    }
  }

  function serializeJourneyEntry(e, dayLabels) {
    const s = e.session;
    const p = e.pres;
    const isPaper = e.kind === 'paper' && p;
    const presenters = isPaper ? (p.presenters || []) : (s.presenters || []);
    const institutions = isPaper
      ? ((p.institutions && p.institutions.length) ? p.institutions : [...new Set(presenters.flatMap((a) => a.insts || []))])
      : (s.institutions || []);
    const note = getNote(e.key).trim();

    const item = {
      key: e.key,
      kind: e.kind,
      id: isPaper ? (p.presId || p.id) : s.id,
      sessionId: s.sessionId,
      title: e.title,
      type: e.type,
      date: e.date,
      dayLabel: dayLabels.get(e.date) || e.date,
      time: `${fmtMin(e.startMin)}–${fmtMin(e.endMin)} MYT`,
      startUtc: e.startUtc,
      endUtc: e.endUtc,
      room: e.room || '',
      floor: e.floor || '',
      presenters,
      institutions,
      chairs: s.chairs || [],
      abstract: isPaper ? (p.abstract || '') : (s.abstract || ''),
      image: isPaper ? (p.image || '') : (s.image || ''),
      url: e.url || '',
      topics: s.topics || [],
      wasStarred: state.saved.has(e.key),
      wasGoing: state.going.has(e.key),
      wasAttended: state.attended.has(e.key),
      markedWontGo: state.skipped.has(e.key),
      note,
    };

    if (isPaper) {
      const parentNote = getNote(`s:${s.id}`).trim();
      item.parentSession = {
        id: s.id,
        sessionId: s.sessionId,
        title: s.title,
        type: s.type,
        url: s.url,
        note: parentNote,
      };
    } else if ((s.presentations || []).length > 0) {
      item.papers = s.presentations.map((cp) => {
        const ck = `p:${s.id}::${cp.id}`;
        const cpPres = cp.presenters || [];
        const cpInsts = (cp.institutions && cp.institutions.length)
          ? cp.institutions
          : [...new Set(cpPres.flatMap((a) => a.insts || []))];
        return {
          key: ck,
          id: cp.id,
          presId: cp.presId || '',
          num: cp.num,
          title: cp.title,
          time: `${fmtMin(cp.startMin)}–${fmtMin(cp.endMin)} MYT`,
          presenters: cpPres,
          institutions: cpInsts,
          abstract: cp.abstract || '',
          image: cp.image || '',
          url: cp.url || s.url,
          wasStarred: state.saved.has(ck),
          wasGoing: state.going.has(ck),
          wasAttended: state.attended.has(ck),
          markedWontGo: state.skipped.has(ck),
          note: getNote(ck).trim(),
        };
      });
    }

    return item;
  }

  function downloadJourneyJson() {
    if (!state.data) return;
    const dayLabels = new Map(state.data.meta.days.map((d) => [d.date, d.full]));

    const attendedRaw = getAttendedEntries();
    const attendedKeys = new Set(attendedRaw.map((e) => e.key));
    const attended = attendedRaw.map((e) => serializeJourneyEntry(e, dayLabels));

    // Candidate pool for missed items: starred OR hearted Going, excluding directly attended
    // (and excluding individual papers whose parent session was already marked Attended)
    const candidateKeys = new Set([...state.saved, ...state.going]);
    const missedEntries = buildEntriesFromKeys(candidateKeys).filter((e) => {
      if (attendedKeys.has(e.key)) return false;
      if (e.kind === 'paper' && attendedKeys.has(`s:${e.session.id}`)) return false;
      return true;
    });

    const priorityRank = (item) => {
      if (item.priority === 'high_was_going') return 0;
      if (item.priority === 'normal_starred') return 1;
      return 2;
    };

    const starredMissed = missedEntries.map((e) => {
      const item = serializeJourneyEntry(e, dayLabels);
      item.priority = item.wasGoing && !item.markedWontGo
        ? 'high_was_going'
        : (item.markedWontGo ? 'marked_wont_go' : 'normal_starred');
      if (e.kind === 'session' && e.session.presentations.length) {
        const subAtt = e.session.presentations
          .filter((cp) => attendedKeys.has(`p:${e.session.id}::${cp.id}`))
          .map((cp) => cp.presId || cp.id);
        if (subAtt.length) item.attendedSubPaperIds = subAtt;
      }
      return item;
    }).sort((a, b) => (
      priorityRank(a) - priorityRank(b)
      || a.date.localeCompare(b.date)
      || a.time.localeCompare(b.time)
    ));

    const includedKeys = new Set([
      ...attended.map((x) => x.key),
      ...starredMissed.map((x) => x.key),
    ]);
    const otherNotedKeys = [...state.notes.keys()].filter((k) => !includedKeys.has(k));
    const otherNoted = buildEntriesFromKeys(otherNotedKeys).map((e) => serializeJourneyEntry(e, dayLabels));

    const countBy = (arr, field) => {
      const m = {};
      for (const item of arr) {
        const k = item[field] || 'Other';
        m[k] = (m[k] || 0) + 1;
      }
      return m;
    };

    const journey = {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      appVersion: APP_VERSION,
      conference: 'SIGGRAPH Asia 2026 (KLCC, Kuala Lumpur)',
      summary: {
        attendedCount: attended.length,
        starredTotalCount: state.saved.size,
        starredMissedCount: starredMissed.length,
        goingMissedCount: starredMissed.filter((x) => x.priority === 'high_was_going').length,
        markedWontGoCount: starredMissed.filter((x) => x.markedWontGo).length,
        hiddenCount: state.hidden.size,
        notesCount: state.notes.size,
        attendedByType: countBy(attended, 'type'),
        starredMissedByType: countBy(starredMissed, 'type'),
        attendedByDay: countBy(attended, 'dayLabel'),
      },
      attended,
      starredMissed,
      otherNoted,
      backupState: buildBackupState(false),
    };

    const todayStr = new Date().toISOString().slice(0, 10);
    const filename = `sa2026-journey-${todayStr}.json`;
    const blob = new Blob([JSON.stringify(journey, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    showToast(`Downloaded ${filename} (${attended.length} attended, ${starredMissed.length} starred-missed, ${state.notes.size} notes)`);
  }

  function handleJsonImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const payload = (parsed && typeof parsed === 'object' && parsed.backupState)
          ? parsed.backupState
          : parsed;
        if (!payload || (typeof payload !== 'object' && !Array.isArray(payload))) {
          throw new Error('Unrecognized JSON format');
        }
        const hasLocal = state.saved.size > 0 || state.attended.size > 0 || state.going.size > 0 || state.hidden.size > 0 || state.notes.size > 0;
        if (hasLocal) {
          const ok = confirm('Import this Journey JSON backup? This will replace this browser\'s saved, going, attended, hidden, and personal notes with the imported file.');
          if (!ok) return;
        }
        const res = applyBackupState(payload, { replace: true });
        updateSavedIndicators();
        render();
        showToast(formatRestoreToast(res, file.name) || `Imported ${file.name} ✓`);
      } catch (err) {
        showToast(`Could not import ${file.name}: ${err.message}`);
      }
    };
    reader.readAsText(file);
  }

  /* ------------------------------------------------------------------------
     Master Render & View Switching
     ------------------------------------------------------------------------ */

  function setView(view) {
    state.view = view;
    if (view !== 'list') state.showHiddenOnly = false;
    document.querySelectorAll('.view-tab').forEach((btn) => {
      const active = btn.dataset.view === view;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    const hideControls = view === 'my' || view === 'schedule';
    els.searchRow.style.display = hideControls ? 'none' : 'flex';
    els.quickChips.style.display = hideControls ? 'none' : 'flex';
    if (hideControls) els.filterPanel.classList.remove('open');
    updateSavedIndicators();
    render();
  }

  function resetAllFilters() {
    state.query = '';
    state.quick = '';
    state.starredOnly = false;
    state.showHiddenOnly = false;
    state.includeHidden = false;
    state.hideSkipped = false;
    state.type = '';
    state.topic = '';
    state.floor = '';
    state.room = '';
    state.passTier = '';
    els.searchInput.value = '';
    els.searchClearBtn.classList.remove('visible');
    els.typeFilter.value = '';
    els.topicFilter.value = '';
    els.floorFilter.value = '';
    els.roomFilter.value = '';
    els.passFilter.value = '';
    if (els.hideSkippedToggle) els.hideSkippedToggle.checked = false;
    if (els.includeHiddenToggle) els.includeHiddenToggle.checked = false;
    document.querySelectorAll('.qchip[data-quick]').forEach((c) => c.classList.remove('active'));
    const soBtn = $('starredOnlyQuickBtn');
    if (soBtn) soBtn.classList.remove('active');
    persistSaved();
    syncFilterBadges();
    render();
  }

  function render() {
    if (!state.data) return;
    renderDayStrip();

    if (state.view === 'my') {
      const entries = getMyPlanEntries();
      els.resultSummary.innerHTML = `Showing <strong>${entries.length}</strong> saved item${entries.length === 1 ? '' : 's'}`;
      renderMyScheduleView();
      return;
    }

    if (state.view === 'schedule') {
      renderMyScheduleCalendarView();
      const allSched = getMyScheduleEntries();
      const daySched = allSched.filter((e) => e.date === state.day);
      els.resultSummary.innerHTML = `My Schedule: <strong>${daySched.length}</strong> on this day · <strong>${allSched.length}</strong> total (♥ Going &amp; ✓ Attended)`;
      return;
    }

    const { sessions, tokens } = getFilteredSessions();
    const totalPres = sessions.reduce((acc, s) => acc + s.presentations.length, 0);
    const conflictsByKey = computeConflicts(getMyPlanEntries());
    const hideSkippedBtnHtml = !state.showHiddenOnly && (state.skipped.size > 0 || state.hideSkipped)
      ? `<button class="hidden-bar-btn ${state.hideSkipped ? 'active' : ''}" data-action="toggle-hide-skipped" type="button" title="Toggle hiding items marked Won't Go">${state.hideSkipped ? `✕ Hiding Won't Go (${state.skipped.size})` : `Hide Won't Go (${state.skipped.size})`}</button>`
      : '';
    const showHiddenInlineBtnHtml = !state.showHiddenOnly && (state.hidden.size > 0 || state.includeHidden)
      ? `<button class="hidden-bar-btn ${state.includeHidden ? 'active' : ''}" data-action="toggle-include-hidden" type="button" title="Show hidden sessions inline in Agenda & Timeline">${state.includeHidden ? '👁 Showing Hidden' : 'Show Hidden'}</button>`
      : '';
    const hiddenBtnHtml = state.hidden.size > 0
      ? `<button class="hidden-bar-btn ${state.showHiddenOnly ? 'active' : ''}" data-action="toggle-hidden-view" type="button">${state.showHiddenOnly ? '← Back to Agenda' : `Hidden (${state.hidden.size})`}</button>`
      : '';

    els.resultSummary.innerHTML = `${state.showHiddenOnly ? 'Viewing hidden: ' : 'Showing '}<strong>${sessions.length}</strong> session${sessions.length === 1 ? '' : 's'}${totalPres ? ` · <strong>${totalPres}</strong> talks` : ''}${hideSkippedBtnHtml}${showHiddenInlineBtnHtml}${hiddenBtnHtml}`;

    if (state.view === 'timeline' && !state.showHiddenOnly) {
      renderTimelineView(sessions);
    } else {
      renderAgendaList(sessions, tokens, conflictsByKey);
    }
  }

  /* ------------------------------------------------------------------------
     Theme & Live Clock
     ------------------------------------------------------------------------ */

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = saved || (prefersDark ? 'dark' : 'light');
    applyTheme(theme);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    els.themeIcon.textContent = theme === 'dark' ? '☀' : '☾';
    localStorage.setItem(THEME_KEY, theme);
    const barColor = theme === 'dark' ? '#111214' : '#F6F5F0';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      m.setAttribute('content', barColor);
    });
  }

  let lastClockKey = '';

  function syncNowLines(now) {
    const tlShell = $('timelineShell');
    if (tlShell && tlShell.dataset.day === now.date) {
      const minStart = Number(tlShell.dataset.minStart);
      const pxPerHour = Number(tlShell.dataset.pxPerHour);
      if (Number.isFinite(minStart) && Number.isFinite(pxPerHour) && pxPerHour > 0) {
        const leftPx = ((now.minutes - minStart) / 60) * pxPerHour;
        tlShell.querySelectorAll('.tl-now-line').forEach((ln) => {
          ln.style.left = `${leftPx}px`;
        });
      }
    }
    const gcShell = $('gcalShell');
    if (gcShell && gcShell.dataset.day === now.date) {
      const minStart = Number(gcShell.dataset.minStart);
      const pxPerHour = Number(gcShell.dataset.pxPerHour);
      if (Number.isFinite(minStart) && Number.isFinite(pxPerHour) && pxPerHour > 0) {
        const topPx = ((now.minutes - minStart) / 60) * pxPerHour;
        const nowLn = gcShell.querySelector('.gcal-now-line');
        if (nowLn) {
          nowLn.style.top = `${topPx.toFixed(1)}px`;
          const pill = nowLn.querySelector('.gcal-now-pill');
          if (pill) pill.textContent = now.label;
        }
      }
    }
  }

  function updateClock(forceRefresh = false) {
    const now = getMytNow();
    els.mytClock.textContent = `${now.label}`;
    const clockKey = `${now.date}|${now.minutes}`;
    const minuteChanged = lastClockKey !== '' && lastClockKey !== clockKey;
    lastClockKey = clockKey;

    syncNowLines(now);

    if ((minuteChanged || forceRefresh) && state.data) {
      const drawerOpen = els.detailDrawer && els.detailDrawer.classList.contains('open');
      if (!drawerOpen) {
        render();
      }
    }
  }

  /* ------------------------------------------------------------------------
     Event Wiring & Boot
     ------------------------------------------------------------------------ */

  function populateDropdowns(meta) {
    const addOpts = (select, list) => {
      list.forEach((v) => {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = v;
        select.appendChild(opt);
      });
    };
    addOpts(els.typeFilter, meta.types);
    addOpts(els.topicFilter, meta.topics);
    addOpts(els.floorFilter, meta.floors);
    addOpts(els.roomFilter, meta.rooms);
    addOpts(els.passFilter, meta.passTiers);
  }

  function bindEvents() {
    els.themeToggleBtn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });

    els.myScheduleTopBtn.addEventListener('click', () => {
      setView(state.view === 'my' ? 'list' : 'my');
    });

    document.querySelectorAll('.view-tab').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.dataset.view));
    });

    els.dayStrip.addEventListener('click', (e) => {
      const pill = e.target.closest('.day-pill');
      if (!pill) return;
      state.day = pill.dataset.day;
      render();
    });

    let searchTimer = null;
    els.searchInput.addEventListener('input', () => {
      els.searchClearBtn.classList.toggle('visible', els.searchInput.value.length > 0);
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.query = els.searchInput.value;
        // If user searches while on a day with few results, let them see results right away; if empty on current day, keep day
        render();
      }, 120);
    });

    els.searchClearBtn.addEventListener('click', () => {
      state.query = '';
      els.searchInput.value = '';
      els.searchClearBtn.classList.remove('visible');
      els.searchInput.focus();
      render();
    });

    els.filterToggleBtn.addEventListener('click', () => {
      const open = els.filterPanel.classList.toggle('open');
      els.filterToggleBtn.setAttribute('aria-expanded', String(open));
    });

    const soBtn = $('starredOnlyQuickBtn');
    if (soBtn) {
      soBtn.addEventListener('click', () => {
        state.starredOnly = !state.starredOnly;
        soBtn.classList.toggle('active', state.starredOnly);
        render();
      });
    }

    const ffBtn = $('fastForwardQuickBtn');
    if (ffBtn) {
      ffBtn.addEventListener('click', () => {
        const ffId = findFastForwardSessionId();
        if (ffId) openDrawer(ffId);
      });
    }

    els.quickChips.addEventListener('click', (e) => {
      const chip = e.target.closest('.qchip[data-quick]');
      if (!chip) return;
      const q = chip.dataset.quick;
      state.quick = state.quick === q ? '' : q;
      if (state.quick === 'now') {
        const now = getMytNow();
        if (state.data.meta.days.some((d) => d.date === now.date)) {
          state.day = now.date;
        }
      }
      document.querySelectorAll('.qchip[data-quick]').forEach((c) => {
        c.classList.toggle('active', c.dataset.quick === state.quick);
      });
      render();
    });

    const bindSelect = (el, key) => {
      el.addEventListener('change', () => {
        state[key] = el.value;
        syncFilterBadges();
        render();
      });
    };
    bindSelect(els.typeFilter, 'type');
    bindSelect(els.topicFilter, 'topic');
    bindSelect(els.floorFilter, 'floor');
    bindSelect(els.roomFilter, 'room');
    bindSelect(els.passFilter, 'passTier');

    els.hideAllDayToggle.addEventListener('change', () => {
      state.hideAllDay = els.hideAllDayToggle.checked;
      render();
    });

    if (els.hideSkippedToggle) {
      els.hideSkippedToggle.addEventListener('change', () => {
        state.hideSkipped = els.hideSkippedToggle.checked;
        persistSaved();
        render();
      });
    }

    if (els.includeHiddenToggle) {
      els.includeHiddenToggle.addEventListener('change', () => {
        state.includeHidden = els.includeHiddenToggle.checked;
        persistSaved();
        render();
      });
    }

    els.resetFiltersBtn.addEventListener('click', resetAllFilters);

    els.icsFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleIcsImportFile(file);
      e.target.value = '';
    });

    if (els.jsonFileInput) {
      els.jsonFileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) handleJsonImportFile(file);
        e.target.value = '';
      });
    }

    // Delegated clicks inside mainContent & detailDrawer
    const handleDelegatedClick = (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const { action, sid, pid } = target.dataset;

      if (action === 'open-drawer') {
        openDrawer(sid, pid || null);
      } else if (action === 'toggle-papers') {
        if (state.expandedCards.has(sid)) state.expandedCards.delete(sid);
        else state.expandedCards.add(sid);
        render();
      } else if (action === 'star-session') {
        e.stopPropagation();
        toggleSaveSession(sid);
        render();
        if (state.drawerSessionId === sid) {
          const scrollY = els.drawerBody.scrollTop;
          openDrawer(sid);
          els.drawerBody.scrollTop = scrollY;
        }
      } else if (action === 'star-paper') {
        e.stopPropagation();
        toggleSavePres(sid, pid);
        render();
        if (state.drawerSessionId === sid) {
          const scrollY = els.drawerBody.scrollTop;
          openDrawer(sid);
          els.drawerBody.scrollTop = scrollY;
        }
      } else if (action === 'ff-star-paper') {
        // Zero-scroll-jump rapid starring inside Fast Forward mode!
        e.stopPropagation();
        toggleSavePres(sid, pid);
        const pKey = `p:${sid}::${pid}`;
        const nowStarred = state.saved.has(pKey);
        if (nowStarred) {
          try { localStorage.setItem('sa2026_last_ff_star', pKey); } catch (_) {}
        }
        target.classList.toggle('starred', nowStarred);
        target.textContent = nowStarred ? '★' : '☆';
        const card = target.closest('.ff-paper-card');
        if (card) card.classList.toggle('is-starred', nowStarred);
        const stats = getTechPaperStats();
        const stBtn = $('ffStarredOnlyBtn');
        if (stBtn) stBtn.textContent = `★ Starred (${stats.starred})`;
        render();
      } else if (action === 'ff-star-session') {
        e.stopPropagation();
        toggleSaveSession(sid);
        const nowStarred = state.saved.has(`s:${sid}`);
        target.classList.toggle('active', nowStarred);
        target.textContent = nowStarred ? '★ Session' : '☆ Session';
        render();
      } else if (action === 'toggle-going') {
        e.stopPropagation();
        const k = target.dataset.key;
        if (k) {
          toggleGoing(k);
          render();
          if (state.drawerSessionId) {
            const scrollY = els.drawerBody.scrollTop;
            openDrawer(state.drawerSessionId);
            els.drawerBody.scrollTop = scrollY;
          }
        }
      } else if (action === 'toggle-attended') {
        e.stopPropagation();
        const k = target.dataset.key;
        if (k) {
          toggleAttended(k);
          render();
          if (state.drawerSessionId) {
            const scrollY = els.drawerBody.scrollTop;
            openDrawer(state.drawerSessionId);
            els.drawerBody.scrollTop = scrollY;
          }
        }
      } else if (action === 'toggle-skipped') {
        e.stopPropagation();
        const k = target.dataset.key;
        if (k) {
          toggleSkipped(k);
          render();
          if (state.drawerSessionId) {
            const scrollY = els.drawerBody.scrollTop;
            openDrawer(state.drawerSessionId);
            els.drawerBody.scrollTop = scrollY;
          }
        }
      } else if (action === 'toggle-hidden') {
        e.stopPropagation();
        if (sid) {
          const nowHidden = toggleHidden(sid);
          render();
          if (state.drawerSessionId === sid) {
            if (nowHidden) {
              closeDrawer();
            } else {
              const scrollY = els.drawerBody.scrollTop;
              openDrawer(sid);
              els.drawerBody.scrollTop = scrollY;
            }
          }
        }
      } else if (action === 'toggle-hide-skipped') {
        e.stopPropagation();
        state.hideSkipped = !state.hideSkipped;
        if (els.hideSkippedToggle) els.hideSkippedToggle.checked = state.hideSkipped;
        persistSaved();
        render();
      } else if (action === 'toggle-include-hidden') {
        e.stopPropagation();
        state.includeHidden = !state.includeHidden;
        if (els.includeHiddenToggle) els.includeHiddenToggle.checked = state.includeHidden;
        persistSaved();
        render();
      } else if (action === 'toggle-hidden-view') {
        e.stopPropagation();
        state.showHiddenOnly = !state.showHiddenOnly;
        if (state.showHiddenOnly && state.view !== 'list') {
          state.view = 'list';
          document.querySelectorAll('.view-tab').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.view === 'list');
            btn.setAttribute('aria-selected', String(btn.dataset.view === 'list'));
          });
        }
        render();
      } else if (action === 'hidden-all-days') {
        e.stopPropagation();
        state.day = 'all';
        render();
      } else if (action === 'restore-all-hidden') {
        e.stopPropagation();
        const cnt = state.hidden.size;
        state.hidden.clear();
        state.showHiddenOnly = false;
        state.includeHidden = false;
        if (els.includeHiddenToggle) els.includeHiddenToggle.checked = false;
        persistSaved();
        render();
        showToast(`Restored all ${cnt} hidden session${cnt === 1 ? '' : 's'}`);
      } else if (action === 'toggle-synced') {
        e.stopPropagation();
        const k = target.dataset.key;
        if (k) {
          if (state.synced.has(k)) {
            state.synced.delete(k);
            showToast('Marked as unsynced (New in App)');
          } else {
            state.synced.add(k);
            showToast('Marked as synced with Linklings ✓');
          }
          persistSaved();
          render();
        }
      } else if (action === 'ff-toggle-abs') {
        const card = target.closest('.ff-paper-card');
        if (card) card.classList.toggle('show-abs');
      } else if (action === 'export-single-paper') {
        const rec = state.presLookup.get(`${sid}::${pid}`);
        if (rec) {
          exportIcs([{
            key: `p:${sid}::${pid}`,
            kind: 'paper',
            session: rec.session,
            pres: rec.pres,
            startUtc: rec.pres.startUtc,
            endUtc: rec.pres.endUtc,
            title: rec.pres.title,
            room: rec.session.room,
            url: rec.pres.url || rec.session.url,
          }], `${rec.pres.presId || 'paper'}.ics`);
        }
      }
    };

    els.mainContent.addEventListener('click', handleDelegatedClick);
    els.detailDrawer.addEventListener('click', handleDelegatedClick);
    els.resultSummary.addEventListener('click', handleDelegatedClick);

    els.drawerCloseBtn.addEventListener('click', closeDrawer);
    els.drawerBackdrop.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => {
      const drawerOpen = els.detailDrawer.classList.contains('open');
      const tag = document.activeElement && document.activeElement.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape' && drawerOpen) {
        if (isTyping) {
          document.activeElement.blur();
        } else {
          closeDrawer();
        }
      }
      if (e.key === '/' && !isTyping && state.view !== 'my' && state.view !== 'schedule' && !drawerOpen) {
        e.preventDefault();
        els.searchInput.focus();
      }
    });
  }

  async function boot() {
    initTheme();
    updateClock();
    setInterval(() => updateClock(false), 15000);
    const onWake = () => {
      if (!document.hidden) updateClock(true);
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);
    window.addEventListener('hashchange', () => tryRestoreFromUrlHash(true));
    loadSaved();
    if (els.hideSkippedToggle) els.hideSkippedToggle.checked = state.hideSkipped;
    if (els.includeHiddenToggle) els.includeHiddenToggle.checked = state.includeHidden;
    bindEvents();

    // Register offline service worker when served over http(s)
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    const verEl = $('appVersion');
    if (verEl) {
      verEl.textContent = APP_VERSION;
      verEl.addEventListener('click', async () => {
        showToast('Checking for latest version…');
        try {
          if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.update()));
          }
          if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
        } catch (_) {}
        location.reload();
      });
    }

    try {
      let data = window.__SA2026_DATA__ || null;
      if (!data) {
        const resp = await fetch('./data/schedule.json');
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        data = await resp.json();
      }
      state.data = data;
      buildSearchIndex(data.sessions);
      populateDropdowns(data.meta);

      // Default to today's conference day in KL (MYT), else Tue Dec 1
      const now = getMytNow();
      const validDates = data.meta.days.map((d) => d.date);
      state.day = validDates.includes(now.date) ? now.date : '2026-12-01';

      const c = data.meta.counts || {};
      const parts = [`${c.sessions || data.sessions.length} sessions`, `${c.presentations || 0} talks`];
      if (c.abstracts > 0) parts.push(`${c.abstracts} abstracts`);
      else if (c.images > 0) parts.push(`${c.images} previews`);
      els.dataMeta.textContent = parts.join(' · ');

      updateSavedIndicators();
      render();
    } catch (err) {
      els.mainContent.innerHTML = `<div class="empty-state">
        <h3>Could not load schedule data</h3>
        <p>${escHtml(err.message)}</p>
      </div>`;
    }
  }

  boot();
})();
