(function (global) {
  "use strict";

  const KP = (global.Ketabkhan = global.Ketabkhan || {});

  const TOKEN_KEY = "kp_gh_sync_token_v1";
  const GIST_KEY = "kp_gh_sync_gist_v1";
  const META_KEY = "kp_gh_sync_meta_v1";
  const DELETED_KEY = "kp_sync_deleted_v1";
  const GIST_FILENAME = "ketabkhan_sync_v1.json";
  const GIST_DESC = "Ketabkhan Pro Cloud Sync (Private)";
  const GH_API = "https://api.github.com";

  let isSyncing = false;
  let autoSyncTimer = null;
  let lastLocalChangeAt = 0;

  let ctx = {
    safeGet: (k, fb) => {
      try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; }
    },
    safeSet: (k, v) => {
      try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
    },
    exportPayload: () => ({}),
    applyPayload: () => {},
    mergeItems: (a, b) => Object.assign({}, a, b),
    showToast: () => {},
    toFa: n => String(n)
  };

  function sanitizeToken(raw) {
    return String(raw || "")
      .replace(/[\u200B-\u200D\uFEFF\u200E\u200F\s]+/g, "")
      .replace(/^["'`]+|["'`]+$/g, "");
  }

  function getMeta() {
    const m = ctx.safeGet(META_KEY, null);
    return Object.assign({ userLogin: "", lastSyncAt: 0, autoSync: true }, m || {});
  }

  function saveMeta(patch) {
    const next = Object.assign(getMeta(), patch || {});
    ctx.safeSet(META_KEY, next);
    return next;
  }

  function getDeletedMap() {
    const d = ctx.safeGet(DELETED_KEY, null);
    return {
      items: (d && d.items && typeof d.items === "object") ? d.items : {},
      plans: (d && d.plans && typeof d.plans === "object") ? d.plans : {}
    };
  }

  function markItemDeleted(id, mode) {
    const d = getDeletedMap();
    d.items[id + "|" + mode] = Date.now();
    ctx.safeSet(DELETED_KEY, d);
  }

  function clearItemDeleted(id, mode) {
    const d = getDeletedMap();
    const k = id + "|" + mode;
    if (d.items[k]) {
      delete d.items[k];
      ctx.safeSet(DELETED_KEY, d);
    }
  }

  function markPlanDeleted(planId) {
    const d = getDeletedMap();
    d.plans[planId] = Date.now();
    ctx.safeSet(DELETED_KEY, d);
  }

  function formatSyncTime(ts) {
    if (!ts) return "هنوز همگام نشده";
    try {
      const dt = new Date(ts);
      const hh = ctx.toFa(String(dt.getHours()).padStart(2, "0"));
      const mm = ctx.toFa(String(dt.getMinutes()).padStart(2, "0"));
      return `ساعت ${hh}:${mm}`;
    } catch (e) {
      return "تازه انجام شد";
    }
  }

  function updateSyncUI(state, customMsg) {
    const topBtn = document.getElementById("btnOpenSync");
    const statusBox = document.getElementById("syncStatusPill");
    const btnNow = document.getElementById("btnSyncNow");
    const btnDisc = document.getElementById("btnDisconnectSync");
    const setupDet = document.getElementById("syncSetupDetails");
    const token = sanitizeToken(ctx.safeGet(TOKEN_KEY, ""));
    const meta = getMeta();

    const effectiveState = state || (token ? (meta.lastSyncAt ? "ok" : "warn") : "idle");

    if (topBtn) {
      if (effectiveState === "syncing") {
        topBtn.textContent = "⏳ همگام‌سازی...";
        topBtn.title = "در حال همگام‌سازی ابری با GitHub...";
      } else if (effectiveState === "ok" && token) {
        topBtn.textContent = "☁️ همگام ✅";
        topBtn.title = `متصل به ${meta.userLogin || "GitHub"} — آخرین همگام‌سازی: ${formatSyncTime(meta.lastSyncAt)}`;
      } else if (effectiveState === "err" && token) {
        topBtn.textContent = "☁️ آفلاین";
        topBtn.title = customMsg || "خطا در اتصال به همگام‌سازی ابری";
      } else {
        topBtn.textContent = "☁️ همگام‌سازی";
        topBtn.title = "همگام‌سازی خودکار کتاب‌ها بین دسکتاپ، سایت و گوشی";
      }
    }

    if (statusBox) {
      if (effectiveState === "syncing") {
        statusBox.className = "ai-status-pill is-warn";
        statusBox.textContent = "⏳ " + (customMsg || "در حال همگام‌سازی کتاب‌ها و پیشرفت مطالعه...");
      } else if (effectiveState === "ok" && token) {
        statusBox.className = "ai-status-pill is-ok";
        statusBox.textContent = customMsg || `🟢 متصل${meta.userLogin ? " (" + meta.userLogin + ")" : ""} — آخرین همگام‌سازی: ${formatSyncTime(meta.lastSyncAt)}`;
      } else if (effectiveState === "err") {
        statusBox.className = "ai-status-pill is-err";
        statusBox.textContent = "🔴 " + (customMsg || "خطا در همگام‌سازی");
      } else if (token) {
        statusBox.className = "ai-status-pill is-warn";
        statusBox.textContent = "🟡 توکن ذخیره شده — روی «🔄 همگام‌سازی الان» بزن";
      } else {
        statusBox.className = "ai-status-pill is-idle";
        statusBox.textContent = "⚪ هنوز به فضای ابری رایگان GitHub وصل نشده‌ای";
      }
    }

    if (btnNow) btnNow.classList.toggle("hidden", !token);
    if (btnDisc) btnDisc.classList.toggle("hidden", !token);
    if (setupDet && !token) setupDet.open = true;
  }

  function diagnoseGhError(status, msg, token) {
    const raw = String(msg || "");
    const lower = raw.toLowerCase();
    const isFineGrained = String(token || "").startsWith("github_pat_");

    if (status === 401 || lower.includes("bad credentials")) {
      return "توکن GitHub نامعتبر یا منقضی است. یک توکن Classic جدید (شروع با ghp_) بساز و پیست کن.";
    }
    if (isFineGrained && (status === 403 || lower.includes("resource not accessible"))) {
      return "این توکن از نوع Fine-grained (شروع با github_pat_) است و GitHub روی آن اجازه دسترسی به Gist را نمی‌دهد! حتماً از لینک «ساخت توکن کلاسیک» بالا یک توکن Classic (شروع با ghp_) با تیک gist بساز.";
    }
    if (status === 403 || lower.includes("scope") || lower.includes("resource not accessible")) {
      return "توکن واردشده دسترسی gist ندارد. یک توکن Classic (شروع با ghp_) بساز و مطمئن شو تیک گزینه gist خورده باشد." + (raw ? " [" + raw + "]" : "");
    }
    if (status === 404) {
      return "فایل ابری قبلی پیدا نشد؛ دوباره تلاش کن تا خودکار ساخته شود.";
    }
    if (lower.includes("failed to fetch") || lower.includes("network")) {
      return "اتصال اینترنت به GitHub برقرار نیست (تغییراتت محلی ذخیره شدند).";
    }
    return raw || ("خطای ارتباط با GitHub (" + (status || "شبکه") + ")");
  }

  async function ghFetch(token, url, opts) {
    const res = await fetch(url, Object.assign({}, opts || {}, {
      headers: Object.assign({
        "Accept": "application/vnd.github+json",
        "Authorization": "Bearer " + token,
        "X-GitHub-Api-Version": "2022-11-28"
      }, (opts && opts.headers) || {})
    }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error((data && data.message) || ("HTTP " + res.status));
      err.httpStatus = res.status;
      throw err;
    }
    return data;
  }

  async function readGistContent(gistObj) {
    const file = gistObj && gistObj.files && gistObj.files[GIST_FILENAME];
    if (!file) return null;
    let raw = file.content || "";
    if (file.truncated && file.raw_url) {
      const r = await fetch(file.raw_url);
      if (r.ok) raw = await r.text();
    }
    if (!raw || !raw.trim()) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  async function findExistingGist(token) {
    const savedId = ctx.safeGet(GIST_KEY, "");
    if (savedId) {
      try {
        const g = await ghFetch(token, `${GH_API}/gists/${encodeURIComponent(savedId)}`);
        if (g && g.files && g.files[GIST_FILENAME]) return g;
      } catch (e) {
        if (e && e.httpStatus !== 404) throw e;
      }
    }
    const list = await ghFetch(token, `${GH_API}/gists?per_page=100`);
    if (Array.isArray(list)) {
      const found = list.find(g => g && g.files && g.files[GIST_FILENAME]);
      if (found) {
        ctx.safeSet(GIST_KEY, found.id);
        return await ghFetch(token, `${GH_API}/gists/${encodeURIComponent(found.id)}`);
      }
    }
    return null;
  }

  function mergeProgEntry(a, b) {
    const pA = a || {};
    const pB = b || {};
    const hlMap = new Map();
    [...(pA.highlights || []), ...(pB.highlights || [])].forEach(h => {
      if (!h || !h.id) return;
      const prev = hlMap.get(h.id);
      if (!prev || (h.note && !prev.note) || ((h.createdAt || 0) >= (prev.createdAt || 0))) {
        hlMap.set(h.id, h);
      }
    });
    const bmSet = new Set([...(pA.pageBookmarks || []), ...(pB.pageBookmarks || [])]);
    const known = Object.assign({}, pA.known || {}, pB.known || {});
    const hard = Object.assign({}, pA.hard || {}, pB.hard || {});
    const secDone = Object.assign({}, pA.secDone || {}, pB.secDone || {});
    const noteA = (pA.unitNote || "").trim();
    const noteB = (pB.unitNote || "").trim();
    const unitNote = noteB.length >= noteA.length ? (pB.unitNote || pA.unitNote || "") : (pA.unitNote || "");

    return {
      known,
      hard,
      secDone,
      readDone: !!(pA.readDone || pB.readDone),
      bookmarked: !!(pA.bookmarked || pB.bookmarked),
      highlights: Array.from(hlMap.values()),
      unitNote,
      lastScrollY: Math.max(pA.lastScrollY || 0, pB.lastScrollY || 0),
      lastPage: Math.max(pA.lastPage || 1, pB.lastPage || 1),
      pageBookmarks: Array.from(bmSet).sort((x, y) => x - y)
    };
  }

  function mergePayloads(localPack, remotePack) {
    if (!remotePack || typeof remotePack !== "object") return localPack;

    const delItems = Object.assign({}, (remotePack.deleted && remotePack.deleted.items) || {});
    const localDelItems = (localPack.deleted && localPack.deleted.items) || {};
    Object.keys(localDelItems).forEach(k => {
      delItems[k] = Math.max(delItems[k] || 0, localDelItems[k] || 0);
    });

    const delPlans = Object.assign({}, (remotePack.deleted && remotePack.deleted.plans) || {});
    const localDelPlans = (localPack.deleted && localPack.deleted.plans) || {};
    Object.keys(localDelPlans).forEach(k => {
      delPlans[k] = Math.max(delPlans[k] || 0, localDelPlans[k] || 0);
    });

    // ادغام هوشمند کتابخانه با احترام به حذف‌های صریح جدیدتر
    const libMap = new Map();
    const ingestItem = item => {
      if (!item || !item.id) return;
      const mode = item.mode || "lesson";
      const key = item.id + "|" + mode;
      const delTs = delItems[key] || 0;
      const itemTs = item.updatedAt || item.addedAt || 0;
      if (delTs && delTs > itemTs) return;
      const prev = libMap.get(key);
      if (!prev) {
        libMap.set(key, item);
      } else {
        libMap.set(key, ctx.mergeItems(prev, item));
      }
    };
    (remotePack.library || []).forEach(ingestItem);
    (localPack.library || []).forEach(ingestItem);

    // ادغام پیشرفت و هایلایت‌های همه فصل‌ها
    const prog = {};
    const allProgIds = new Set([
      ...Object.keys(remotePack.progress || {}),
      ...Object.keys(localPack.progress || {})
    ]);
    allProgIds.forEach(id => {
      prog[id] = mergeProgEntry((remotePack.progress || {})[id], (localPack.progress || {})[id]);
    });

    // ادغام تیک‌های برنامه ۲۱ روزه
    const checked = Object.assign({}, remotePack.checked || {});
    Object.keys(localPack.checked || {}).forEach(k => {
      if (localPack.checked[k]) checked[k] = true;
    });

    // حذفیات و تاریخ شروع از سمت جدیدتر
    const remoteTs = remotePack.updatedAt || 0;
    const localTs = localPack.updatedAt || 0;
    const omitted = localTs >= remoteTs
      ? (Array.isArray(localPack.omitted) ? localPack.omitted : (remotePack.omitted || []))
      : (Array.isArray(remotePack.omitted) ? remotePack.omitted : (localPack.omitted || []));
    const start = localTs >= remoteTs
      ? (localPack.start || remotePack.start)
      : (remotePack.start || localPack.start);

    // ادغام برنامه‌های شخصی و تیک‌هایشان
    const planMap = new Map();
    const ingestPlan = pl => {
      if (!pl || !pl.id) return;
      if (delPlans[pl.id]) return;
      planMap.set(pl.id, pl);
    };
    (remotePack.customPlans || []).forEach(ingestPlan);
    (localPack.customPlans || []).forEach(ingestPlan);

    const customPlanTicks = Object.assign({}, remotePack.customPlanTicks || {});
    Object.keys(localPack.customPlanTicks || {}).forEach(k => {
      if (localPack.customPlanTicks[k]) customPlanTicks[k] = true;
    });

    // ادغام چت‌های اختصاصی هر کتاب/درس
    const aiChats = {};
    const chatKeys = new Set([
      ...Object.keys(remotePack.aiChats || {}),
      ...Object.keys(localPack.aiChats || {})
    ]);
    chatKeys.forEach(k => {
      const a = (remotePack.aiChats || {})[k];
      const b = (localPack.aiChats || {})[k];
      if (!a) { aiChats[k] = b; return; }
      if (!b) { aiChats[k] = a; return; }
      aiChats[k] = (b.updatedAt || 0) >= (a.updatedAt || 0) ? b : a;
    });

    return {
      version: "Ketabkhan_Sync_v1",
      updatedAt: Math.max(Date.now(), remoteTs, localTs),
      library: Array.from(libMap.values()),
      progress: prog,
      checked,
      omitted,
      start,
      customPlans: Array.from(planMap.values()),
      customPlanTicks,
      aiChats,
      deleted: { items: delItems, plans: delPlans }
    };
  }

  async function syncNow(opts) {
    opts = opts || {};
    const token = sanitizeToken(opts.tokenOverride || ctx.safeGet(TOKEN_KEY, ""));
    if (!token) {
      updateSyncUI("idle");
      if (!opts.silent) ctx.showToast("اول توکن رایگان GitHub را وارد کن!");
      return { ok: false };
    }
    if (isSyncing) return { ok: false, busy: true };

    if (token.startsWith("github_pat_")) {
      const msg = "این توکن از نوع Fine-grained (شروع با github_pat_) است و GitHub روی آن اجازه ساخت Gist نمی‌دهد! حتماً از لینک «ساخت توکن کلاسیک» بالا یک توکن Classic (شروع با ghp_) با تیک gist بساز.";
      updateSyncUI("err", msg);
      if (!opts.silent) ctx.showToast("❌ توکن باید از نوع Classic (شروع با ghp_) باشد!");
      return { ok: false, error: msg };
    }

    isSyncing = true;
    updateSyncUI("syncing", opts.silent ? "همگام‌سازی خودکار..." : "در حال دریافت و ادغام با ابر GitHub...");

    try {
      let userLogin = getMeta().userLogin;

      const localPack = Object.assign({}, ctx.exportPayload(), {
        updatedAt: Math.max(lastLocalChangeAt, getMeta().lastSyncAt || 0),
        deleted: getDeletedMap()
      });

      const existing = await findExistingGist(token);
      let merged = localPack;
      let gistId = existing ? existing.id : "";

      if (existing) {
        if (existing.owner && existing.owner.login) userLogin = existing.owner.login;
        const remotePack = await readGistContent(existing);
        merged = mergePayloads(localPack, remotePack);
        // ذخیره نسخه ادغام‌شده روی ابر
        const patched = await ghFetch(token, `${GH_API}/gists/${encodeURIComponent(gistId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            description: GIST_DESC,
            files: {
              [GIST_FILENAME]: { content: JSON.stringify(merged) }
            }
          })
        });
        if (patched && patched.owner && patched.owner.login) userLogin = patched.owner.login;
      } else {
        const created = await ghFetch(token, `${GH_API}/gists`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            description: GIST_DESC,
            public: false,
            files: {
              [GIST_FILENAME]: { content: JSON.stringify(merged) }
            }
          })
        });
        gistId = created.id;
        if (created && created.owner && created.owner.login) userLogin = created.owner.login;
        ctx.safeSet(GIST_KEY, gistId);
      }

      // اعمال نتیجه ادغام‌شده روی همین دستگاه بدون پاک کردن چیزی
      ctx.safeSet(DELETED_KEY, merged.deleted || { items: {}, plans: {} });
      ctx.applyPayload(merged);

      const now = Date.now();
      saveMeta({ userLogin, lastSyncAt: now });
      updateSyncUI("ok");

      if (!opts.silent) {
        ctx.showToast(`☁️ همگام‌سازی انجام شد! (${ctx.toFa((merged.library || []).length)} فصل/کتاب همگام است)`);
      }
      return { ok: true, count: (merged.library || []).length, gistId, userLogin };
    } catch (err) {
      const msg = diagnoseGhError(err && err.httpStatus, err && err.message, token);
      updateSyncUI("err", msg);
      if (!opts.silent) ctx.showToast("❌ " + msg);
      return { ok: false, error: msg };
    } finally {
      isSyncing = false;
    }
  }

  function scheduleAutoSync() {
    lastLocalChangeAt = Date.now();
    const token = sanitizeToken(ctx.safeGet(TOKEN_KEY, ""));
    const meta = getMeta();
    if (!token || !meta.autoSync) return;
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      syncNow({ silent: true });
    }, 3500);
  }

  function openSyncModal() {
    const modal = document.getElementById("syncModal");
    const inpToken = document.getElementById("inpGhToken");
    const chkAuto = document.getElementById("chkAutoSync");
    if (inpToken) inpToken.value = sanitizeToken(ctx.safeGet(TOKEN_KEY, ""));
    if (chkAuto) chkAuto.checked = !!getMeta().autoSync;
    updateSyncUI();
    if (modal) modal.classList.add("open");
  }

  function init(deps) {
    ctx = Object.assign(ctx, deps || {});

    const btnOpen = document.getElementById("btnOpenSync");
    const btnClose = document.getElementById("btnCloseSyncModal");
    const btnConnect = document.getElementById("btnConnectSync");
    const btnNow = document.getElementById("btnSyncNow");
    const btnDisc = document.getElementById("btnDisconnectSync");
    const btnToggleTok = document.getElementById("btnToggleGhToken");
    const inpToken = document.getElementById("inpGhToken");
    const chkAuto = document.getElementById("chkAutoSync");

    if (btnOpen) btnOpen.onclick = openSyncModal;
    if (btnClose) btnClose.onclick = () => document.getElementById("syncModal").classList.remove("open");

    if (btnToggleTok && inpToken) {
      btnToggleTok.onclick = () => {
        const isPwd = inpToken.type === "password";
        inpToken.type = isPwd ? "text" : "password";
        btnToggleTok.textContent = isPwd ? "🙈" : "👁️";
      };
    }

    if (chkAuto) {
      chkAuto.checked = !!getMeta().autoSync;
      chkAuto.onchange = () => {
        saveMeta({ autoSync: chkAuto.checked });
        ctx.showToast(chkAuto.checked ? "☁️ همگام‌سازی خودکار روشن شد." : "همگام‌سازی خودکار خاموش شد (دستی فعال است).");
      };
    }

    if (btnConnect) {
      btnConnect.onclick = async () => {
        const tok = sanitizeToken(inpToken ? inpToken.value : "");
        if (!tok) {
          ctx.showToast("اول توکن GitHub را در کادر بالا پیست کن!");
          if (inpToken) inpToken.focus();
          return;
        }
        if (inpToken) inpToken.value = tok;
        ctx.safeSet(TOKEN_KEY, tok);
        const res = await syncNow({ verifyUser: true, tokenOverride: tok });
        if (res.ok) {
          const det = document.getElementById("syncSetupDetails");
          if (det) det.open = false;
        }
      };
    }

    if (btnNow) {
      btnNow.onclick = () => syncNow({ silent: false });
    }

    if (btnDisc) {
      btnDisc.onclick = () => {
        if (!confirm("اتصال همگام‌سازی ابری در این دستگاه قطع شود؟ (کتاب‌های محلی و ابری دست‌نخورده می‌مانند)")) return;
        ctx.safeSet(TOKEN_KEY, "");
        ctx.safeSet(GIST_KEY, "");
        saveMeta({ userLogin: "", lastSyncAt: 0 });
        if (inpToken) inpToken.value = "";
        updateSyncUI("idle");
        ctx.showToast("اتصال ابری در این دستگاه قطع شد.");
      };
    }

    updateSyncUI();

    // هنگام باز شدن برنامه، اگر متصل بود و همگام‌سازی خودکار روشن بود، یک‌بار بی‌صدا آپدیت بگیر
    const savedTok = sanitizeToken(ctx.safeGet(TOKEN_KEY, ""));
    if (savedTok && getMeta().autoSync) {
      setTimeout(() => syncNow({ silent: true }), 900);
    }

    window.addEventListener("online", () => {
      if (sanitizeToken(ctx.safeGet(TOKEN_KEY, "")) && getMeta().autoSync) {
        syncNow({ silent: true });
      }
    });
  }

  KP.sync = {
    init,
    syncNow,
    scheduleAutoSync,
    openSyncModal,
    markItemDeleted,
    clearItemDeleted,
    markPlanDeleted,
    mergePayloads
  };
})(window);
