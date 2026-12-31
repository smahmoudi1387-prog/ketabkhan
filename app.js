(function (global) {
  "use strict";

  const KP = (global.Ketabkhan = global.Ketabkhan || {});
  const { UNITS, J_MONTHS, J_DAYS, SCHEDULE, toFa, calcJalali, calcJalaliParts, formatJalali, jalaliDiffDays } = KP;

  /* ===== کلیدهای سازگار با نسخه‌های قبلی (اطلاعات قبلی حفظ می‌شود!) ===== */
  const LIB_KEY = "zv_library_v1";
  const CHK_KEY = "zaban30_checked_v2";
  const OMIT_KEY = "zaban30_omitted_v2";
  const START_KEY = "zaban30_start_v2";
  const THEME_KEY = "kp_theme_v1";
  const FONT_KEY = "kp_font_v1";
  const PREFS_KEY = "kp_reader_prefs_v1";
  const LAST_KEY = "kp_last_opened_v1";
  const PLANS_KEY = "kp_custom_plans_v1";
  const PLAN_TICKS_KEY = "kp_custom_plan_ticks_v1";

  let library = [];
  let checkedMap = {};
  let omittedSet = new Set();
  let startCfg = { month: 9, day: 11 }; // پیش‌فرض: ۱۱ دی
  let customPlans = [];
  let customPlanTicks = {};
  let activeTab = "today";
  let engSubTab = "all";
  let engSearchQuery = "";
  let bookSearchQuery = "";
  let bookOnlyBookmarked = false;
  let selectedBookTitle = null;
  let currentItem = null;
  let currentTodayDay = 1;
  const themeList = ["light", "sepia", "dark"];
  let currentTheme = "light";
  let readerFont = 16;
  let readerPrefs = { lineHeight: 1.95, width: "normal", justify: false, ruler: false };
  let focusMode = false;
  let penMode = false;
  let penColor = "yellow";
  let chapterFindHits = [];
  let chapterFindIdx = -1;

  let speechQueue = [], isSpeaking = false;
  let examTimerId = null, examSecLeft = 0, examSubmitted = false, examAnswers = {};

  // تایمر تمرکز مطالعه (پومودورو ۲۵ دقیقه‌ای)
  let studyTimerId = null, studySecLeft = 25 * 60, studyRunning = false;

  // وضعیت قلم هایلایتر
  let pendingSelection = null; // { text, sectionId, range }
  let activeHlEdit = null; // { itemId, hlId }
  let notebookScopeItemId = null;
  let notebookColorFilter = "all";
  let flashcardKeyHandler = null;
  let scrollSaveTm = null;
  let activePdfObjectUrl = null;
  let pendingPdfFile = null;

  /* ===== ذخیره و بازیابی آفلاین فایل‌های PDF در IndexedDB ===== */
  const PDF_DB_NAME = "ketabkhan_pdf_store_v1";
  const PDF_STORE = "pdfs";

  function openPdfDb() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("مرورگر از IndexedDB پشتیبانی نمی‌کند."));
        return;
      }
      const req = indexedDB.open(PDF_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PDF_STORE)) {
          db.createObjectStore(PDF_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("خطا در باز کردن پایگاه داده PDF"));
    });
  }

  async function savePdfBlob(id, blob) {
    const db = await openPdfDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_STORE, "readwrite");
      tx.objectStore(PDF_STORE).put({ id, blob, updatedAt: Date.now() });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error("خطا در ذخیره PDF")); };
    });
  }

  async function getPdfBlob(id) {
    const db = await openPdfDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_STORE, "readonly");
      const req = tx.objectStore(PDF_STORE).get(id);
      req.onsuccess = () => {
        const rec = req.result;
        db.close();
        resolve(rec && rec.blob ? rec.blob : null);
      };
      req.onerror = () => { db.close(); reject(req.error || new Error("خطا در خواندن PDF")); };
    });
  }

  async function deletePdfBlob(id) {
    try {
      const db = await openPdfDb();
      return await new Promise(resolve => {
        const tx = db.transaction(PDF_STORE, "readwrite");
        tx.objectStore(PDF_STORE).delete(id);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); resolve(); };
      });
    } catch (e) {}
  }

  function revokeActivePdfUrl() {
    if (activePdfObjectUrl) {
      try { URL.revokeObjectURL(activePdfObjectUrl); } catch (e) {}
      activePdfObjectUrl = null;
    }
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return toFa(n) + " B";
    if (n < 1024 * 1024) return toFa((n / 1024).toFixed(1)) + " KB";
    return toFa((n / (1024 * 1024)).toFixed(1)) + " MB";
  }

  let isApplyingRemoteSync = false;
  function isSyncableKey(k) {
    return k === LIB_KEY || k === CHK_KEY || k === OMIT_KEY || k === START_KEY ||
      k === PLANS_KEY || k === PLAN_TICKS_KEY || k === "kp_ai_chats_v1" ||
      String(k || "").startsWith("zv_prog_");
  }
  function safeGet(k, fb) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; } }
  function safeSet(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
    if (!isApplyingRemoteSync && isSyncableKey(k) && KP.sync && typeof KP.sync.scheduleAutoSync === "function") {
      KP.sync.scheduleAutoSync();
    }
  }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
  function formatRich(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<span class="en">$1</span>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\n/g, "<br>");
  }
  function showToast(msg) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg; t.classList.add("show");
    clearTimeout(t._tm); t._tm = setTimeout(() => t.classList.remove("show"), 2700);
  }
  function copyTextReliable(text, fallbackArea) {
    if (fallbackArea) { fallbackArea.value = text; fallbackArea.select(); }
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast("✅ کپی شد!")).catch(() => showToast(ok ? "✅ کپی شد!" : "متن آماده کپی است."));
    } else {
      showToast(ok ? "✅ کپی شد!" : "متن آماده کپی است.");
    }
  }

  function updateAiContext() {
    if (KP.ai && typeof KP.ai.updateContext === "function") KP.ai.updateContext();
  }

  /* ===== تم، فونت، فاصله خطوط، عرض صفحه، خط‌کش مطالعه، قلم و حالت تمرکز ===== */
  function applyTheme(t) {
    currentTheme = t;
    document.body.classList.remove("theme-sepia", "theme-dark");
    if (t === "sepia") document.body.classList.add("theme-sepia");
    if (t === "dark") document.body.classList.add("theme-dark");
    safeSet(THEME_KEY, t);
    const lbl = t === "sepia" ? "📜 کرم" : t === "dark" ? "🖤 شب OLED" : "☀️ روشن";
    const btn = document.getElementById("btnTheme");
    if (btn) btn.textContent = lbl;
  }
  function applyFont(px) {
    readerFont = Math.max(13, Math.min(26, px));
    document.documentElement.style.setProperty("--reader-size", readerFont + "px");
    safeSet(FONT_KEY, readerFont);
  }
  function applyReaderPrefs(prefs) {
    readerPrefs = Object.assign({ lineHeight: 1.95, width: "normal", justify: false, ruler: false }, prefs || {});
    document.documentElement.style.setProperty("--reader-line", String(readerPrefs.lineHeight));
    document.body.classList.remove("reader-width-narrow", "reader-width-normal", "reader-width-wide");
    document.body.classList.add("reader-width-" + readerPrefs.width);
    document.body.classList.toggle("reader-justify", !!readerPrefs.justify);
    document.body.classList.toggle("ruler-on", !!readerPrefs.ruler && !!currentItem);
    safeSet(PREFS_KEY, readerPrefs);
  }
  function setFocusMode(on) {
    focusMode = !!on;
    document.body.classList.toggle("focus-mode", focusMode);
  }
  function setPenMode(on) {
    penMode = !!on;
    document.body.classList.toggle("pen-mode", penMode);
    const btn = document.getElementById("btnTogglePen");
    if (btn) btn.classList.toggle("btn-primary", penMode);
    if (penMode) hideHlToolbar();
  }
  function closeTocDrawer() {
    const dr = document.getElementById("tocDrawer");
    if (dr) dr.classList.remove("open");
  }

  /* ===== سیستم صوتی ضدباگ ===== */
  function stopSpeech() {
    speechQueue = []; isSpeaking = false;
    try { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); } catch (e) {}
  }
  function speakText(text, rate) {
    rate = rate || 1;
    if (!text || !("speechSynthesis" in window)) {
      showToast("مرورگر از پخش صدا پشتیبانی نمی‌کند؛ از 🌐 استفاده کن.");
      return;
    }
    stopSpeech();
    const vs = window.speechSynthesis.getVoices() || [];
    const enV = vs.find(v => v.lang === "en-US") || vs.find(v => v.lang && v.lang.toLowerCase().startsWith("en"));
    if (vs.length > 0 && !enV) showToast("صدای انگلیسی نصب نیست؛ از دکمه 🌐 استفاده کن.");
    const parts = String(text).match(/[^.!?]+[.!?]*/g) || [String(text)];
    speechQueue = parts.map(p => p.trim()).filter(Boolean);
    isSpeaking = true;
    function next() {
      if (!isSpeaking || !speechQueue.length) { isSpeaking = false; return; }
      const u = new SpeechSynthesisUtterance(speechQueue.shift());
      u.lang = enV ? enV.lang : "en-US";
      if (enV) u.voice = enV;
      u.rate = rate;
      u.onend = () => { if (isSpeaking) next(); };
      u.onerror = () => { isSpeaking = false; };
      window.speechSynthesis.speak(u);
    }
    next();
  }
  function gTrans(w) { return "https://translate.google.com/?sl=en&tl=fa&text=" + encodeURIComponent(w) + "&op=translate"; }

  /* ===== پیشرفت، نشانک‌ها، هایلایت‌ها و آمار ===== */
  function getProg(id) {
    const p = safeGet("zv_prog_" + id, null) || {};
    if (!p.known) p.known = {};
    if (!p.hard) p.hard = {};
    if (!p.wrong) p.wrong = {};
    if (!p.notes) p.notes = {};
    if (!Array.isArray(p.highlights)) p.highlights = [];
    return p;
  }
  function saveProg(id, p) { safeSet("zv_prog_" + id, p); }

  function estimateReadMinutes(item) {
    const chunks = [];
    (item.sections || []).forEach(s => {
      if (s.summary) chunks.push(s.summary);
      if (s.fullText) chunks.push(s.fullText);
      if (s.confirm) chunks.push(s.confirm);
      if (s.critique) chunks.push(s.critique);
      if (s.complement) chunks.push(s.complement);
    });
    const words = chunks.join(" ").trim().split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(words / 180));
  }

  function countAllHighlights() {
    let total = 0;
    library.forEach(item => {
      const p = getProg(item.id);
      total += (p.highlights || []).length;
      if (p.unitNote && p.unitNote.trim()) total += 1;
    });
    return total;
  }

  /* ===== قلم هایلایتر (انتخاب متن + ذخیره + بازسازی روی DOM + پاپ‌اور یادداشت) ===== */
  function hideHlToolbar() {
    const tb = document.getElementById("hlToolbar");
    if (tb) tb.classList.remove("open");
    pendingSelection = null;
  }

  function hideHlPopover() {
    const pop = document.getElementById("hlPopover");
    if (pop) pop.classList.remove("open");
    activeHlEdit = null;
  }

  function updateReaderHlBadge() {
    const b = document.getElementById("btnChapterHighlights");
    if (!b || !currentItem) return;
    const p = getProg(currentItem.id);
    const n = (p.highlights || []).length;
    b.textContent = n ? `🖍️ نکات (${toFa(n)})` : "🖍️ نکات";
  }

  function wrapSnippetInContainer(container, hl) {
    if (!container || !hl || !hl.text) return false;
    const needle = hl.text.trim();
    if (needle.length < 2) return false;

    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest("mark.hl, button, input, textarea, select, script, style, .no-print")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let node;
    while ((node = walker.nextNode())) {
      const idx = node.nodeValue.indexOf(needle);
      if (idx !== -1) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + needle.length);
        const mark = document.createElement("mark");
        mark.className = "hl hl-" + (hl.color || "yellow");
        mark.dataset.hlId = hl.id;
        if (hl.note && hl.note.trim()) mark.dataset.hasNote = "1";
        mark.title = hl.note && hl.note.trim() ? "📝 " + hl.note : "برای یادداشت یا حذف کلیک کن";
        try {
          range.surroundContents(mark);
          return true;
        } catch (e) {
          return false;
        }
      }
    }
    return false;
  }

  function applySavedHighlights(root, item) {
    if (!root || !item) return;
    const p = getProg(item.id);
    (p.highlights || []).forEach(hl => {
      const target = (hl.sectionId && root.querySelector("#" + CSS.escape(hl.sectionId))) || root;
      if (!wrapSnippetInContainer(target, hl) && target !== root) {
        wrapSnippetInContainer(root, hl);
      }
    });
    updateReaderHlBadge();
  }

  function createHighlightFromPending(color, openNoteAfter) {
    if (!currentItem || !pendingSelection || !pendingSelection.text) return;
    const text = pendingSelection.text.trim();
    if (text.length < 2) return;

    const p = getProg(currentItem.id);
    const hl = {
      id: "hl_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
      text: text.slice(0, 420),
      color: color || "yellow",
      note: "",
      sectionId: pendingSelection.sectionId || "",
      createdAt: Date.now()
    };
    p.highlights.push(hl);
    saveProg(currentItem.id, p);

    const root = document.getElementById("appRoot");
    const target = (hl.sectionId && root && root.querySelector("#" + CSS.escape(hl.sectionId))) || root;
    const wrapped = wrapSnippetInContainer(target, hl) || (target !== root && wrapSnippetInContainer(root, hl));

    const sel = window.getSelection();
    if (sel) { try { sel.removeAllRanges(); } catch (e) {} }
    hideHlToolbar();
    updateReaderHlBadge();

    if (openNoteAfter) {
      const markEl = root && root.querySelector(`mark[data-hl-id="${hl.id}"]`);
      openHlPopover(currentItem.id, hl.id, markEl);
    } else {
      showToast(wrapped ? "🖍️ هایلایت ذخیره شد! (برای افزودن یادداشت رویش کلیک کن)" : "🖍️ در دفترچه نکات این فصل ذخیره شد!");
    }
  }

  function openHlPopover(itemId, hlId, anchorEl) {
    const p = getProg(itemId);
    const hl = (p.highlights || []).find(x => x.id === hlId);
    if (!hl) return;
    activeHlEdit = { itemId, hlId };

    const pop = document.getElementById("hlPopover");
    const quoteEl = document.getElementById("hlPopQuote");
    const noteEl = document.getElementById("hlPopNote");
    if (!pop || !quoteEl || !noteEl) return;

    quoteEl.textContent = "«" + hl.text + "»";
    noteEl.value = hl.note || "";
    pop.classList.add("open");

    const rect = anchorEl ? anchorEl.getBoundingClientRect() : { top: 120, bottom: 150, left: window.innerWidth / 2 - 140 };
    const popW = Math.min(290, window.innerWidth - 20);
    const left = Math.max(10, Math.min(window.innerWidth - popW - 10, rect.left));
    const top = (rect.bottom + 210 < window.innerHeight) ? (rect.bottom + 8) : Math.max(12, rect.top - 200);
    pop.style.left = left + "px";
    pop.style.top = top + "px";
    noteEl.focus();
  }

  function checkTextSelectionForToolbar() {
    if (!currentItem) { hideHlToolbar(); return; }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      hideHlToolbar();
      return;
    }
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < 2) { hideHlToolbar(); return; }

    const range = sel.getRangeAt(0);
    const commonEl = range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
    if (!commonEl || !commonEl.closest("#appRoot .reader-text") || commonEl.closest("input, textarea, button, .no-print")) {
      hideHlToolbar();
      return;
    }

    const secEl = commonEl.closest("section[id], div[id]");
    pendingSelection = {
      text,
      sectionId: secEl ? secEl.id : "",
      range: range.cloneRange()
    };

    // اگر حالت «قلم هایلایتر فعال» روشن است، همان لحظه با یک کشیدن فوری هایلایت کن!
    if (penMode) {
      createHighlightFromPending(penColor, false);
      return;
    }

    const rect = range.getBoundingClientRect();
    const tb = document.getElementById("hlToolbar");
    const speakBtn = document.getElementById("btnHlSpeak");
    if (!tb) return;

    if (speakBtn) {
      const hasEn = /[a-zA-Z]{2,}/.test(text);
      speakBtn.classList.toggle("hidden", !hasEn);
    }

    tb.classList.add("open");
    const tbW = tb.offsetWidth || 260;
    const tbH = tb.offsetHeight || 40;
    const left = Math.max(10, Math.min(window.innerWidth - tbW - 10, rect.left + (rect.width - tbW) / 2));
    const top = rect.top - tbH - 10 > 8 ? (rect.top - tbH - 10) : Math.min(window.innerHeight - tbH - 10, rect.bottom + 10);
    tb.style.left = left + "px";
    tb.style.top = top + "px";
  }

  /* ===== دفترچه هایلایت‌ها و یادداشت‌ها (Kindle Notebook / Readwise style) ===== */
  function openNotebookModal(scopeItemId) {
    notebookScopeItemId = scopeItemId || null;
    notebookColorFilter = "all";
    renderNotebookModal();
    document.getElementById("notebookModal").classList.add("open");
  }

  function renderNotebookModal() {
    const titleEl = document.getElementById("nbTitle");
    const bodyEl = document.getElementById("nbBody");
    const filtersWrap = document.getElementById("nbColorFilters");
    if (!bodyEl) return;

    filtersWrap.querySelectorAll("[data-nb-color]").forEach(b => {
      b.classList.toggle("btn-primary", b.dataset.nbColor === notebookColorFilter);
    });

    const targetItems = notebookScopeItemId
      ? library.filter(x => x.id === notebookScopeItemId)
      : library.slice();

    if (notebookScopeItemId && currentItem && !targetItems.length) {
      targetItems.push(currentItem);
    }

    if (titleEl) {
      titleEl.textContent = notebookScopeItemId && targetItems[0]
        ? `🖍️ نکات و هایلایت‌های «${targetItems[0].unit}»`
        : "🖍️ دفترچه کل هایلایت‌ها و یادداشت‌های کتابخانه";
    }

    const entries = [];
    targetItems.forEach(item => {
      const p = getProg(item.id);
      const hls = (p.highlights || []).filter(h => notebookColorFilter === "all" || h.color === notebookColorFilter);
      const hasUnitNote = notebookColorFilter === "all" && p.unitNote && p.unitNote.trim();
      if (hls.length || hasUnitNote) {
        entries.push({ item, highlights: hls, unitNote: hasUnitNote ? p.unitNote.trim() : "" });
      }
    });

    bodyEl.innerHTML = "";
    if (notebookScopeItemId) {
      const sw = document.createElement("div");
      sw.style.marginBottom = "10px";
      const btnAll = document.createElement("button");
      btnAll.type = "button";
      btnAll.className = "btn btn-sm";
      btnAll.textContent = "📚 نمایش نکات همه فصل‌های کتابخانه";
      btnAll.onclick = () => { notebookScopeItemId = null; renderNotebookModal(); };
      sw.appendChild(btnAll);
      bodyEl.appendChild(sw);
    }

    if (!entries.length) {
      bodyEl.innerHTML += `
        <div style="text-align:center; padding:26px 12px; color:var(--muted);">
          <div style="font-size:2rem; margin-bottom:6px;">🖍️</div>
          <strong>هنوز هایلایت یا یادداشتی ثبت نشده!</strong><br>
          <span style="font-size:0.84rem;">داخل هر فصل (زبان یا کتاب مطالعه) هر جمله‌ای را با ماوس یا لمس انتخاب کن تا قلم هایلایتر ۴ رنگ و دکمه یادداشت ظاهر شود.</span>
        </div>`;
      return;
    }

    entries.forEach(({ item, highlights, unitNote }) => {
      const grp = document.createElement("div");
      grp.style.marginBottom = "16px";
      const head = document.createElement("div");
      head.style.display = "flex"; head.style.justifyContent = "space-between"; head.style.alignItems = "center"; head.style.gap = "8px"; head.style.marginBottom = "8px";
      head.innerHTML = `<div><span class="badge ${item.mode === "book" ? "b-amber" : "b-green"}">${esc(item.book)}</span> <strong>${esc(item.unit)}</strong></div>`;
      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "btn btn-sm";
      jumpBtn.textContent = "📖 رفتن به فصل";
      jumpBtn.onclick = () => {
        document.getElementById("notebookModal").classList.remove("open");
        openItem(item);
      };
      head.appendChild(jumpBtn);
      grp.appendChild(head);

      if (unitNote) {
        const un = document.createElement("div");
        un.className = "box-blue";
        un.innerHTML = `<strong>📝 یادداشت کلی فصل:</strong><div style="margin-top:3px;">${formatRich(unitNote)}</div>`;
        grp.appendChild(un);
      }

      highlights.forEach(hl => {
        const card = document.createElement("div");
        card.className = "hl-item-card c-" + (hl.color || "yellow");
        card.innerHTML = `
          <div style="font-size:0.9rem;">«${esc(hl.text)}»</div>
          ${hl.note ? `<div style="margin-top:6px; font-size:0.83rem; color:var(--primary-2);">📝 ${formatRich(hl.note)}</div>` : ""}
          <div class="btn-row" style="margin-top:7px; justify-content:flex-end;">
            <button type="button" class="btn btn-sm" data-nb-ai="1">🤖 توضیح AI</button>
            <button type="button" class="btn btn-danger btn-sm" data-nb-del="1">🗑️ حذف</button>
          </div>`;
        card.querySelector("[data-nb-ai]").onclick = () => {
          document.getElementById("notebookModal").classList.remove("open");
          if (KP.ai && KP.ai.askSelection) KP.ai.askSelection(hl.text);
        };
        card.querySelector("[data-nb-del]").onclick = () => {
          const p = getProg(item.id);
          p.highlights = (p.highlights || []).filter(x => x.id !== hl.id);
          saveProg(item.id, p);
          if (currentItem && currentItem.id === item.id) {
            const m = document.querySelector(`mark[data-hl-id="${hl.id}"]`);
            if (m && m.parentNode) m.replaceWith(document.createTextNode(m.textContent));
            updateReaderHlBadge();
          }
          renderNotebookModal();
        };
        grp.appendChild(card);
      });
      bodyEl.appendChild(grp);
    });
  }

  function compileNotebookText() {
    const targetItems = notebookScopeItemId
      ? library.filter(x => x.id === notebookScopeItemId)
      : library.slice();
    const lines = ["=== دفترچه نکات و هایلایت‌های Ketabkhan Pro ==="];
    targetItems.forEach(item => {
      const p = getProg(item.id);
      const hls = (p.highlights || []).filter(h => notebookColorFilter === "all" || h.color === notebookColorFilter);
      const note = notebookColorFilter === "all" ? (p.unitNote || "").trim() : "";
      if (!hls.length && !note) return;
      lines.push(`\n## ${item.book} — ${item.unit}`);
      if (note) lines.push(`یادداشت فصل: ${note}`);
      hls.forEach((h, i) => {
        lines.push(`${i + 1}) «${h.text}»` + (h.note ? `\n   یادداشت: ${h.note}` : ""));
      });
    });
    return lines.join("\n");
  }

  /* ===== پنل تنظیمات خواندن (Aa شبیه فیدیبو و کیندل — با تم OLED و خط‌کش مطالعه) ===== */
  function buildComfortControl() {
    const wrap = document.createElement("div");
    wrap.className = "comfort-wrap";
    wrap.innerHTML = `
      <button type="button" class="btn btn-sm" id="btnComfortToggle" title="تنظیمات فونت، عرض صفحه، خط‌کش و حالت تمرکز">Aa خواندن</button>
      <div class="comfort-popover" id="comfortPop">
        <div class="comfort-row">
          <span>اندازه متن</span>
          <div class="btn-row">
            <button type="button" class="btn btn-sm" id="cfFDec">A-</button>
            <strong id="cfFVal" style="min-width:34px; text-align:center;">${toFa(readerFont)}</strong>
            <button type="button" class="btn btn-sm" id="cfFInc">A+</button>
          </div>
        </div>
        <div class="comfort-row">
          <span>فاصله خطوط</span>
          <div class="seg-group">
            <button type="button" class="seg-btn ${readerPrefs.lineHeight === 1.65 ? "active" : ""}" data-lh="1.65">فشرده</button>
            <button type="button" class="seg-btn ${readerPrefs.lineHeight === 1.95 ? "active" : ""}" data-lh="1.95">متعادل</button>
            <button type="button" class="seg-btn ${readerPrefs.lineHeight === 2.25 ? "active" : ""}" data-lh="2.25">راحت</button>
          </div>
        </div>
        <div class="comfort-row">
          <span>عرض صفحه</span>
          <div class="seg-group">
            <button type="button" class="seg-btn ${readerPrefs.width === "narrow" ? "active" : ""}" data-rw="narrow">کتابی</button>
            <button type="button" class="seg-btn ${readerPrefs.width === "normal" ? "active" : ""}" data-rw="normal">عادی</button>
            <button type="button" class="seg-btn ${readerPrefs.width === "wide" ? "active" : ""}" data-rw="wide">عریض</button>
          </div>
        </div>
        <div class="comfort-row">
          <span>تراز متن</span>
          <div class="seg-group">
            <button type="button" class="seg-btn ${!readerPrefs.justify ? "active" : ""}" data-jt="0">راست‌چین</button>
            <button type="button" class="seg-btn ${readerPrefs.justify ? "active" : ""}" data-jt="1">هم‌تراز کتابی</button>
          </div>
        </div>
        <div class="comfort-row">
          <span>تم چشم‌نواز</span>
          <div class="seg-group">
            <button type="button" class="seg-btn ${currentTheme === "light" ? "active" : ""}" data-th="light">☀️ روشن</button>
            <button type="button" class="seg-btn ${currentTheme === "sepia" ? "active" : ""}" data-th="sepia">📜 کرم</button>
            <button type="button" class="seg-btn ${currentTheme === "dark" ? "active" : ""}" data-th="dark">🖤 OLED</button>
          </div>
        </div>
        <button type="button" class="btn btn-sm ${readerPrefs.ruler ? "btn-primary" : ""}" id="cfRuler" style="width:100%; justify-content:center;">
          ${readerPrefs.ruler ? "📏 خاموش کردن خط‌کش مطالعه" : "📏 خط‌کش تمرکز چشم روی خط"}
        </button>
        <button type="button" class="btn btn-sm ${focusMode ? "btn-primary" : ""}" id="cfFocus" style="width:100%; justify-content:center;">
          ${focusMode ? "✖ خروج از حالت تمرکز" : "🎯 حالت تمرکز تمام‌صفحه"}
        </button>
      </div>`;

    const pop = wrap.querySelector("#comfortPop");
    wrap.querySelector("#btnComfortToggle").onclick = e => {
      e.stopPropagation();
      pop.classList.toggle("open");
    };
    pop.onclick = e => e.stopPropagation();

    wrap.querySelector("#cfFDec").onclick = () => {
      applyFont(readerFont - 1);
      wrap.querySelector("#cfFVal").textContent = toFa(readerFont);
    };
    wrap.querySelector("#cfFInc").onclick = () => {
      applyFont(readerFont + 1);
      wrap.querySelector("#cfFVal").textContent = toFa(readerFont);
    };
    wrap.querySelectorAll("[data-lh]").forEach(b => {
      b.onclick = () => {
        applyReaderPrefs(Object.assign({}, readerPrefs, { lineHeight: parseFloat(b.dataset.lh) }));
        wrap.querySelectorAll("[data-lh]").forEach(x => x.classList.remove("active"));
        b.classList.add("active");
      };
    });
    wrap.querySelectorAll("[data-rw]").forEach(b => {
      b.onclick = () => {
        applyReaderPrefs(Object.assign({}, readerPrefs, { width: b.dataset.rw }));
        wrap.querySelectorAll("[data-rw]").forEach(x => x.classList.remove("active"));
        b.classList.add("active");
      };
    });
    wrap.querySelectorAll("[data-jt]").forEach(b => {
      b.onclick = () => {
        applyReaderPrefs(Object.assign({}, readerPrefs, { justify: b.dataset.jt === "1" }));
        wrap.querySelectorAll("[data-jt]").forEach(x => x.classList.remove("active"));
        b.classList.add("active");
      };
    });
    wrap.querySelectorAll("[data-th]").forEach(b => {
      b.onclick = () => {
        applyTheme(b.dataset.th);
        wrap.querySelectorAll("[data-th]").forEach(x => x.classList.remove("active"));
        b.classList.add("active");
      };
    });
    wrap.querySelector("#cfRuler").onclick = function () {
      const next = !readerPrefs.ruler;
      applyReaderPrefs(Object.assign({}, readerPrefs, { ruler: next }));
      this.classList.toggle("btn-primary", next);
      this.textContent = next ? "📏 خاموش کردن خط‌کش مطالعه" : "📏 خط‌کش تمرکز چشم روی خط";
    };
    wrap.querySelector("#cfFocus").onclick = function () {
      setFocusMode(!focusMode);
      this.classList.toggle("btn-primary", focusMode);
      this.textContent = focusMode ? "✖ خروج از حالت تمرکز" : "🎯 حالت تمرکز تمام‌صفحه";
      pop.classList.remove("open");
    };
    return wrap;
  }

  /* ===== نوار حالت قلم هایلایتر فعال + نوار جستجوی داخل متن فصل ===== */
  function clearChapterFindMarks(root) {
    if (!root) return;
    root.querySelectorAll("mark.find-hit").forEach(m => {
      const parent = m.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(m.textContent), m);
        parent.normalize();
      }
    });
    chapterFindHits = [];
    chapterFindIdx = -1;
  }

  function focusFindHit(index) {
    if (!chapterFindHits.length) return;
    chapterFindHits.forEach(h => h.classList.remove("current"));
    chapterFindIdx = (index + chapterFindHits.length) % chapterFindHits.length;
    const hit = chapterFindHits[chapterFindIdx];
    hit.classList.add("current");
    const det = hit.closest("details");
    if (det) det.open = true;
    hit.scrollIntoView({ behavior: "smooth", block: "center" });
    const cnt = document.getElementById("chapterFindCount");
    if (cnt) cnt.textContent = `${toFa(chapterFindIdx + 1)} / ${toFa(chapterFindHits.length)}`;
  }

  function runChapterFind(root, rawQuery) {
    clearChapterFindMarks(root);
    const cnt = document.getElementById("chapterFindCount");
    const q = String(rawQuery || "").trim();
    if (q.length < 2) {
      if (cnt) cnt.textContent = "";
      return;
    }
    const qLow = q.toLowerCase();
    const textNodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p || !p.closest(".reader-text") || p.closest(".no-print, button, input, textarea, script, style, mark.find-hit")) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.toLowerCase().includes(qLow) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    let n;
    while ((n = walker.nextNode())) textNodes.push(n);

    textNodes.forEach(node => {
      const val = node.nodeValue;
      const low = val.toLowerCase();
      let pos = 0;
      const frag = document.createDocumentFragment();
      while (true) {
        const idx = low.indexOf(qLow, pos);
        if (idx === -1) break;
        if (idx > pos) frag.appendChild(document.createTextNode(val.slice(pos, idx)));
        const mark = document.createElement("mark");
        mark.className = "find-hit";
        mark.textContent = val.slice(idx, idx + q.length);
        frag.appendChild(mark);
        chapterFindHits.push(mark);
        pos = idx + q.length;
      }
      if (pos < val.length) frag.appendChild(document.createTextNode(val.slice(pos)));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });

    if (chapterFindHits.length) {
      focusFindHit(0);
    } else if (cnt) {
      cnt.textContent = "یافت نشد";
    }
  }

  function buildPenAndFindBars(root) {
    const frag = document.createDocumentFragment();

    // نوار قلم فعال
    const penBar = document.createElement("div");
    penBar.className = "pen-bar no-print";
    penBar.innerHTML = `
      <div class="btn-row">
        <span>🖍️ حالت قلم هایلایتر روشن است — روی هر متنی بکش تا فوری هایلایت شود:</span>
        <button type="button" class="pen-dot hl-dot-yellow ${penColor === "yellow" ? "active" : ""}" data-pc="yellow" title="زرد"></button>
        <button type="button" class="pen-dot hl-dot-green ${penColor === "green" ? "active" : ""}" data-pc="green" title="سبز"></button>
        <button type="button" class="pen-dot hl-dot-blue ${penColor === "blue" ? "active" : ""}" data-pc="blue" title="آبی"></button>
        <button type="button" class="pen-dot hl-dot-pink ${penColor === "pink" ? "active" : ""}" data-pc="pink" title="صورتی"></button>
      </div>
      <button type="button" class="btn btn-sm" id="btnPenOff">✖ خاموش کردن قلم</button>`;
    penBar.querySelectorAll("[data-pc]").forEach(b => {
      b.onclick = () => {
        penColor = b.dataset.pc;
        penBar.querySelectorAll("[data-pc]").forEach(x => x.classList.remove("active"));
        b.classList.add("active");
      };
    });
    penBar.querySelector("#btnPenOff").onclick = () => setPenMode(false);
    frag.appendChild(penBar);

    // نوار جستجو داخل فصل
    const findBar = document.createElement("div");
    findBar.className = "chapter-find-bar no-print";
    findBar.id = "chapterFindBar";
    findBar.innerHTML = `
      <span>🔍</span>
      <input type="search" id="inpChapterFind" placeholder="جستجو داخل متن همین فصل (حداقل ۲ حرف)..." />
      <span id="chapterFindCount" style="font-size:0.78rem; color:var(--muted); min-width:54px; text-align:center;"></span>
      <button type="button" class="btn btn-sm" id="btnFindPrev">▶ قبلی</button>
      <button type="button" class="btn btn-sm" id="btnFindNext">بعدی ◀</button>
      <button type="button" class="btn btn-sm" id="btnFindClose">✖</button>`;
    let findTm = null;
    findBar.querySelector("#inpChapterFind").oninput = e => {
      clearTimeout(findTm);
      findTm = setTimeout(() => runChapterFind(root, e.target.value), 180);
    };
    findBar.querySelector("#inpChapterFind").addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); focusFindHit(chapterFindIdx + 1); }
    });
    findBar.querySelector("#btnFindNext").onclick = () => focusFindHit(chapterFindIdx + 1);
    findBar.querySelector("#btnFindPrev").onclick = () => focusFindHit(chapterFindIdx - 1);
    findBar.querySelector("#btnFindClose").onclick = () => {
      findBar.classList.remove("open");
      clearChapterFindMarks(root);
      findBar.querySelector("#inpChapterFind").value = "";
    };
    frag.appendChild(findBar);

    return frag;
  }

  function openTocDrawer(item) {
    const dr = document.getElementById("tocDrawer");
    const list = document.getElementById("tocList");
    const lbl = document.getElementById("tocProgressLbl");
    if (!dr || !list || !item) return;

    const p = getProg(item.id);
    const secDone = p.secDone || {};
    const entries = [];

    if (item.mode === "book") {
      if ((item.characters || []).length) entries.push({ id: "bk-chars", title: "🎭 شناسنامه شخصیت‌ها و مفاهیم", done: false });
      if ((item.timeline || []).length) entries.push({ id: "bk-time", title: "⏳ خط زمانی فصل", done: false });
      (item.sections || []).forEach((s, i) => {
        entries.push({ id: "bk-sec-" + i, title: `${toFa(i + 1)}. ${s.title}`, done: !!secDone[i] });
      });
      if ((item.takeaways || []).length) entries.push({ id: "bk-sum", title: "🧠 جمع‌بندی در ۶۰ ثانیه", done: false });
      if ((item.discussions || []).length) entries.push({ id: "bk-disc", title: "💬 ایستگاه گفتگو", done: false });
    } else {
      if ((item.vocab || []).length) entries.push({ id: "sec-vocab", title: "🟢 بانک کامل لغات", done: false });
      if ((item.grammar || []).length) entries.push({ id: "sec-grammar", title: "🔵 درسنامه گرامر", done: false });
      if ((item.readings || []).length) entries.push({ id: "sec-readings", title: "🟣 تحلیل ریدینگ", done: false });
      if ((item.patterns || []).length) entries.push({ id: "sec-patterns", title: "💬 مکالمه و رایتینگ", done: false });
      if ((item.exercises || []).length) entries.push({ id: "sec-exercises", title: "✍️ حل تمرین‌های PDF", done: false });
      if ((item.traps || []).length) entries.push({ id: "sec-traps", title: "⚠️ تله‌های امتحانی", done: false });
      if ((item.quiz || []).length) entries.push({ id: "sec-quiz", title: "🎯 آزمونک تعاملی", done: false });
      entries.push({ id: "sec-unit-note", title: "📝 یادداشت شخصی فصل", done: false });
      entries.push({ id: "sec-report", title: "📋 گزارش نقاط ضعف", done: false });
    }

    const totalSecs = (item.sections || []).length;
    const doneSecs = (item.sections || []).filter((_, i) => secDone[i]).length;
    if (lbl) {
      lbl.textContent = totalSecs
        ? `پیشرفت زیربخش‌ها: ${toFa(doneSecs)} از ${toFa(totalSecs)}`
        : `${toFa(entries.length)} بخش قابل پرش`;
    }

    list.innerHTML = "";
    entries.forEach(en => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toc-item" + (en.done ? " is-done" : "");
      btn.innerHTML = `<span>${esc(en.title)}</span><span>${en.done ? "✅" : "◀"}</span>`;
      btn.onclick = () => {
        closeTocDrawer();
        const target = document.getElementById(en.id);
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      };
      list.appendChild(btn);
    });
    dr.classList.add("open");
  }

  /* ===== برنامه مطالعه شخصی برای کتاب‌های غیردرسی و سایر کتاب‌های درسی ===== */
  function computeCustomPlanForDay(plan, dayNum) {
    let offset = -1;
    if (plan.startDate && typeof plan.startDate.month === "number" && typeof plan.startDate.day === "number") {
      const targetDate = calcJalaliParts(startCfg.month, startCfg.day, dayNum - 1);
      offset = jalaliDiffDays(plan.startDate.month, plan.startDate.day, targetDate.month, targetDate.day);
    } else {
      const startDay = Math.max(1, parseInt(plan.startDay || 1, 10) || 1);
      offset = dayNum - startDay;
    }
    if (offset < 0) return null;

    const perDay = Math.max(1, parseInt(plan.perDay || 1, 10) || 1);
    const total = Math.max(0, parseInt(plan.total || 0, 10) || 0);

    if (plan.unit === "minute") {
      return {
        label: `مطالعه روزانه «${plan.title}» (${toFa(perDay)} دقیقه)`,
        startNum: 1,
        endNum: perDay,
        minutes: perDay,
        tid: `cp_${plan.id}_d${dayNum}`
      };
    }

    const startNum = offset * perDay + 1;
    if (total > 0 && startNum > total) return null;
    const endNum = total > 0 ? Math.min(total, startNum + perDay - 1) : (startNum + perDay - 1);
    const unitWord = plan.unit === "page" ? "صفحه" : "فصل";
    const rangeTxt = startNum === endNum
      ? `${unitWord} ${toFa(startNum)}`
      : `${unitWord} ${toFa(startNum)} تا ${toFa(endNum)}`;
    return {
      label: `«${plan.title}» — ${rangeTxt}`,
      startNum,
      endNum,
      tid: `cp_${plan.id}_d${dayNum}`
    };
  }

  function findItemForCustomPlan(plan, startNum) {
    if (plan.itemId) {
      const exact = library.find(x => x.id === plan.itemId);
      if (exact) return { item: exact, opts: exact.mode === "pdf" && plan.unit === "page" ? { startPage: startNum } : {} };
    }
    const targetBook = (plan.bookTitle || plan.title || "").trim().toLowerCase();
    if (!targetBook) return null;
    const matches = library.filter(x => (x.book || "").trim().toLowerCase() === targetBook);
    if (!matches.length) return null;
    if (matches.length === 1 && matches[0].mode === "pdf") {
      return { item: matches[0], opts: plan.unit === "page" ? { startPage: startNum } : {} };
    }
    // پیدا کردن فصل مطابق شماره روز (مثلاً فصل ۱ یا Chapter 1 یا اندیس startNum-1)
    const sorted = matches.slice().sort((a, b) => (a.id || "").localeCompare(b.id || "", undefined, { numeric: true }));
    const numRe = new RegExp(`(?:فصل|درس|chapter|unit|ch|u)\\s*0*${startNum}(?:\\b|[^\\d])`, "i");
    const byName = sorted.find(x => numRe.test(x.unit || "") || numRe.test(x.id || ""));
    if (byName) return { item: byName, opts: {} };
    if (sorted[startNum - 1]) return { item: sorted[startNum - 1], opts: {} };
    return { item: sorted[0], opts: {} };
  }

  function syncPlanModalUI(autoDefaultAmount) {
    const selUnit = document.getElementById("selPlanUnit");
    const inpPerDay = document.getElementById("inpPlanPerDay");
    const lblPerDay = document.getElementById("lblPlanPerDay");
    const quickMins = document.getElementById("planQuickMins");
    const totalWrap = document.getElementById("planTotalWrap");
    const lblTotal = document.getElementById("lblPlanTotal");
    const inpTotal = document.getElementById("inpPlanTotal");
    const inpTitle = document.getElementById("inpPlanTitle");
    const inpDateDay = document.getElementById("inpPlanDateDay");
    const selDateMonth = document.getElementById("selPlanDateMonth");
    const preview = document.getElementById("planPreviewBox");
    if (!selUnit || !inpPerDay) return;

    const unit = selUnit.value || "chapter";
    if (autoDefaultAmount) {
      if (unit === "minute") inpPerDay.value = 30;
      else if (unit === "page") inpPerDay.value = 15;
      else inpPerDay.value = 1;
    }

    if (lblPerDay) {
      lblPerDay.textContent = unit === "minute"
        ? "مدت مطالعه در هر روز (دقیقه)"
        : unit === "page"
          ? "تعداد صفحه در هر روز"
          : "تعداد فصل در هر روز";
    }
    if (quickMins) quickMins.classList.toggle("hidden", unit !== "minute");
    if (totalWrap) totalWrap.classList.toggle("hidden", unit === "minute");
    if (lblTotal) {
      lblTotal.textContent = unit === "page"
        ? "تعداد کل صفحات (اختیاری — اگر مشخص نیست خالی بگذار)"
        : "تعداد کل فصل‌ها (اختیاری — اگر فعلاً مشخص نیست خالی بگذار)";
    }

    if (preview && inpDateDay && selDateMonth) {
      const m = parseInt(selDateMonth.value, 10) || 0;
      const maxD = J_DAYS[m] || 30;
      let d = parseInt(inpDateDay.value, 10) || 1;
      if (d > maxD) { d = maxD; inpDateDay.value = d; }
      if (d < 1) d = 1;
      const title = (inpTitle && inpTitle.value.trim()) || "کتاب انتخابی";
      const perDay = Math.max(1, parseInt(inpPerDay.value, 10) || 1);
      const total = unit === "minute" ? 0 : Math.max(0, parseInt((inpTotal && inpTotal.value) || "0", 10) || 0);
      const unitTxt = unit === "minute" ? "دقیقه مطالعه" : unit === "page" ? "صفحه" : "فصل";
      const dateTxt = formatJalali(m, d);
      const diffFromPlanStart = jalaliDiffDays(startCfg.month, startCfg.day, m, d);
      const schedHint = (diffFromPlanStart >= 0 && diffFromPlanStart < 21)
        ? ` (روز ${toFa(diffFromPlanStart + 1)} برنامه)`
        : "";
      const totalHint = unit === "minute"
        ? ""
        : total > 0
          ? ` • سقف کل: ${toFa(total)} ${unit === "page" ? "صفحه" : "فصل"}`
          : " • بدون محدودیت سقف (هر وقت فصل جدید اضافه کردی خودکار ادامه می‌یابد)";
      preview.innerHTML = `✨ <strong>خلاصه برنامه:</strong> هر روز <strong>${toFa(perDay)} ${unitTxt}</strong> از «${esc(title)}» — شروع از <strong>${dateTxt}</strong>${schedHint}${totalHint}`;
    }
  }

  function openPlanModal(prefill) {
    prefill = prefill || {};
    const sel = document.getElementById("selPlanBook");
    const inpTitle = document.getElementById("inpPlanTitle");
    const selUnit = document.getElementById("selPlanUnit");
    const inpPerDay = document.getElementById("inpPlanPerDay");
    const inpDateDay = document.getElementById("inpPlanDateDay");
    const selDateMonth = document.getElementById("selPlanDateMonth");
    const inpTotal = document.getElementById("inpPlanTotal");
    if (!sel) return;

    // پر کردن ماه‌های شمسی در انتخاب‌گر تاریخ شروع
    if (selDateMonth && !selDateMonth.options.length) {
      J_MONTHS.forEach((mName, idx) => {
        const opt = document.createElement("option");
        opt.value = idx;
        opt.textContent = mName;
        selDateMonth.appendChild(opt);
      });
    }

    // تاریخ پیش‌فرض: تاریخ همان روز فعال در تب امروز
    const activeDate = calcJalaliParts(startCfg.month, startCfg.day, (currentTodayDay || 1) - 1);
    const setDateInputs = dt => {
      if (selDateMonth) selDateMonth.value = dt.month;
      if (inpDateDay) { inpDateDay.max = J_DAYS[dt.month] || 30; inpDateDay.value = dt.day; }
      syncPlanModalUI(false);
    };

    const btnToday = document.getElementById("btnPlanToday");
    const btnTom = document.getElementById("btnPlanTomorrow");
    const btnAfter = document.getElementById("btnPlanAfterTomorrow");
    if (btnToday) btnToday.onclick = () => setDateInputs(activeDate);
    if (btnTom) btnTom.onclick = () => setDateInputs(calcJalaliParts(activeDate.month, activeDate.day, 1));
    if (btnAfter) btnAfter.onclick = () => setDateInputs(calcJalaliParts(activeDate.month, activeDate.day, 2));

    // ساخت لیست کتاب‌ها و دروس موجود در کتابخانه
    const options = [{ key: "__custom__", title: "", label: "✍️ عنوان دلخواه (کتاب یا درس جدید)", unit: "chapter", perDay: 1 }];
    const seenBooks = new Set();
    library.forEach(item => {
      if (item.mode === "pdf") {
        options.push({
          key: "pdf:" + item.id,
          itemId: item.id,
          bookTitle: item.book,
          title: item.book,
          label: `📄 PDF: ${item.book}`,
          unit: "page",
          perDay: 15
        });
      } else {
        const bKey = (item.book || "").trim();
        if (bKey && !seenBooks.has(bKey)) {
          seenBooks.add(bKey);
          const chCount = library.filter(x => x.book === bKey && x.mode === item.mode).length;
          options.push({
            key: "book:" + bKey,
            bookTitle: bKey,
            title: bKey,
            label: `${item.mode === "book" ? "📖 کتاب" : "🎓 درس"}: ${bKey} (${toFa(chCount)} فصل)`,
            unit: "chapter",
            perDay: 1
          });
        }
      }
    });

    sel.innerHTML = "";
    options.forEach(o => {
      const opt = document.createElement("option");
      opt.value = o.key;
      opt.textContent = o.label;
      sel.appendChild(opt);
    });

    sel._metaList = options;
    sel.onchange = () => {
      const found = options.find(o => o.key === sel.value);
      if (found && found.key !== "__custom__") {
        inpTitle.value = found.title;
        selUnit.value = found.unit;
        inpPerDay.value = found.perDay;
      }
      syncPlanModalUI(false);
    };

    if (prefill.itemId) {
      sel.value = "pdf:" + prefill.itemId;
      sel.onchange();
    } else if (prefill.bookTitle) {
      sel.value = "book:" + prefill.bookTitle;
      sel.onchange();
      if (!inpTitle.value) inpTitle.value = prefill.bookTitle;
    } else {
      sel.value = options.length > 1 ? options[1].key : "__custom__";
      sel.onchange();
      if (sel.value === "__custom__") inpTitle.value = "";
    }

    if (inpTotal) inpTotal.value = "";
    setDateInputs(activeDate);
    document.getElementById("planModal").classList.add("open");
    inpTitle.focus();
  }

  /* ===== یادداشت شخصی سریع فصل (قسمت درسی و کتاب) ===== */
  function buildUnitScratchpad(item) {
    const p = getProg(item.id);
    const sec = document.createElement("section");
    sec.className = "card no-print";
    sec.id = "sec-unit-note";
    const det = document.createElement("details");
    det.className = "acc";
    if (p.unitNote && p.unitNote.trim()) det.open = true;
    det.innerHTML = `<summary>📝 یادداشت شخصی من برای این فصل (ذخیره خودکار)</summary><div class="acc-body"></div>`;
    const ta = document.createElement("textarea");
    ta.className = "field";
    ta.style.minHeight = "85px";
    ta.placeholder = item.mode === "book"
      ? "برداشت شخصی، ارجاع به صفحات، یا نکاتی که می‌خواهی در ذهن بماند..."
      : "نکته استاد، رمز حفظ کردن گرامر/لغت، یا تله‌ای که خودت کشف کردی...";
    ta.value = p.unitNote || "";
    ta.oninput = () => {
      const pr = getProg(item.id);
      pr.unitNote = ta.value;
      saveProg(item.id, pr);
    };
    det.querySelector(".acc-body").appendChild(ta);
    sec.appendChild(det);
    return sec;
  }

  /* ===== پیدا کردن درس از روی کد برنامه ===== */
  function detectEngGroup(item) {
    if (item.mode === "exam") return "exam";
    if (item.mode === "review") return "review";
    const b = (item.book || "").toLowerCase(), id = (item.id || "").toLowerCase();
    if (b.includes("interchange") || id.startsWith("ic")) return "interchange";
    if (b.includes("interaction") || id.startsWith("int")) return "interactions";
    return "other";
  }

  function findLessonByCode(code) {
    const mIC = code.match(/^IC\s*U(\d+)$/i);
    const mINT = code.match(/^INT\s*Ch(\d+)$/i);
    return library.find(x => {
      if (x.mode !== "lesson") return false;
      const idL = (x.id || "").toLowerCase(), bL = (x.book || "").toLowerCase(), uL = (x.unit || "").toLowerCase();
      if (mIC) {
        const n = parseInt(mIC[1], 10), p = String(n).padStart(2, "0");
        return idL === "ic1_u" + p || idL === "ic1_u" + n || (bL.includes("interchange") && new RegExp("\\bunit\\s*" + n + "\\b", "i").test(uL));
      }
      if (mINT) {
        const n = parseInt(mINT[1], 10), p = String(n).padStart(2, "0");
        return idL === "int1_ch" + p || idL === "int1_ch" + n || (bL.includes("interaction") && new RegExp("\\bchapter\\s*" + n + "\\b", "i").test(uL));
      }
      return false;
    });
  }

  function computeFirstPendingDay() {
    for (let i = 0; i < SCHEDULE.length; i++) {
      const d = SCHEDULE[i];
      const active = d.tasks.map((t, idx) => {
        const rem = t.units.length ? t.units.filter(u => !omittedSet.has(u)) : [];
        if (t.units.length && !rem.length) return null;
        return `d${d.day}_t${idx}`;
      }).filter(Boolean);
      if (active.length && active.some(id => !checkedMap[id])) return d.day;
    }
    return 1;
  }

  /* ===== پارس و ادغام هوشمند JSON ===== */
  function parseJsonInput(raw) {
    let s = String(raw || "").trim();
    const f = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (f) s = f[1].trim();
    const a = s.indexOf("{"), b = s.lastIndexOf("}");
    if (a !== -1 && b > a) s = s.slice(a, b + 1);
    const obj = JSON.parse(s);
    if (!obj || typeof obj !== "object") throw new Error("ساختار JSON معتبر نیست.");
    if (!obj.id) obj.id = "item_" + Date.now();
    if (!obj.mode) obj.mode = obj.sections ? "book" : "lesson";
    if (!obj.book) obj.book = obj.mode === "book" ? "کتاب مطالعه" : "زبان انگلیسی";
    if (!obj.unit) obj.unit = obj.title || obj.id;
    return obj;
  }
  function mergeItems(o, n) {
    const out = Object.assign({}, o, n);
    function mArr(key, fn) {
      const A = Array.isArray(o[key]) ? o[key] : [], B = Array.isArray(n[key]) ? n[key] : [];
      if (!B.length) return A;
      const map = new Map();
      A.forEach(x => map.set(fn(x), x)); B.forEach(x => map.set(fn(x), x));
      return Array.from(map.values());
    }
    out.vocab = mArr("vocab", x => (x.w || "").toLowerCase());
    out.grammar = mArr("grammar", x => x.title || JSON.stringify(x));
    out.readings = mArr("readings", x => x.title || JSON.stringify(x));
    out.patterns = mArr("patterns", x => x.en || JSON.stringify(x));
    out.exercises = mArr("exercises", x => x.title || JSON.stringify(x));
    out.traps = mArr("traps", x => x.title || x.text || JSON.stringify(x));
    out.quiz = mArr("quiz", x => x.q || JSON.stringify(x));
    out.sections = mArr("sections", x => x.title || JSON.stringify(x));
    out.characters = mArr("characters", x => x.name || JSON.stringify(x));
    out.timeline = mArr("timeline", x => (x.date || "") + (x.title || ""));
    out.discussions = mArr("discussions", x => typeof x === "string" ? x : (x.q || JSON.stringify(x)));
    out.takeaways = mArr("takeaways", x => String(x));
    return out;
  }
  function saveIncomingItem(data) {
    data.updatedAt = Date.now();
    if (!data.addedAt) data.addedAt = data.updatedAt;
    if (KP.sync && typeof KP.sync.clearItemDeleted === "function") KP.sync.clearItemDeleted(data.id, data.mode);
    const idx = library.findIndex(x => x.id === data.id && x.mode === data.mode);
    let merged = false;
    if (idx !== -1) {
      library[idx] = mergeItems(library[idx], data);
      library[idx].updatedAt = Date.now();
      data = library[idx]; merged = true;
    } else {
      library.push(data);
    }
    safeSet(LIB_KEY, library);
    if (KP.ai && typeof KP.ai.refreshThreads === "function") KP.ai.refreshThreads();
    showToast(merged ? "✅ بخش جدید با فصل موجود ادغام شد!" : "✅ با موفقیت در کتابخانه ذخیره شد!");
    openItem(data);
  }

  /* ===== تولید فلش‌کارت هوشمند زنده از نقاط ضعف ===== */
  function launchLiveReviewDeck(unitCodes) {
    const targetLessons = [];
    unitCodes.forEach(c => {
      const f = findLessonByCode(c);
      if (f && !targetLessons.includes(f)) targetLessons.push(f);
    });
    const pool = targetLessons.length ? targetLessons : library.filter(x => x.mode === "lesson");
    const hardVocab = [];
    const seen = new Set();
    pool.forEach(l => {
      const p = getProg(l.id);
      (l.vocab || []).forEach(v => {
        if ((p.hard[v.w] || !p.known[v.w]) && !seen.has(v.w.toLowerCase())) {
          seen.add(v.w.toLowerCase());
          hardVocab.push(Object.assign({}, v, { _srcId: l.id, _srcUnit: l.unit }));
        }
      });
    });
    if (!hardVocab.length) {
      showToast("🎉 عالیه! هیچ لغت تیک‌نخورده یا سختی در این فصل‌ها نمانده!");
      return;
    }
    const virtualReview = {
      id: "live_review_" + Date.now(),
      mode: "review",
      _isLiveAuto: true,
      book: "مرور هوشمند ترکیبی (Interleaving)",
      unit: "فلش‌کارت زنده لغات سخت و تیک‌نخورده (" + hardVocab.length + " لغت)",
      vocab: hardVocab.slice(0, 35),
      quiz: []
    };
    openItem(virtualReview);
  }

  /* ===== تایمر مطالعه ۲۵ دقیقه‌ای (پومودورو جمع‌وجور) ===== */
  function formatClock(sec) {
    const m = Math.floor(sec / 60), s = sec % 60;
    return toFa(String(m).padStart(2, "0")) + ":" + toFa(String(s).padStart(2, "0"));
  }
  function updateStudyTimerUI() {
    const disp = document.getElementById("studyTimerDisp");
    const pill = document.getElementById("studyTimerPill");
    const btn = document.getElementById("btnStudyTimer");
    if (disp) disp.textContent = formatClock(studySecLeft);
    if (pill) pill.classList.toggle("running", studyRunning);
    if (btn) btn.textContent = studyRunning ? "⏸️" : "▶️";
  }
  function toggleStudyTimer() {
    if (studyRunning) {
      studyRunning = false;
      clearInterval(studyTimerId);
    } else {
      if (studySecLeft <= 0) studySecLeft = 25 * 60;
      studyRunning = true;
      clearInterval(studyTimerId);
      studyTimerId = setInterval(() => {
        if (studySecLeft > 0) {
          studySecLeft--;
          updateStudyTimerUI();
        } else {
          studyRunning = false;
          clearInterval(studyTimerId);
          updateStudyTimerUI();
          showToast("🎉 ۲۵ دقیقه تمرکز کامل شد! ۵ دقیقه استراحت کن.");
        }
      }, 1000);
    }
    updateStudyTimerUI();
  }
  function resetStudyTimer() {
    studyRunning = false;
    clearInterval(studyTimerId);
    studySecLeft = 25 * 60;
    updateStudyTimerUI();
  }
  function startStudyTimerFor(minutes) {
    const mins = Math.max(1, parseInt(minutes || 25, 10) || 25);
    studyRunning = false;
    clearInterval(studyTimerId);
    studySecLeft = mins * 60;
    toggleStudyTimer();
    showToast(`⏱️ تایمر مطالعه روی ${toFa(mins)} دقیقه تنظیم و شروع شد!`);
  }

  /* ===== سوئیچ تب‌های اصلی ===== */
  function switchTab(tab) {
    stopSpeech(); clearInterval(examTimerId);
    revokeActivePdfUrl();
    if (flashcardKeyHandler) { document.removeEventListener("keydown", flashcardKeyHandler); flashcardKeyHandler = null; }
    setFocusMode(false);
    setPenMode(false);
    closeTocDrawer();
    document.body.classList.remove("ruler-on");
    hideHlToolbar(); hideHlPopover();
    document.body.classList.remove("in-reader");
    currentItem = null;
    activeTab = tab;
    document.getElementById("readProgress").style.width = "0%";
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
    updateAiContext();
    const root = document.getElementById("appRoot");
    root.innerHTML = "";
    if (tab === "today") renderTodayHub(root);
    else if (tab === "english") renderEnglishShelf(root);
    else if (tab === "books") renderBookShelf(root);
    else if (tab === "planner") renderFullPlanner(root);
    window.scrollTo(0, 0);
  }

  /* ===== تب ۱: خانه و برنامه امروز (با ادامه مطالعه، آمار، تایمر و دکمه‌های مستقیم مرور!) ===== */
  function renderTodayHub(root) {
    const dObj = SCHEDULE.find(x => x.day === currentTodayDay) || SCHEDULE[0];
    const dateStr = calcJalali(startCfg.month, startCfg.day, dObj.day - 1);
    const examStr = calcJalali(startCfg.month, startCfg.day, 21);

    // محاسبه آمار کل زبان و کتاب‌ها
    let totalT = 0, doneT = 0;
    SCHEDULE.forEach(d => d.tasks.forEach((t, i) => {
      const rem = t.units.length ? t.units.filter(u => !omittedSet.has(u)) : [];
      if (t.units.length && !rem.length) return;
      totalT++; if (checkedMap[`d${d.day}_t${i}`]) doneT++;
    }));
    const pct = totalT ? Math.round((doneT / totalT) * 100) : 0;

    let knownVocab = 0, totalVocab = 0;
    library.filter(x => x.mode === "lesson").forEach(l => {
      const p = getProg(l.id);
      (l.vocab || []).forEach(v => { totalVocab++; if (p.known[v.w]) knownVocab++; });
    });
    const books = library.filter(x => x.mode === "book" || (x.mode === "pdf" && x.shelf !== "english"));
    const booksRead = books.filter(b => getProg(b.id).readDone).length;
    const totalHighlights = countAllHighlights();

    // بنر ادامه آخرین مطالعه (شبیه فیدیبو و کیندل)
    const lastMeta = safeGet(LAST_KEY, null);
    if (lastMeta && lastMeta.id) {
      const lastItem = library.find(x => x.id === lastMeta.id && x.mode === lastMeta.mode);
      if (lastItem) {
        const resBanner = document.createElement("div");
        resBanner.className = "resume-banner";
        resBanner.innerHTML = `
          <div>
            <div style="font-size:0.78rem; color:var(--muted);">📖 ادامه آخرین مطالعه</div>
            <div style="font-weight:800; font-size:0.96rem;">${esc(lastItem.book)} — ${esc(lastItem.unit)}</div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btnResumeLast">ادامه از همان‌جا ◀</button>`;
        resBanner.querySelector("#btnResumeLast").onclick = () => openItem(lastItem, { resumeScroll: true });
        root.appendChild(resBanner);
      }
    }

    const hero = document.createElement("section");
    hero.className = "today-hero";
    hero.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px;">
        <div>
          <span class="badge b-green">روز ${toFa(dObj.day)} از ۲۱ — ${dateStr}</span>
          <span class="badge b-amber">امتحان هدف: ${examStr}</span>
          <h1 style="margin:6px 0 2px; font-size:1.22rem;">🏠 برنامه مطالعه و مرور امروزت</h1>
          <div style="font-size:0.84rem; color:var(--muted);">هر مرور دکمه مستقیم دارد — مستقیم می‌بردت سر دقیقاً همان بخش بدون گشتن!</div>
        </div>
        <div class="btn-row">
          <div class="timer-pill ${studyRunning ? "running" : ""}" id="studyTimerPill" title="تایمر تمرکز مطالعه ۲۵ دقیقه‌ای">
            <span>⏱️</span>
            <span id="studyTimerDisp">${formatClock(studySecLeft)}</span>
            <button type="button" class="btn-icon" id="btnStudyTimer" style="padding:1px 6px;">${studyRunning ? "⏸️" : "▶️"}</button>
            <button type="button" class="btn-icon" id="btnStudyReset" style="padding:1px 5px;" title="ریست تایمر">↺</button>
          </div>
          <button class="btn btn-sm" id="btnPrevDay">▶ روز قبل</button>
          <button class="btn btn-sm" id="btnNextDay">روز بعد ◀</button>
        </div>
      </div>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      <div style="font-size:0.8rem; color:var(--muted); margin-top:4px;">پیشرفت کل برنامه ۲۱ روزه: <strong>${toFa(pct)}%</strong> (${toFa(doneT)} از ${toFa(totalT)} کار)</div>`;
    root.appendChild(hero);

    hero.querySelector("#btnPrevDay").onclick = () => { currentTodayDay = Math.max(1, currentTodayDay - 1); switchTab("today"); };
    hero.querySelector("#btnNextDay").onclick = () => { currentTodayDay = Math.min(21, currentTodayDay + 1); switchTab("today"); };
    hero.querySelector("#btnStudyTimer").onclick = toggleStudyTimer;
    hero.querySelector("#btnStudyReset").onclick = resetStudyTimer;

    // نوار خلاصه وضعیت مطالعه
    const stats = document.createElement("div");
    stats.className = "stats-strip";
    stats.innerHTML = `
      <div class="stat-tile">
        <div class="stat-val">${toFa(knownVocab)} / ${toFa(totalVocab)}</div>
        <div class="stat-lbl">🟢 لغات مسلط‌شده</div>
      </div>
      <div class="stat-tile">
        <div class="stat-val">${toFa(booksRead)} / ${toFa(books.length)}</div>
        <div class="stat-lbl">📚 فصل‌های مطالعه آزاد</div>
      </div>
      <div class="stat-tile" style="cursor:pointer;" id="tileNotebook">
        <div class="stat-val">${toFa(totalHighlights)}</div>
        <div class="stat-lbl">🖍️ هایلایت‌ها و یادداشت‌ها</div>
      </div>`;
    stats.querySelector("#tileNotebook").onclick = () => openNotebookModal(null);
    root.appendChild(stats);

    // کارهای امروز
    const todayCard = document.createElement("section");
    todayCard.className = "card";
    todayCard.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin-bottom:12px;">
        <h2 style="margin:0; font-size:1.08rem;">🎯 لیست کارهای روز ${toFa(dObj.day)} (${dObj.phase})</h2>
        <button type="button" class="btn btn-sm" id="btnAddPlanFromToday">➕ افزودن کتاب / درس به برنامه</button>
      </div>`;
    todayCard.querySelector("#btnAddPlanFromToday").onclick = () => openPlanModal();

    let activeCount = 0;
    dObj.tasks.forEach((t, idx) => {
      const rem = t.units.length ? t.units.filter(u => !omittedSet.has(u)) : [];
      if (t.units.length && !rem.length) return;
      activeCount++;
      const tid = `d${dObj.day}_t${idx}`;
      const isChk = !!checkedMap[tid];

      const row = document.createElement("div");
      row.className = `task-item ${t.type} ${isChk ? "checked" : ""}`;

      const left = document.createElement("label");
      left.style.display = "flex"; left.style.alignItems = "center"; left.style.gap = "8px"; left.style.cursor = "pointer"; left.style.flex = "1";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = isChk;
      cb.style.width = "18px"; cb.style.height = "18px";
      cb.onchange = () => { checkedMap[tid] = cb.checked; safeSet(CHK_KEY, checkedMap); renderTodayHubWrapper(); };

      const txt = document.createElement("span");
      txt.className = "task-label";
      txt.innerHTML = esc(t.prefix) + " " + rem.map(u => `<span class="en unit-pill">${esc(u)}</span>`).join("") + (t.note ? ` <span class="en" style="font-size:0.82rem;">${esc(t.note)}</span>` : "");
      left.appendChild(cb); left.appendChild(txt);
      row.appendChild(left);

      // دکمه‌های اقدام مستقیم هوشمند!
      const actWrap = document.createElement("div");
      actWrap.className = "btn-row";

      if (t.type === "new" && rem.length) {
        rem.forEach(code => {
          const found = findLessonByCode(code);
          const b = document.createElement("button");
          if (found) {
            b.className = "btn btn-primary btn-sm";
            b.textContent = "📖 باز کردن " + code;
            b.onclick = () => openItem(found);
          } else {
            b.className = "btn btn-sm";
            b.textContent = "➕ افزودن " + code;
            b.onclick = () => openAddModal();
          }
          actWrap.appendChild(b);
        });
      } else if (t.type === "rev1") {
        rem.forEach(code => {
          const found = findLessonByCode(code);
          const b = document.createElement("button");
          b.className = found ? "btn btn-primary btn-sm" : "btn btn-sm";
          b.textContent = found ? `🟢 مرور ۱ (${code})` : `➕ ${code} نیست`;
          b.onclick = () => found ? openItem(found, { hideFa: true, vocabFilter: "unknown", scrollTo: "#sec-vocab" }) : openAddModal();
          actWrap.appendChild(b);
        });
      } else if (t.type === "rev2") {
        rem.forEach(code => {
          const found = findLessonByCode(code);
          const b = document.createElement("button");
          b.className = found ? "btn btn-primary btn-sm" : "btn btn-sm";
          b.textContent = found ? `🔵 آزمونک تصادفی (${code})` : `➕ ${code} نیست`;
          b.onclick = () => found ? openItem(found, { shuffleQuiz: true, scrollTo: "#sec-quiz" }) : openAddModal();
          actWrap.appendChild(b);
        });
      } else if (t.type === "rev3") {
        const b = document.createElement("button");
        b.className = "btn btn-primary btn-sm";
        b.textContent = "🟣 شروع فلش‌کارت هوشمند";
        b.onclick = () => launchLiveReviewDeck(rem);
        actWrap.appendChild(b);
      } else if (t.type === "exam") {
        const b = document.createElement("button");
        b.className = "btn btn-sm";
        b.textContent = "➕ وارد کردن آزمون JSON";
        b.onclick = () => openAddModal();
        actWrap.appendChild(b);
      }

      row.appendChild(actWrap);
      todayCard.appendChild(row);
    });

    // کارهای برنامه شخصی کتاب‌ها و سایر دروس برای امروز!
    customPlans.forEach(plan => {
      const slice = computeCustomPlanForDay(plan, dObj.day);
      if (!slice) return;
      activeCount++;
      const isChk = !!customPlanTicks[slice.tid];
      const row = document.createElement("div");
      row.className = `task-item custom-plan ${isChk ? "checked" : ""}`;

      const left = document.createElement("label");
      left.style.display = "flex"; left.style.alignItems = "center"; left.style.gap = "8px"; left.style.cursor = "pointer"; left.style.flex = "1";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = isChk;
      cb.style.width = "18px"; cb.style.height = "18px";
      cb.onchange = () => { customPlanTicks[slice.tid] = cb.checked; safeSet(PLAN_TICKS_KEY, customPlanTicks); renderTodayHubWrapper(); };

      const txt = document.createElement("span");
      txt.className = "task-label";
      txt.innerHTML = `<strong>📖 برنامه شخصی:</strong> ${esc(slice.label)}`;
      left.appendChild(cb); left.appendChild(txt);
      row.appendChild(left);

      const actWrap = document.createElement("div");
      actWrap.className = "btn-row";
      if (plan.unit === "minute") {
        const tb = document.createElement("button");
        tb.type = "button";
        tb.className = "btn btn-sm";
        tb.textContent = `⏱️ تایمر ${toFa(slice.minutes)} دقیقه`;
        tb.onclick = () => startStudyTimerFor(slice.minutes);
        actWrap.appendChild(tb);
      }
      const match = findItemForCustomPlan(plan, slice.startNum);
      const b = document.createElement("button");
      b.type = "button";
      if (match) {
        b.className = "btn btn-primary btn-sm";
        b.textContent = match.item.mode === "pdf" && plan.unit === "page"
          ? `📄 باز کردن ص ${toFa(slice.startNum)}`
          : "📖 باز کردن";
        b.onclick = () => openItem(match.item, match.opts);
      } else {
        b.className = "btn btn-sm";
        b.textContent = "➕ افزودن فایل";
        b.onclick = () => openAddModal("pdf");
      }
      actWrap.appendChild(b);
      row.appendChild(actWrap);
      todayCard.appendChild(row);
    });

    if (!activeCount) {
      todayCard.innerHTML += `<div style="color:var(--muted);">همه فصل‌های این روز جزو حذفیات استاد بوده‌اند! برو روز بعد ◀</div>`;
    }
    root.appendChild(todayCard);

    // دسترسی سریع به مرور ۵ دقیقه قبل خواب + قفسه کتاب‌های مطالعه
    const quickRow = document.createElement("div");
    quickRow.style.display = "grid"; quickRow.style.gridTemplateColumns = "repeat(auto-fit, minmax(260px, 1fr))"; quickRow.style.gap = "14px";

    const sleepCard = document.createElement("div");
    sleepCard.className = "card";
    sleepCard.innerHTML = `
      <h3 style="margin:0 0 6px; font-size:1rem;">🌙 مرور ۵ دقیقه‌ای قبل از خواب</h3>
      <p style="font-size:0.84rem; color:var(--muted); margin:0 0 10px;">کل لغات سخت 🚩 و تیک‌نخورده از تمام یونیت‌های زبان را یک‌جا با فلش‌کارت صوتی مرور کن!</p>
      <button class="btn btn-primary btn-sm" id="btnSleepDeck">🃏 شروع فلش‌کارت تمام لغات سخت</button>`;
    sleepCard.querySelector("#btnSleepDeck").onclick = () => launchLiveReviewDeck(UNITS);

    const bookCard = document.createElement("div");
    bookCard.className = "card";
    bookCard.innerHTML = `
      <h3 style="margin:0 0 6px; font-size:1rem;">📚 کتابخانه مطالعه آزاد (${toFa(books.length)} فصل)</h3>
      <p style="font-size:0.84rem; color:var(--muted); margin:0 0 10px;">کتاب‌های تاریخی و مطالعاتی با قلم هایلایتر، حالت تمرکز و تم کرم کتابی.</p>
      <button class="btn btn-sm" id="btnJumpBooks">📖 رفتن به قفسه کتاب‌ها</button>`;
    bookCard.querySelector("#btnJumpBooks").onclick = () => switchTab("books");

    quickRow.appendChild(sleepCard);
    quickRow.appendChild(bookCard);
    root.appendChild(quickRow);

    function renderTodayHubWrapper() {
      const r = document.getElementById("appRoot"); r.innerHTML = ""; renderTodayHub(r);
    }
  }

  /* ===== تب ۲: قفسه دروس و زبان (زبان انگلیسی + سایر کتاب‌های درسی + جزوه PDF!) ===== */
  function renderEnglishShelf(root) {
    const engItems = library
      .filter(x => x.mode !== "book" && (x.mode !== "pdf" || x.shelf === "english"))
      .sort((a, b) => (a.id || "").localeCompare(b.id || "", undefined, { numeric: true }));

    // تشخیص خودکار سایر کتاب‌های درسی (غیر از Interchange و Interactions)
    const otherSubjects = [];
    const seenSub = new Set();
    engItems.forEach(x => {
      if (x.mode === "lesson" && detectEngGroup(x) === "other") {
        const sub = (x.book || "درس دیگر").trim();
        if (sub && !seenSub.has(sub)) {
          seenSub.add(sub);
          otherSubjects.push(sub);
        }
      }
    });

    const hasQuiz = x => x.mode === "exam" || (Array.isArray(x.quiz) && x.quiz.length > 0);
    const needsReview = x => {
      if (x.mode === "review") return true;
      const pr = getProg(x.id);
      const hasHardOrUnlearned = (x.vocab || []).some(v => pr.hard[v.w] || !pr.known[v.w]);
      const hasHl = (pr.highlights || []).length > 0;
      return hasHardOrUnlearned || hasHl;
    };

    const counts = {
      all: engItems.length,
      interchange: engItems.filter(x => x.mode !== "pdf" && detectEngGroup(x) === "interchange").length,
      interactions: engItems.filter(x => x.mode !== "pdf" && detectEngGroup(x) === "interactions").length,
      exam: engItems.filter(hasQuiz).length,
      review: engItems.filter(needsReview).length,
      pdf: engItems.filter(x => x.mode === "pdf").length,
      bookmarked: engItems.filter(x => getProg(x.id).bookmarked).length
    };

    const card = document.createElement("section");
    card.className = "card";
    card.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:12px;">
        <div>
          <h2 style="margin:0; font-size:1.15rem;">🎓 کتابخانه دروس و زبان</h2>
          <div style="font-size:0.83rem; color:var(--muted);">هر کتاب درسی (زبان یا هر درس دیگر) را با JSON یا PDF اضافه کن و در برنامه روزانه بگذار!</div>
        </div>
        <div class="btn-row">
          <button class="btn btn-sm" id="btnAddEngPdf">📄 افزودن جزوه PDF</button>
          <button class="btn btn-sm" id="btnAddEngPlan">📅 افزودن به برنامه</button>
          <button class="btn btn-primary btn-sm" id="btnAutoFlash">🃏 فلش‌کارت لغات سخت</button>
        </div>
      </div>
      <div class="search-bar">
        <span>🔍</span>
        <input type="search" id="inpEngSearch" value="${esc(engSearchQuery)}" placeholder="جستجو در نام درس، فصل، لغت، گرامر یا فایل PDF..." />
      </div>
      <div class="btn-row" style="margin-bottom:14px;">
        <button class="btn btn-sm ${engSubTab === "all" ? "btn-primary" : ""}" data-es="all">همه (${toFa(counts.all)})</button>
        <button class="btn btn-sm ${engSubTab === "interchange" ? "btn-primary" : ""}" data-es="interchange">📘 Interchange 1 (${toFa(counts.interchange)})</button>
        <button class="btn btn-sm ${engSubTab === "interactions" ? "btn-primary" : ""}" data-es="interactions">📙 Interactions 1 (${toFa(counts.interactions)})</button>
        ${otherSubjects.map(sub => {
          const c = engItems.filter(x => x.mode === "lesson" && (x.book || "").trim() === sub).length;
          return `<button class="btn btn-sm ${engSubTab === ("sub:" + sub) ? "btn-primary" : ""}" data-es="sub:${esc(sub)}">📗 ${esc(sub)} (${toFa(c)})</button>`;
        }).join("")}
        <button class="btn btn-sm ${engSubTab === "exam" ? "btn-primary" : ""}" data-es="exam">📝 آزمون‌ها (${toFa(counts.exam)})</button>
        <button class="btn btn-sm ${engSubTab === "review" ? "btn-primary" : ""}" data-es="review">🔁 مرورها (${toFa(counts.review)})</button>
        ${counts.pdf ? `<button class="btn btn-sm ${engSubTab === "pdf" ? "btn-primary" : ""}" data-es="pdf">📄 جزوه PDF (${toFa(counts.pdf)})</button>` : ""}
        ${counts.bookmarked ? `<button class="btn btn-sm ${engSubTab === "bookmarked" ? "btn-primary" : ""}" data-es="bookmarked">🔖 نشانک‌ها (${toFa(counts.bookmarked)})</button>` : ""}
      </div>
      <div class="shelf-grid" id="engGrid"></div>`;
    root.appendChild(card);

    card.querySelector("#btnAddEngPdf").onclick = () => openAddModal("pdf", "english");
    card.querySelector("#btnAddEngPlan").onclick = () => openPlanModal();
    card.querySelector("#btnAutoFlash").onclick = () => launchLiveReviewDeck(UNITS);
    card.querySelectorAll("[data-es]").forEach(b => b.onclick = () => { engSubTab = b.dataset.es; switchTab("english"); });

    const grid = card.querySelector("#engGrid");
    function drawEngGrid() {
      const q = engSearchQuery.trim().toLowerCase();
      const filtered = engItems.filter(x => {
        if (engSubTab === "bookmarked" && !getProg(x.id).bookmarked) return false;
        if (engSubTab === "pdf" && x.mode !== "pdf") return false;
        if (engSubTab === "exam" && !hasQuiz(x)) return false;
        if (engSubTab === "review" && !needsReview(x)) return false;
        if (engSubTab.startsWith("sub:")) {
          const targetSub = engSubTab.slice(4);
          if (x.mode !== "lesson" || (x.book || "").trim() !== targetSub) return false;
        } else if (engSubTab !== "all" && engSubTab !== "bookmarked" && engSubTab !== "pdf" && engSubTab !== "exam" && engSubTab !== "review" && (x.mode === "pdf" || detectEngGroup(x) !== engSubTab)) {
          return false;
        }
        if (!q) return true;
        const hay = [
          x.book, x.unit, x.id, x.author || "",
          ...(x.vocab || []).map(v => (v.w || "") + " " + (v.fa || "")),
          ...(x.grammar || []).map(g => g.title || "")
        ].join(" ").toLowerCase();
        return hay.includes(q);
      });

      grid.innerHTML = "";

      if (engSubTab === "review" && !q) {
        const revBanner = document.createElement("div");
        revBanner.className = "shelf-hint-box";
        revBanner.innerHTML = `
          <strong>🔁 بخش «مرورها» چطور کار می‌کند؟</strong><br>
          این بخش <strong>به‌صورت خودکار</strong> هر درسی را که لغت سخت 🚩، لغت تیک‌نخورده یا هایلایت 🖍️ داشته باشد اینجا می‌آورد تا راحت مرور کنی (به علاوه فایل‌های مرور JSON که خودت اضافه کنی).
          <div class="btn-row" style="margin-top:8px;">
            <button type="button" class="btn btn-primary btn-sm" id="btnStartSmartRev">🃏 شروع فلش‌کارت هوشمند لغات سخت</button>
            <button type="button" class="btn btn-sm" id="btnOpenRevNotebook">🖍️ مرور هایلایت‌ها و نکات</button>
          </div>`;
        revBanner.querySelector("#btnStartSmartRev").onclick = () => launchLiveReviewDeck(UNITS);
        revBanner.querySelector("#btnOpenRevNotebook").onclick = () => openNotebookModal(null);
        grid.appendChild(revBanner);
      } else if (engSubTab === "exam" && !q) {
        const exBanner = document.createElement("div");
        exBanner.className = "shelf-hint-box";
        exBanner.innerHTML = `
          <strong>📝 بخش «آزمون‌ها» چطور پر می‌شود؟</strong><br>
          از دو راه: <strong>۱)</strong> هر درس JSON که داخلش آزمونک (<code>quiz</code>) داشته باشد <strong>خودکار</strong> اینجا هم لیست می‌شود؛ <strong>۲)</strong> هر فایل آزمون مستقل (<code>"mode": "exam"</code>) که از AI Studio می‌گیری را با دکمه زیر وارد کن.
          <div class="btn-row" style="margin-top:8px;">
            <button type="button" class="btn btn-primary btn-sm" id="btnAddExamJson">➕ وارد کردن آزمون JSON</button>
          </div>`;
        exBanner.querySelector("#btnAddExamJson").onclick = () => openAddModal("json", "english");
        grid.appendChild(exBanner);
      }

      if (!filtered.length) {
        const empty = document.createElement("div");
        empty.style.cssText = "grid-column:1/-1; text-align:center; padding:22px; color:var(--muted);";
        empty.textContent = q
          ? "موردی با این جستجو پیدا نشد."
          : engSubTab === "exam"
            ? "هنوز درسی با آزمونک یا فایل آزمون اضافه نشده است."
            : engSubTab === "review"
              ? "فعلاً مورد نیازمند مروری وجود ندارد — با اضافه کردن درس‌ها و هایلایت کردن، خودکار اینجا نمایش داده می‌شوند."
              : "موردی در این قفسه نیست. با دکمه «➕ افزودن کتاب / PDF» بالا اضافه کن!";
        grid.appendChild(empty);
        return;
      }
      filtered.forEach(item => {
        const isPdf = item.mode === "pdf";
        const grp = isPdf ? "pdf" : detectEngGroup(item);
        const spineCls = isPdf ? "spine-2" : grp === "interchange" ? "spine-0" : grp === "interactions" ? "spine-1" : grp === "exam" ? "spine-4" : "spine-3";
        const prog = getProg(item.id);
        const vt = (item.vocab || []).length, vd = (item.vocab || []).filter(v => prog.known[v.w]).length;
        const pct = vt ? Math.round((vd / vt) * 100) : 0;
        const hlCount = (prog.highlights || []).length;

        const el = document.createElement("div");
        el.className = "book-cover-card";
        el.innerHTML = `
          <div class="book-spine ${spineCls}">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
              <span class="badge" style="background:rgba(255,255,255,0.22); color:#fff;">${isPdf ? "📄 جزوه PDF" : grp === "exam" ? "📝 آزمون" : grp === "review" ? "🔁 مرور" : esc(item.book)}</span>
              ${prog.bookmarked ? `<span title="نشانک‌شده">🔖</span>` : ""}
            </div>
            <div style="font-weight:800; font-size:0.95rem; line-height:1.4;">${esc(isPdf ? item.book : item.unit)}</div>
          </div>
          <div class="book-meta">
            <div>
              ${isPdf
                ? `<div style="font-size:0.8rem; color:var(--muted);">${item.fileSize ? formatBytes(item.fileSize) : "فایل PDF"}${prog.lastPage ? ` • صفحه ${toFa(prog.lastPage)}` : ""}${hlCount ? ` • 🖍️ ${toFa(hlCount)}` : ""}</div>`
                : vt
                  ? `<div style="font-size:0.8rem; color:var(--muted);">لغات بلدشده: ${toFa(vd)} از ${toFa(vt)} (${toFa(pct)}%)${hlCount ? ` • 🖍️ ${toFa(hlCount)}` : ""}</div><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>`
                  : `<div style="font-size:0.8rem; color:var(--muted);">${toFa((item.quiz || []).length)} سؤال تعاملی</div>`}
            </div>
            <div class="btn-row" style="justify-content:space-between;">
              <button class="btn btn-primary btn-sm" data-open="${esc(item.id)}|${esc(item.mode)}" ${engSubTab === "exam" && item.mode === "lesson" ? 'data-open-quiz="1"' : ""}>${engSubTab === "exam" && item.mode === "lesson" ? "🎯 شروع آزمونک" : "باز کردن"}</button>
              <button class="btn btn-danger btn-sm" data-del="${esc(item.id)}|${esc(item.mode)}">حذف</button>
            </div>
          </div>`;
        grid.appendChild(el);
      });
    }

    card.querySelector("#inpEngSearch").oninput = e => {
      engSearchQuery = e.target.value;
      drawEngGrid();
    };
    drawEngGrid();
  }

  /* ===== تب ۳: قفسه کتابخانه مطالعه (فیدیبو-استایل برای کتاب‌های PDF و JSON!) ===== */
  function renderBookShelf(root) {
    const bookChapters = library.filter(x => x.mode === "book").sort((a, b) => (a.id || "").localeCompare(b.id || "", undefined, { numeric: true }));
    const pdfBooks = library.filter(x => x.mode === "pdf" && x.shelf !== "english").sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    const grouped = new Map();
    bookChapters.forEach(ch => {
      const key = ch.book || "کتاب بدون عنوان";
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(ch);
    });

    const card = document.createElement("section");
    card.className = "card";

    if (selectedBookTitle && grouped.has(selectedBookTitle)) {
      const chs = grouped.get(selectedBookTitle);
      card.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin-bottom:14px;">
          <div>
            <button class="btn btn-sm" id="btnBackShelf">▶ بازگشت به همه کتاب‌ها</button>
            <h2 style="margin:8px 0 2px; font-size:1.15rem;">📖 ${esc(selectedBookTitle)}</h2>
            ${chs[0].author ? `<div style="font-size:0.84rem; color:var(--muted);">نویسنده / مترجم: ${esc(chs[0].author)}</div>` : ""}
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-sm ${bookOnlyBookmarked ? "btn-primary" : ""}" id="btnToggleBkOnly">🔖 فقط نشانک‌ها</button>
            <span class="badge b-green">${toFa(chs.length)} فصل موجود</span>
          </div>
        </div>
        <div id="bookChList" style="display:flex; flex-direction:column; gap:10px;"></div>`;
      root.appendChild(card);
      card.querySelector("#btnBackShelf").onclick = () => { selectedBookTitle = null; bookOnlyBookmarked = false; switchTab("books"); };
      card.querySelector("#btnToggleBkOnly").onclick = () => { bookOnlyBookmarked = !bookOnlyBookmarked; switchTab("books"); };

      const list = card.querySelector("#bookChList");
      const visibleChs = bookOnlyBookmarked ? chs.filter(c => getProg(c.id).bookmarked) : chs;
      if (!visibleChs.length) {
        list.innerHTML = `<div style="text-align:center; padding:22px; color:var(--muted);">هنوز فصلی از این کتاب نشانک نشده است.</div>`;
        return;
      }
      visibleChs.forEach(ch => {
        const p = getProg(ch.id);
        const isRead = !!p.readDone;
        const hlCount = (p.highlights || []).length;
        const mins = estimateReadMinutes(ch);
        const row = document.createElement("div");
        row.className = "box";
        row.style.display = "flex"; row.style.flexWrap = "wrap"; row.style.justifyContent = "space-between"; row.style.alignItems = "center"; row.style.gap = "10px";
        row.innerHTML = `
          <div>
            <div style="font-weight:800; font-size:0.98rem;">${isRead ? "✅ " : "📄 "}${p.bookmarked ? "🔖 " : ""}${esc(ch.unit)}</div>
            <div style="font-size:0.82rem; color:var(--muted);">
              ${ch.pages ? "صفحات کتاب: " + esc(ch.pages) + " • " : ""}
              ${toFa((ch.sections || []).length)} زیربخش • ⏱️ ~${toFa(mins)} دقیقه
              ${hlCount ? ` • 🖍️ ${toFa(hlCount)} هایلایت` : ""}
            </div>
          </div>
          <div class="btn-row">
            <button class="btn btn-primary btn-sm" data-open="${esc(ch.id)}|book">📖 مطالعه فصل</button>
            <button class="btn btn-danger btn-sm" data-del="${esc(ch.id)}|book">حذف</button>
          </div>`;
        list.appendChild(row);
      });
      return;
    }

    card.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:12px;">
        <div>
          <h2 style="margin:0; font-size:1.15rem;">📚 کتابخانه مطالعه آزاد (PDF و کتاب‌های هوشمند)</h2>
          <div style="font-size:0.84rem; color:var(--muted);">هم می‌توانی مستقیم فایل <strong>PDF</strong> اضافه کنی و هم فصل‌های تحلیلی <strong>JSON</strong>.</div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btnAddBookPdf">📄 افزودن کتاب PDF</button>
      </div>
      <div class="search-bar">
        <span>🔍</span>
        <input type="search" id="inpBookSearch" value="${esc(bookSearchQuery)}" placeholder="جستجو در نام کتاب، نویسنده یا عنوان فصل..." />
      </div>
      <div class="shelf-grid" id="booksGrid"></div>`;
    root.appendChild(card);

    card.querySelector("#btnAddBookPdf").onclick = () => openAddModal("pdf", "books");

    const grid = card.querySelector("#booksGrid");
    function drawBooksGrid() {
      grid.innerHTML = "";
      const q = bookSearchQuery.trim().toLowerCase();

      const matchingPdfs = pdfBooks.filter(pb => {
        if (!q) return true;
        return [pb.book, pb.author || "", pb.fileName || ""].join(" ").toLowerCase().includes(q);
      });
      const entries = Array.from(grouped.entries()).filter(([title, chs]) => {
        if (!q) return true;
        const hay = [title, ...chs.map(c => (c.author || "") + " " + (c.unit || ""))].join(" ").toLowerCase();
        return hay.includes(q);
      });

      if (!entries.length && !matchingPdfs.length) {
        grid.innerHTML = `
          <div style="grid-column:1/-1; text-align:center; padding:30px 10px; color:var(--muted);">
            <div style="font-size:2.2rem;">📚</div>
            <strong>${q ? "کتابی با این جستجو پیدا نشد." : "هنوز کتاب مطالعه‌ای اضافه نکرده‌ای!"}</strong><br>
            ${q ? "" : "با دکمه «📄 افزودن کتاب PDF» یا «➕ افزودن کتاب / PDF» بالا اولین کتابت را اضافه کن!"}
          </div>`;
        return;
      }

      let si = 0;
      // ۱. کتاب‌های PDF
      matchingPdfs.forEach(pb => {
        const p = getProg(pb.id);
        const hlSum = (p.highlights || []).length;
        const el = document.createElement("div");
        el.className = "book-cover-card";
        el.innerHTML = `
          <div class="book-spine spine-${(si++ % 5)}">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
              <span class="badge" style="background:rgba(255,255,255,0.22); color:#fff;">📄 کتاب PDF</span>
              <span>${p.readDone ? "✅" : ""}${p.bookmarked ? "🔖" : ""}</span>
            </div>
            <div style="font-weight:800; font-size:1rem; line-height:1.45;">${esc(pb.book)}</div>
          </div>
          <div class="book-meta">
            <div>
              ${pb.author ? `<div style="font-size:0.8rem; color:var(--muted); margin-bottom:4px;">${esc(pb.author)}</div>` : ""}
              <div style="font-size:0.81rem; color:var(--muted);">
                ${pb.fileSize ? formatBytes(pb.fileSize) : "فایل PDF"}
                ${p.lastPage ? ` • صفحه ${toFa(p.lastPage)}` : ""}
                ${hlSum ? ` • 🖍️ ${toFa(hlSum)}` : ""}
              </div>
            </div>
            <div class="btn-row" style="justify-content:space-between;">
              <button class="btn btn-primary btn-sm" data-open="${esc(pb.id)}|pdf">📖 مطالعه PDF</button>
              <div class="btn-row">
                <button type="button" class="btn btn-sm" data-plan-pdf="${esc(pb.id)}" title="افزودن به برنامه روزانه">📅</button>
                <button class="btn btn-danger btn-sm" data-del="${esc(pb.id)}|pdf">حذف</button>
              </div>
            </div>
          </div>`;
        el.querySelector("[data-plan-pdf]").onclick = e => { e.stopPropagation(); openPlanModal({ itemId: pb.id }); };
        grid.appendChild(el);
      });

      // ۲. کتاب‌های فصلی JSON
      entries.forEach(([title, chs]) => {
        const doneCh = chs.filter(c => getProg(c.id).readDone).length;
        const hlSum = chs.reduce((acc, c) => acc + (getProg(c.id).highlights || []).length, 0);
        const pct = Math.round((doneCh / chs.length) * 100);
        const el = document.createElement("div");
        el.className = "book-cover-card";
        el.innerHTML = `
          <div class="book-spine spine-${(si++ % 5)}">
            <span class="badge" style="background:rgba(255,255,255,0.22); color:#fff;">📖 کتاب مطالعه</span>
            <div style="font-weight:800; font-size:1rem; line-height:1.45;">${esc(title)}</div>
          </div>
          <div class="book-meta">
            <div>
              ${chs[0].author ? `<div style="font-size:0.8rem; color:var(--muted); margin-bottom:4px;">${esc(chs[0].author)}</div>` : ""}
              <div style="font-size:0.82rem;">${toFa(chs.length)} فصل (${toFa(doneCh)} خوانده‌شده)${hlSum ? ` • 🖍️ ${toFa(hlSum)}` : ""}</div>
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
            </div>
            <div class="btn-row" style="justify-content:space-between;">
              <button class="btn btn-primary btn-sm" style="flex:1; justify-content:center;">ورود به فصل‌ها</button>
              <button type="button" class="btn btn-sm" data-plan-book="1" title="افزودن این کتاب به برنامه روزانه">📅 به برنامه</button>
            </div>
          </div>`;
        el.querySelector("[data-plan-book]").onclick = e => { e.stopPropagation(); openPlanModal({ bookTitle: title }); };
        el.onclick = () => { selectedBookTitle = title; switchTab("books"); };
        grid.appendChild(el);
      });
    }

    card.querySelector("#inpBookSearch").oninput = e => {
      bookSearchQuery = e.target.value;
      drawBooksGrid();
    };
    drawBooksGrid();
  }

  /* ===== تب ۴: نقشه کامل ۲۱ روزه + حذفیات استاد + تاریخ شروع ===== */
  function renderFullPlanner(root) {
    const ctrl = document.createElement("section");
    ctrl.className = "card";
    ctrl.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px;">
        <h2 style="margin:0; font-size:1.12rem;">📅 تنظیمات برنامه ۲۱ روزه و حذفیات استاد</h2>
        <div class="btn-row" style="font-size:0.84rem;">
          <span>شروع از:</span>
          <input type="number" id="pDay" min="1" max="31" value="${startCfg.day}" style="width:58px; padding:4px 6px; border-radius:7px; border:1px solid var(--border); background:var(--soft); color:var(--text);" />
          <select id="pMonth" style="padding:4px 8px; border-radius:7px; border:1px solid var(--border); background:var(--soft); color:var(--text);"></select>
          <button class="btn btn-danger btn-sm" id="btnResetTicks">🔄 ریست تیک‌ها</button>
        </div>
      </div>
      <details style="margin-top:12px;">
        <summary style="cursor:pointer; font-weight:700;">✂️ مدیریت حذفیات استاد (${toFa(omittedSet.size)} فصل حذف‌شده)</summary>
        <div class="chip-wrap" id="pChips"></div>
        <div class="btn-row" style="margin-top:10px;">
          <button class="btn btn-primary btn-sm" id="btnCopyOmit">📋 کپی فرمان «حذف» برای AI Studio</button>
          <button class="btn btn-sm" id="btnClearOmit">پاک کردن حذفیات</button>
        </div>
      </details>`;
    root.appendChild(ctrl);

    const selM = ctrl.querySelector("#pMonth");
    J_MONTHS.forEach((m, i) => {
      const o = document.createElement("option"); o.value = i; o.textContent = m;
      if (i === startCfg.month) o.selected = true;
      selM.appendChild(o);
    });
    function updDate() {
      const m = parseInt(selM.value, 10);
      let d = parseInt(ctrl.querySelector("#pDay").value, 10) || 1;
      d = Math.max(1, Math.min(J_DAYS[m], d));
      startCfg = { month: m, day: d }; safeSet(START_KEY, startCfg); switchTab("planner");
    }
    selM.onchange = updDate; ctrl.querySelector("#pDay").onchange = updDate;
    ctrl.querySelector("#btnResetTicks").onclick = () => {
      if (confirm("همه تیک‌های ۲۱ روزه پاک شوند؟")) { checkedMap = {}; safeSet(CHK_KEY, checkedMap); switchTab("planner"); }
    };

    const chips = ctrl.querySelector("#pChips");
    UNITS.forEach(u => {
      const el = document.createElement("div");
      el.className = "chip" + (omittedSet.has(u) ? " omitted" : "");
      el.textContent = u;
      el.onclick = () => {
        if (omittedSet.has(u)) omittedSet.delete(u); else omittedSet.add(u);
        safeSet(OMIT_KEY, Array.from(omittedSet)); switchTab("planner");
      };
      chips.appendChild(el);
    });
    ctrl.querySelector("#btnCopyOmit").onclick = () => {
      const arr = Array.from(omittedSet);
      if (!arr.length) { showToast("هیچ فصلی برای حذف انتخاب نشده."); return; }
      copyTextReliable("حذف " + arr.join(", "));
    };
    ctrl.querySelector("#btnClearOmit").onclick = () => { omittedSet.clear(); safeSet(OMIT_KEY, []); switchTab("planner"); };

    // کارت مدیریت برنامه شخصی کتاب‌های غیردرسی و سایر دروس
    const cpCard = document.createElement("section");
    cpCard.className = "card";
    cpCard.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:10px;">
        <div>
          <h2 style="margin:0; font-size:1.08rem;">🎯 برنامه روزانه کتاب‌ها و دروس شخصی من</h2>
          <div style="font-size:0.82rem; color:var(--muted);">هر کتاب غیردرسی (مثل «محمد») یا درس دیگر را اضافه کن و تعیین کن روزی چند فصل یا صفحه بخوانی!</div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btnAddCustomPlan">➕ افزودن کتاب / درس به برنامه</button>
      </div>
      <div id="customPlanList"></div>`;
    root.appendChild(cpCard);
    cpCard.querySelector("#btnAddCustomPlan").onclick = () => openPlanModal();

    const cpList = cpCard.querySelector("#customPlanList");
    if (!customPlans.length) {
      cpList.innerHTML = `<div style="font-size:0.84rem; color:var(--muted); padding:6px 0;">هنوز کتاب یا درس اضافه‌ای به برنامه روزانه اضافه نکرده‌ای. روی «➕ افزودن کتاب / درس به برنامه» بزن!</div>`;
    } else {
      customPlans.forEach(plan => {
        const unitLbl = plan.unit === "page" ? "صفحه در روز" : plan.unit === "minute" ? "دقیقه در روز" : "فصل در روز";
        const startLbl = (plan.startDate && typeof plan.startDate.month === "number")
          ? `شروع از ${formatJalali(plan.startDate.month, plan.startDate.day)}`
          : `شروع از روز ${toFa(plan.startDay || 1)}`;
        const row = document.createElement("div");
        row.className = "plan-card";
        row.innerHTML = `
          <div>
            <strong>📖 ${esc(plan.title)}</strong>
            <div style="font-size:0.8rem; color:var(--muted);">
              سهم روزانه: <strong>${toFa(plan.perDay)} ${unitLbl}</strong>
              • ${startLbl}
              ${plan.total ? ` • سقف کل: ${toFa(plan.total)}` : ""}
            </div>
          </div>
          <button type="button" class="btn btn-danger btn-sm" data-del-plan="${esc(plan.id)}">🗑️ حذف از برنامه</button>`;
        row.querySelector("[data-del-plan]").onclick = () => {
          if (KP.sync && typeof KP.sync.markPlanDeleted === "function") KP.sync.markPlanDeleted(plan.id);
          customPlans = customPlans.filter(x => x.id !== plan.id);
          safeSet(PLANS_KEY, customPlans);
          switchTab("planner");
          showToast("🗑️ از برنامه روزانه حذف شد.");
        };
        cpList.appendChild(row);
      });
    }

    SCHEDULE.forEach(d => {
      const active = d.tasks.map((t, idx) => {
        const rem = t.units.length ? t.units.filter(u => !omittedSet.has(u)) : [];
        if (t.units.length && !rem.length) return null;
        return Object.assign({}, t, { rem, tid: `d${d.day}_t${idx}` });
      }).filter(Boolean);
      const customForDay = customPlans
        .map(p => ({ plan: p, slice: computeCustomPlanForDay(p, d.day) }))
        .filter(x => !!x.slice);
      if (!active.length && !customForDay.length) return;

      const totalDayItems = active.length + customForDay.length;
      const doneC = active.filter(x => checkedMap[x.tid]).length + customForDay.filter(x => customPlanTicks[x.slice.tid]).length;
      const card = document.createElement("div");
      card.className = "card";
      card.style.opacity = doneC === totalDayItems ? "0.75" : "1";
      card.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
          <strong>📅 روز ${toFa(d.day)} — ${calcJalali(startCfg.month, startCfg.day, d.day - 1)}</strong>
          <div class="btn-row">
            <span class="badge ${d.finalWeek ? "b-amber" : "b-blue"}">${d.phase}</span>
            <span style="font-size:0.8rem; color:var(--muted);">${toFa(doneC)}/${toFa(totalDayItems)}</span>
            <button class="btn btn-sm" data-jump-day="${d.day}">باز کردن در «امروز»</button>
          </div>
        </div>`;
      active.forEach(t => {
        const isC = !!checkedMap[t.tid];
        const row = document.createElement("label");
        row.className = `task-item ${t.type} ${isC ? "checked" : ""}`;
        row.style.cursor = "pointer";
        const cb = document.createElement("input");
        cb.type = "checkbox"; cb.checked = isC;
        cb.onchange = () => { checkedMap[t.tid] = cb.checked; safeSet(CHK_KEY, checkedMap); switchTab("planner"); };
        const sp = document.createElement("span");
        sp.className = "task-label"; sp.style.flex = "1";
        sp.innerHTML = esc(t.prefix) + " " + t.rem.map(u => `<span class="en unit-pill">${esc(u)}</span>`).join("") + (t.note ? ` <span class="en" style="font-size:0.8rem;">${esc(t.note)}</span>` : "");
        row.appendChild(cb); row.appendChild(sp);
        card.appendChild(row);
      });
      customForDay.forEach(({ slice }) => {
        const isC = !!customPlanTicks[slice.tid];
        const row = document.createElement("label");
        row.className = `task-item custom-plan ${isC ? "checked" : ""}`;
        row.style.cursor = "pointer";
        const cb = document.createElement("input");
        cb.type = "checkbox"; cb.checked = isC;
        cb.onchange = () => { customPlanTicks[slice.tid] = cb.checked; safeSet(PLAN_TICKS_KEY, customPlanTicks); switchTab("planner"); };
        const sp = document.createElement("span");
        sp.className = "task-label"; sp.style.flex = "1";
        sp.innerHTML = `<strong>📖 برنامه شخصی:</strong> ${esc(slice.label)}`;
        row.appendChild(cb); row.appendChild(sp);
        card.appendChild(row);
      });
      card.querySelector("[data-jump-day]").onclick = () => { currentTodayDay = d.day; switchTab("today"); };
      root.appendChild(card);
    });
  }

  /* ===== باز کردن یک فصل (کتاب PDF / کتاب مطالعه / درس زبان / آزمون / مرور) ===== */
  function openItem(item, opts) {
    opts = opts || {};
    stopSpeech(); clearInterval(examTimerId);
    revokeActivePdfUrl();
    if (flashcardKeyHandler) { document.removeEventListener("keydown", flashcardKeyHandler); flashcardKeyHandler = null; }
    setPenMode(false);
    closeTocDrawer();
    hideHlToolbar(); hideHlPopover();
    document.body.classList.add("in-reader");
    document.body.classList.toggle("ruler-on", !!readerPrefs.ruler);
    currentItem = item;
    examSubmitted = false; examAnswers = {};
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    updateAiContext();

    if (!item._isLiveAuto) {
      safeSet(LAST_KEY, { id: item.id, mode: item.mode, book: item.book, unit: item.unit, at: Date.now() });
    }

    const root = document.getElementById("appRoot");
    root.innerHTML = "";

    if (item.mode === "pdf") {
      renderPdfReader(root, item, opts);
    } else if (item.mode === "book") {
      renderBookReader(root, item);
      applySavedHighlights(root, item);
    } else if (item.mode === "review") {
      renderReviewReader(root, item);
    } else if (item.mode === "exam") {
      renderExamReader(root, item);
    } else {
      renderLanguageReader(root, item, opts);
      applySavedHighlights(root, item);
    }

    if (opts.scrollTo) {
      setTimeout(() => {
        const el = document.querySelector(opts.scrollTo);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    } else if (opts.resumeScroll) {
      const savedY = getProg(item.id).lastScrollY || 0;
      setTimeout(() => window.scrollTo({ top: savedY, behavior: "smooth" }), 100);
    } else {
      window.scrollTo(0, 0);
    }
  }

  /* ===== نمایشگر حرفه‌ای فایل PDF با نشانک صفحه‌ای، ثبت نکته/هایلایت و یادداشت ===== */
  function renderPdfReader(root, item, opts) {
    opts = opts || {};
    const prog = getProg(item.id);
    if (!Array.isArray(prog.pageBookmarks)) prog.pageBookmarks = [];
    let currentPage = Math.max(1, parseInt(opts.startPage || prog.lastPage || 1, 10) || 1);

    const backTab = item.shelf === "english" ? "english" : "books";
    const backLbl = item.shelf === "english" ? "▶ قفسه زبان" : "▶ قفسه کتاب";

    const bar = document.createElement("div");
    bar.className = "reader-toolbar no-print";
    bar.innerHTML = `
      <div class="btn-row">
        <button type="button" class="btn btn-sm" id="btnBackPdf">${backLbl}</button>
        <div class="btn-row" style="gap:4px;">
          <span style="font-size:0.8rem; color:var(--muted);">صفحه:</span>
          <input type="number" id="pdfPageInput" class="pdf-page-input" min="1" value="${currentPage}" />
          <button type="button" class="btn btn-sm" id="btnPdfGoPage">برو</button>
          <button type="button" class="btn btn-sm" id="btnPdfAddPageBm" title="نشانک‌گذاری این صفحه">🔖 نشانک صفحه</button>
        </div>
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn-sm ${prog.bookmarked ? "btn-active" : ""}" id="btnBookmarkCh">${prog.bookmarked ? "🔖 نشانک‌شده" : "🔖 نشانک کتاب"}</button>
        <button type="button" class="btn btn-sm" id="btnChapterHighlights">🖍️ نکات</button>
        <button type="button" class="btn btn-sm ${focusMode ? "btn-primary" : ""}" id="btnPdfFocus">🎯 تمرکز</button>
        <button type="button" class="btn btn-sm" id="btnPdfNewTab" title="باز کردن تمام‌صفحه">↗️</button>
        <button type="button" class="btn btn-sm" id="btnPdfDownload" title="دانلود فایل PDF">⬇️ PDF</button>
      </div>`;
    root.appendChild(bar);
    updateReaderHlBadge();

    bar.querySelector("#btnBackPdf").onclick = () => switchTab(backTab);
    bar.querySelector("#btnBookmarkCh").onclick = function () {
      const p = getProg(item.id);
      p.bookmarked = !p.bookmarked;
      saveProg(item.id, p);
      this.classList.toggle("btn-active", p.bookmarked);
      this.textContent = p.bookmarked ? "🔖 نشانک‌شده" : "🔖 نشانک کتاب";
      showToast(p.bookmarked ? "🔖 کتاب به نشانک‌ها اضافه شد!" : "نشانک برداشته شد.");
    };
    bar.querySelector("#btnChapterHighlights").onclick = () => openNotebookModal(item.id);
    bar.querySelector("#btnPdfFocus").onclick = function () {
      setFocusMode(!focusMode);
      this.classList.toggle("btn-primary", focusMode);
    };

    const head = document.createElement("section");
    head.className = "today-hero";
    head.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px;">
        <div>
          <span class="badge b-amber">📄 کتاب PDF</span>
          ${item.fileSize ? `<span class="badge b-blue">${formatBytes(item.fileSize)}</span>` : ""}
          <h1 style="margin:6px 0 2px; font-size:1.25rem;">${esc(item.book)}</h1>
          ${item.author ? `<div style="font-size:0.84rem; color:var(--muted);">${esc(item.author)}</div>` : ""}
        </div>
        <label class="btn btn-sm no-print" style="margin:0;">
          <input type="checkbox" id="cbPdfDone" ${prog.readDone ? "checked" : ""} /> مطالعه تمام شد ✅
        </label>
      </div>`;
    root.appendChild(head);
    head.querySelector("#cbPdfDone").onchange = function () {
      const p = getProg(item.id); p.readDone = this.checked; saveProg(item.id, p);
      showToast(this.checked ? "✅ به عنوان مطالعه‌شده ثبت شد!" : "وضعیت مطالعه برداشته شد.");
    };

    // نوار نشانک‌های صفحه‌ای
    const bmBar = document.createElement("div");
    bmBar.className = "pdf-bm-bar no-print";
    bmBar.id = "pdfBmBar";
    root.appendChild(bmBar);

    // کانتینر اصلی PDF
    const viewerShell = document.createElement("div");
    viewerShell.className = "pdf-viewer-shell";
    viewerShell.innerHTML = `<div style="padding:36px; text-align:center; color:var(--muted);">⏳ در حال بارگذاری فایل PDF...</div>`;
    root.appendChild(viewerShell);

    function navigatePdfPage(pageNum) {
      const pNum = Math.max(1, parseInt(pageNum, 10) || 1);
      currentPage = pNum;
      const inp = bar.querySelector("#pdfPageInput");
      if (inp) inp.value = pNum;
      const p = getProg(item.id);
      p.lastPage = pNum;
      saveProg(item.id, p);
      if (activePdfObjectUrl) {
        const frame = viewerShell.querySelector("#pdfFrame");
        if (frame) {
          // بازسازی iframe برای اعمال فوری #page=N در مرورگرهای Chromium/WebView2
          const nextFrame = document.createElement("iframe");
          nextFrame.id = "pdfFrame";
          nextFrame.className = "pdf-frame";
          nextFrame.title = item.book;
          nextFrame.src = activePdfObjectUrl + "#page=" + pNum;
          frame.replaceWith(nextFrame);
        }
      }
    }

    function renderPageBookmarks() {
      const p = getProg(item.id);
      const list = Array.isArray(p.pageBookmarks) ? p.pageBookmarks : [];
      bmBar.innerHTML = "";
      if (!list.length) return;
      const lbl = document.createElement("span");
      lbl.style.fontSize = "0.78rem"; lbl.style.color = "var(--muted)";
      lbl.textContent = "نشانک‌های صفحه:";
      bmBar.appendChild(lbl);
      list.forEach(bm => {
        const chip = document.createElement("span");
        chip.className = "pdf-bm-chip";
        chip.innerHTML = `<span>🔖 ص ${toFa(bm.page)}${bm.label ? " — " + esc(bm.label) : ""}</span><button type="button" class="bm-x" title="حذف نشانک">✖</button>`;
        chip.onclick = e => {
          if (e.target.classList.contains("bm-x")) {
            const pr = getProg(item.id);
            pr.pageBookmarks = (pr.pageBookmarks || []).filter(x => x.id !== bm.id);
            saveProg(item.id, pr);
            renderPageBookmarks();
            return;
          }
          navigatePdfPage(bm.page);
          showToast(`📖 رفت به صفحه ${toFa(bm.page)}`);
        };
        bmBar.appendChild(chip);
      });
    }
    renderPageBookmarks();

    bar.querySelector("#btnPdfGoPage").onclick = () => navigatePdfPage(bar.querySelector("#pdfPageInput").value);
    bar.querySelector("#pdfPageInput").addEventListener("keydown", e => {
      if (e.key === "Enter") navigatePdfPage(e.target.value);
    });
    bar.querySelector("#btnPdfAddPageBm").onclick = () => {
      const pg = Math.max(1, parseInt(bar.querySelector("#pdfPageInput").value, 10) || currentPage);
      const noteLbl = prompt(`عنوان کوتاه برای نشانک صفحه ${pg} (اختیاری):`, "");
      if (noteLbl === null) return;
      const p = getProg(item.id);
      if (!Array.isArray(p.pageBookmarks)) p.pageBookmarks = [];
      p.pageBookmarks.push({ id: "pbm_" + Date.now(), page: pg, label: noteLbl.trim() });
      p.lastPage = pg;
      saveProg(item.id, p);
      renderPageBookmarks();
      showToast(`🔖 صفحه ${toFa(pg)} نشانک شد!`);
    };

    function mountPdfBlob(blob) {
      revokeActivePdfUrl();
      activePdfObjectUrl = URL.createObjectURL(blob);
      viewerShell.innerHTML = "";
      const frame = document.createElement("iframe");
      frame.id = "pdfFrame";
      frame.className = "pdf-frame";
      frame.title = item.book;
      frame.src = activePdfObjectUrl + "#page=" + currentPage;
      viewerShell.appendChild(frame);

      bar.querySelector("#btnPdfNewTab").onclick = () => {
        if (activePdfObjectUrl) window.open(activePdfObjectUrl + "#page=" + currentPage, "_blank", "noopener");
      };
      bar.querySelector("#btnPdfDownload").onclick = () => {
        if (!activePdfObjectUrl) return;
        const a = document.createElement("a");
        a.href = activePdfObjectUrl;
        a.download = item.fileName || ((item.book || "book").replace(/[^\w\u0600-\u06FF-]+/g, "_") + ".pdf");
        a.click();
      };
    }

    getPdfBlob(item.id).then(blob => {
      if (blob) {
        mountPdfBlob(blob);
      } else {
        viewerShell.innerHTML = `
          <div style="padding:32px 18px; text-align:center;">
            <div style="font-size:2.2rem; margin-bottom:6px;">📂</div>
            <strong>فایل PDF روی این دستگاه موجود نیست</strong>
            <p style="font-size:0.84rem; color:var(--muted); max-width:460px; margin:6px auto 14px;">
              احتمالاً این کتاب از فایل پشتیبان یک دستگاه دیگر بازیابی شده است. فایل PDF اصلی را دوباره انتخاب کن تا تمام یادداشت‌ها و نشانک‌هایت فوراً وصل شوند!
            </p>
            <label class="btn btn-primary">
              📄 اتصال مجدد فایل PDF
              <input type="file" id="inpReattachPdf" accept=".pdf,application/pdf" class="hidden" />
            </label>
          </div>`;
        const reInp = viewerShell.querySelector("#inpReattachPdf");
        if (reInp) {
          reInp.onchange = async ev => {
            const f = ev.target.files[0]; if (!f) return;
            await savePdfBlob(item.id, f);
            item.fileSize = f.size;
            item.fileName = f.name;
            safeSet(LIB_KEY, library);
            mountPdfBlob(f);
            showToast("✅ فایل PDF با موفقیت متصل شد!");
          };
        }
      }
    }).catch(err => {
      viewerShell.innerHTML = `<div class="box-red" style="margin:14px;">❌ خطا در بارگذاری PDF: ${esc(err && err.message ? err.message : "خطای ناشناخته")}</div>`;
    });

    // بخش ثبت نکته/نقل‌قول از PDF (متصل به دفترچه نکات 🖍️)
    const hlCard = document.createElement("section");
    hlCard.className = "card no-print";
    hlCard.innerHTML = `
      <h3 style="margin:0 0 8px; font-size:1rem;">🖍️ ثبت نکته یا نقل‌قول از این PDF (ذخیره در دفترچه نکات)</h3>
      <div class="pdf-hl-capture">
        <div class="btn-row" style="justify-content:space-between;">
          <div class="btn-row" id="pdfHlColors">
            <button type="button" class="btn btn-sm btn-primary" data-phc="yellow">🟡 مهم</button>
            <button type="button" class="btn btn-sm" data-phc="green">🟢 تأیید</button>
            <button type="button" class="btn btn-sm" data-phc="blue">🔵 نکته/گرامر</button>
            <button type="button" class="btn btn-sm" data-phc="pink">🩷 سخت/تله</button>
          </div>
          <div class="btn-row" style="font-size:0.82rem;">
            <span>شماره صفحه:</span>
            <input type="number" id="pdfHlPage" class="pdf-page-input" min="1" value="${currentPage}" />
          </div>
        </div>
        <textarea id="pdfHlQuote" class="field" style="min-height:64px;" placeholder="جمله مهم یا نقل‌قولی که از PDF کپی کردی را اینجا پیست کن..."></textarea>
        <input type="text" id="pdfHlNote" class="text-in" placeholder="یادداشت یا توضیح شخصی (اختیاری)..." />
        <div class="btn-row" style="justify-content:flex-end;">
          <button type="button" class="btn btn-sm" id="btnPdfHlAskAi">🤖 ارسال متن به AI</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnPdfHlSave">🖍️ ذخیره در دفترچه نکات</button>
        </div>
      </div>`;
    root.appendChild(hlCard);

    let chosenColor = "yellow";
    hlCard.querySelectorAll("[data-phc]").forEach(b => {
      b.onclick = () => {
        chosenColor = b.dataset.phc;
        hlCard.querySelectorAll("[data-phc]").forEach(x => x.classList.remove("btn-primary"));
        b.classList.add("btn-primary");
      };
    });
    hlCard.querySelector("#btnPdfHlAskAi").onclick = () => {
      const q = hlCard.querySelector("#pdfHlQuote").value.trim();
      if (!q) { showToast("اول یک متن یا سؤال در کادر بالا بنویس/پیست کن!"); return; }
      if (KP.ai && KP.ai.askSelection) KP.ai.askSelection(q);
    };
    hlCard.querySelector("#btnPdfHlSave").onclick = () => {
      const quote = hlCard.querySelector("#pdfHlQuote").value.trim();
      const note = hlCard.querySelector("#pdfHlNote").value.trim();
      const pg = Math.max(1, parseInt(hlCard.querySelector("#pdfHlPage").value, 10) || currentPage);
      if (!quote) { showToast("متن نقل‌قول یا نکته را وارد کن!"); return; }
      const p = getProg(item.id);
      p.highlights.push({
        id: "hl_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
        text: `[ص ${toFa(pg)}] ` + quote.slice(0, 420),
        color: chosenColor,
        note,
        page: pg,
        createdAt: Date.now()
      });
      p.lastPage = pg;
      saveProg(item.id, p);
      hlCard.querySelector("#pdfHlQuote").value = "";
      hlCard.querySelector("#pdfHlNote").value = "";
      updateReaderHlBadge();
      showToast("🖍️ نکته در دفترچه هایلایت‌ها ذخیره شد!");
    };

    // یادداشت شخصی فصل/کتاب
    root.appendChild(buildUnitScratchpad(item));
  }

  /* ===== کتاب‌خوان حرفه‌ای (مخصوص کتاب رودنسون و کتاب‌های مطالعه آزاد!) ===== */
  function renderBookReader(root, item) {
    const prog = getProg(item.id);
    const mins = estimateReadMinutes(item);

    const bar = document.createElement("div");
    bar.className = "reader-toolbar no-print";
    bar.innerHTML = `
      <div class="btn-row">
        <button class="btn btn-sm" id="btnBackBooks">▶ قفسه کتاب</button>
        <div class="sec-nav">
          ${(item.characters || []).length ? `<a href="#bk-chars">🎭 شخصیت‌ها</a>` : ""}
          ${(item.timeline || []).length ? `<a href="#bk-time">⏳ خط زمانی</a>` : ""}
          <a href="#bk-secs">📖 متن و نقد</a>
          ${(item.takeaways || []).length ? `<a href="#bk-sum">🧠 جمع‌بندی</a>` : ""}
          ${(item.discussions || []).length ? `<a href="#bk-disc">💬 گفتگو</a>` : ""}
        </div>
      </div>
      <div class="btn-row" id="bkToolsRight">
        <button type="button" class="btn btn-sm" id="btnOpenToc" title="فهرست سریع زیربخش‌های فصل">📑 فهرست</button>
        <button type="button" class="btn btn-sm" id="btnTogglePen" title="قلم هایلایتر فعال (کشیدن روی متن = هایلایت فوری)">🖍️ قلم</button>
        <button type="button" class="btn btn-sm" id="btnToggleFind" title="جستجو در متن همین فصل">🔍</button>
        <button type="button" class="btn btn-sm ${prog.bookmarked ? "btn-active" : ""}" id="btnBookmarkCh" title="نشانک‌گذاری فصل">${prog.bookmarked ? "🔖 نشانک‌شده" : "🔖 نشانک"}</button>
        <button type="button" class="btn btn-sm" id="btnChapterHighlights" title="هایلایت‌ها و یادداشت‌های این فصل">🖍️ نکات</button>
        <button type="button" class="btn btn-sm" id="btnToggleAcc">📂 جزئیات</button>
        <button type="button" class="btn btn-sm" id="btnPrintBook">🖨️</button>
        <button type="button" class="btn btn-sm" id="btnDlStandalone">⬇️ HTML</button>
      </div>`;
    root.appendChild(bar);
    root.appendChild(buildPenAndFindBars(root));

    const rightTools = bar.querySelector("#bkToolsRight");
    rightTools.insertBefore(buildComfortControl(), rightTools.firstChild);

    bar.querySelector("#btnOpenToc").onclick = () => openTocDrawer(item);
    bar.querySelector("#btnTogglePen").onclick = () => {
      setPenMode(!penMode);
      showToast(penMode ? "🖍️ قلم هایلایتر روشن شد! روی هر متنی بکش تا فوری هایلایت شود." : "قلم هایلایتر خاموش شد.");
    };
    bar.querySelector("#btnToggleFind").onclick = () => {
      const fb = document.getElementById("chapterFindBar");
      if (!fb) return;
      const open = fb.classList.toggle("open");
      if (open) fb.querySelector("#inpChapterFind").focus();
      else clearChapterFindMarks(root);
    };

    bar.querySelector("#btnBackBooks").onclick = () => { selectedBookTitle = item.book; switchTab("books"); };
    bar.querySelector("#btnBookmarkCh").onclick = function () {
      const p = getProg(item.id);
      p.bookmarked = !p.bookmarked;
      saveProg(item.id, p);
      this.classList.toggle("btn-active", p.bookmarked);
      this.textContent = p.bookmarked ? "🔖 نشانک‌شده" : "🔖 نشانک";
      showToast(p.bookmarked ? "🔖 فصل به نشانک‌ها اضافه شد!" : "نشانک برداشته شد.");
    };
    bar.querySelector("#btnChapterHighlights").onclick = () => openNotebookModal(item.id);
    let accOpen = false;
    bar.querySelector("#btnToggleAcc").onclick = () => {
      accOpen = !accOpen;
      root.querySelectorAll("details.acc").forEach(d => d.open = accOpen);
    };
    bar.querySelector("#btnPrintBook").onclick = () => window.print();
    bar.querySelector("#btnDlStandalone").onclick = exportStandaloneHtml;

    // هدر فصل کتاب
    const totalSecs = (item.sections || []).length;
    const secDoneMap = prog.secDone || {};
    const doneSecsCount = (item.sections || []).filter((_, i) => secDoneMap[i]).length;
    const secPct = totalSecs ? Math.round((doneSecsCount / totalSecs) * 100) : 0;

    const head = document.createElement("section");
    head.className = "today-hero";
    head.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:10px;">
        <div>
          <span class="badge b-amber">📖 ${esc(item.book)}</span>
          ${item.pages ? `<span class="badge b-blue">صفحات چاپی: ${esc(item.pages)}</span>` : ""}
          <span class="badge b-green">⏱️ ~${toFa(mins)} دقیقه مطالعه</span>
          <h1 style="margin:6px 0 4px; font-size:1.3rem;">${esc(item.unit)}</h1>
          ${item.author ? `<div style="font-size:0.84rem; color:var(--muted);">${esc(item.author)}</div>` : ""}
          <div style="font-size:0.79rem; color:var(--muted); margin-top:4px;">💡 ابزارهای بالا: «🖍️ قلم» برای هایلایت یک‌ضرب، «🔍» جستجو در فصل، «📑 فهرست» و «Aa خواندن» (تم OLED و خط‌کش مطالعه).</div>
        </div>
        <div class="btn-row no-print">
          <button type="button" class="btn btn-sm" id="btnPlanThisBook">📅 به برنامه روزانه</button>
          <label class="btn btn-sm" style="margin:0;">
            <input type="checkbox" id="cbBookDone" ${prog.readDone ? "checked" : ""} /> مطالعه تمام شد ✅
          </label>
        </div>
      </div>
      ${totalSecs ? `
        <div class="progress-track" style="margin-top:10px;"><div class="progress-fill" id="bkSecBar" style="width:${secPct}%"></div></div>
        <div id="bkSecLbl" style="font-size:0.78rem; color:var(--muted); margin-top:4px;">پیشرفت زیربخش‌های فصل: <strong>${toFa(doneSecsCount)} از ${toFa(totalSecs)}</strong> (${toFa(secPct)}%)</div>
      ` : ""}`;
    root.appendChild(head);
    head.querySelector("#btnPlanThisBook").onclick = () => openPlanModal({ bookTitle: item.book });
    head.querySelector("#cbBookDone").onchange = function () {
      const p = getProg(item.id); p.readDone = this.checked; saveProg(item.id, p);
      showToast(this.checked ? "✅ این فصل به عنوان مطالعه‌شده ثبت شد!" : "وضعیت مطالعه برداشته شد.");
    };

    function updateBookSecProgress() {
      if (!totalSecs) return;
      const p = getProg(item.id);
      const dm = p.secDone || {};
      const dc = (item.sections || []).filter((_, i) => dm[i]).length;
      const pc = Math.round((dc / totalSecs) * 100);
      const barEl = head.querySelector("#bkSecBar");
      const lblEl = head.querySelector("#bkSecLbl");
      if (barEl) barEl.style.width = pc + "%";
      if (lblEl) lblEl.innerHTML = `پیشرفت زیربخش‌های فصل: <strong>${toFa(dc)} از ${toFa(totalSecs)}</strong> (${toFa(pc)}%)`;
    }

    if (item.warning) {
      const w = document.createElement("div"); w.className = "box-red";
      w.innerHTML = "⚠️ <strong>هشدار خوانایی PDF:</strong> " + formatRich(item.warning);
      root.appendChild(w);
    }

    // ۱. شناسنامه شخصیت‌ها / مفاهیم کلیدی (تاشو)
    if ((item.characters || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text"; sec.id = "bk-chars";
      const det = document.createElement("details"); det.className = "acc";
      det.innerHTML = `<summary>🎭 کی به کیه؟ (شناسنامه شخصیت‌ها و مفاهیم کلیدی این فصل — ${toFa(item.characters.length)} مورد)</summary><div class="acc-body"></div>`;
      const body = det.querySelector(".acc-body");
      item.characters.forEach(c => {
        body.innerHTML += `<div class="box" style="margin-bottom:8px;"><strong>${formatRich(c.name)}</strong> ${c.role ? `<span class="badge b-blue">${esc(c.role)}</span>` : ""}<div style="margin-top:4px;">${formatRich(c.desc)}</div></div>`;
      });
      sec.appendChild(det);
      root.appendChild(sec);
    }

    // ۲. خط زمانی فصل
    if ((item.timeline || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text"; sec.id = "bk-time";
      sec.innerHTML = `<h2 style="margin:0 0 10px; font-size:1.1rem;">⏳ خط زمانی و نقشه مسیر فصل</h2><div class="timeline"></div>`;
      const tl = sec.querySelector(".timeline");
      item.timeline.forEach(t => {
        tl.innerHTML += `<div class="tl-item">${t.date ? `<span class="badge b-amber">${esc(t.date)}</span> ` : ""}<strong>${formatRich(t.title)}</strong>${t.desc ? `<div style="font-size:0.92em; color:var(--muted);">${formatRich(t.desc)}</div>` : ""}</div>`;
      });
      root.appendChild(sec);
    }

    // ۳. زیربخش‌های اصلی (با دکمه تیک مطالعه هر زیربخش)
    const secsWrap = document.createElement("div"); secsWrap.id = "bk-secs";
    (item.sections || []).forEach((s, idx) => {
      const isSecDone = !!(prog.secDone && prog.secDone[idx]);
      const card = document.createElement("section");
      card.className = "card reader-text";
      card.id = "bk-sec-" + idx;
      let h = `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:6px; margin-bottom:8px;">
          <h2 style="margin:0; font-size:1.12rem; color:var(--primary);">${toFa(idx + 1)}. ${formatRich(s.title)}</h2>
          <div class="btn-row">
            ${s.pages ? `<span class="badge b-blue">ص ${esc(s.pages)}</span>` : ""}
            <button type="button" class="sec-done-btn no-print ${isSecDone ? "done" : ""}" data-sec-idx="${idx}">${isSecDone ? "✅ خوانده شد" : "○ خواندم"}</button>
          </div>
        </div>`;
      if (s.summary) h += `<p style="margin:6px 0 10px;">${formatRich(s.summary)}</p>`;
      if (s.fullText) {
        h += `
          <details class="acc">
            <summary>📖 باز کردن روایت کامل و جزئیات کتاب ${s.pages ? `(ص ${esc(s.pages)})` : ""}</summary>
            <div class="acc-body">${formatRich(s.fullText)}</div>
          </details>`;
      }
      if (s.confirm) h += `<div class="box-green"><strong>✅ تأیید علمی:</strong><div style="margin-top:3px;">${formatRich(s.confirm)}</div></div>`;
      if (s.critique) h += `<div class="box-amber"><strong>⚠️ نقد و اصلاح علمی (پژوهش‌های مدرن):</strong><div style="margin-top:3px;">${formatRich(s.critique)}</div></div>`;
      if (s.complement) h += `<div class="box-purple"><strong>🧩 تکمیل داستان:</strong><div style="margin-top:3px;">${formatRich(s.complement)}</div></div>`;
      if (s.specialBox && s.specialBox.text) {
        h += `<div class="box-iran"><strong>${formatRich(s.specialBox.badge || "🇮🇷 زاویه تاریخ ایران (تحلیل عمیق)")}</strong><div style="margin-top:4px;">${formatRich(s.specialBox.text)}</div></div>`;
      }
      card.innerHTML = h;
      const doneBtn = card.querySelector("[data-sec-idx]");
      if (doneBtn) {
        doneBtn.onclick = function () {
          const p = getProg(item.id);
          if (!p.secDone) p.secDone = {};
          p.secDone[idx] = !p.secDone[idx];
          saveProg(item.id, p);
          this.classList.toggle("done", p.secDone[idx]);
          this.textContent = p.secDone[idx] ? "✅ خوانده شد" : "○ خواندم";
          updateBookSecProgress();
        };
      }
      secsWrap.appendChild(card);
    });
    root.appendChild(secsWrap);

    // ۴. جمع‌بندی ۶۰ ثانیه
    if ((item.takeaways || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text"; sec.id = "bk-sum";
      sec.innerHTML = `<h2 style="margin:0 0 10px; font-size:1.1rem;">🧠 جمع‌بندی در ۶۰ ثانیه</h2><ul style="margin:0; padding-right:20px;">${item.takeaways.map(t => `<li style="margin-bottom:6px;">${formatRich(t)}</li>`).join("")}</ul>`;
      root.appendChild(sec);
    }

    // ۵. ایستگاه گفتگو
    if ((item.discussions || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text no-print"; sec.id = "bk-disc";
      sec.innerHTML = `<h2 style="margin:0 0 6px; font-size:1.1rem;">💬 ایستگاه گفتگو: نظر تو چیه؟</h2><div style="font-size:0.84rem; color:var(--muted); margin-bottom:12px;">پاسخ‌هایت خودکار ذخیره می‌شوند؛ بعد می‌توانی کپی کنی یا همین‌جا مستقیم با دستیار AI بحث کنی!</div>`;
      item.discussions.forEach((dq, i) => {
        const qText = typeof dq === "string" ? dq : (dq.q || "");
        const wrap = document.createElement("div");
        wrap.style.marginBottom = "12px";
        wrap.innerHTML = `<label style="display:block; font-weight:700; margin-bottom:5px;">${toFa(i + 1)}) ${formatRich(qText)}</label>`;
        const ta = document.createElement("textarea");
        ta.className = "field";
        ta.placeholder = "تحلیل و نظرت را اینجا بنویس (ذخیره خودکار)...";
        ta.value = prog.notes["q" + i] || "";
        ta.oninput = () => { const p = getProg(item.id); p.notes["q" + i] = ta.value; saveProg(item.id, p); };
        wrap.appendChild(ta);
        sec.appendChild(wrap);
      });

      function compileDiscussionText() {
        const p = getProg(item.id);
        const lines = [`=== ایستگاه گفتگو: ${item.book} — ${item.unit} ===`];
        item.discussions.forEach((dq, i) => {
          const qText = typeof dq === "string" ? dq : (dq.q || "");
          lines.push(`\nسؤال ${i + 1}: ${qText}`);
          lines.push(`نظر من: ${(p.notes && p.notes["q" + i]) ? p.notes["q" + i] : "(پاسخی ننوشته‌ام)"}`);
        });
        lines.push("\nلطفاً مثل یک هم‌صحبت پژوهشگر و بی‌طرف، نظرهایم را نقد و بررسی کن و با سند تاریخی به چالش بکش.");
        return lines.join("\n");
      }

      const btnBar = document.createElement("div");
      btnBar.className = "btn-row";
      const bCopy = document.createElement("button"); bCopy.className = "btn btn-primary"; bCopy.textContent = "📋 کپی نظرهای من برای بحث در چت";
      const bLive = document.createElement("button"); bLive.className = "btn"; bLive.textContent = "🤖 ارسال مستقیم به دستیار زنده AI";
      const outTa = document.createElement("textarea"); outTa.className = "field hidden"; outTa.style.marginTop = "8px"; outTa.readOnly = true;

      bCopy.onclick = () => { outTa.classList.remove("hidden"); copyTextReliable(compileDiscussionText(), outTa); };
      bLive.onclick = () => {
        if (KP.ai && typeof KP.ai.openWithPrompt === "function") {
          KP.ai.openWithPrompt(compileDiscussionText());
        } else {
          document.getElementById("aiDrawer").classList.add("open");
          document.getElementById("aiPromptIn").value = compileDiscussionText();
        }
        showToast("متن نظرهایت در چت AI قرار گرفت؛ دکمه ارسال را بزن!");
      };
      btnBar.appendChild(bCopy); btnBar.appendChild(bLive);
      sec.appendChild(btnBar); sec.appendChild(outTa);
      root.appendChild(sec);
    }

    // ۶. یادداشت سریع فصل
    root.appendChild(buildUnitScratchpad(item));
  }

  /* ===== جزوه‌خوان زبان انگلیسی (لغات صوتی، گرامر، ریدینگ، تمرین، هایلایتر، آزمونک تصادفی) ===== */
  function renderLanguageReader(root, item, opts) {
    let hideFa = !!opts.hideFa;
    let vocabFilter = opts.vocabFilter || "all";
    const prog = getProg(item.id);

    const navItems = [];
    if ((item.vocab || []).length) navItems.push(["#sec-vocab", "🟢 لغات"]);
    if ((item.grammar || []).length) navItems.push(["#sec-grammar", "🔵 گرامر"]);
    if ((item.readings || []).length) navItems.push(["#sec-readings", "🟣 ریدینگ"]);
    if ((item.patterns || []).length) navItems.push(["#sec-patterns", "💬 مکالمه"]);
    if ((item.exercises || []).length) navItems.push(["#sec-exercises", "✍️ تمرین PDF"]);
    if ((item.traps || []).length) navItems.push(["#sec-traps", "⚠️ تله‌ها"]);
    if ((item.quiz || []).length) navItems.push(["#sec-quiz", "🎯 آزمونک"]);
    navItems.push(["#sec-report", "📋 گزارش"]);

    const bar = document.createElement("div");
    bar.className = "reader-toolbar no-print";
    bar.innerHTML = `
      <div class="btn-row">
        <button class="btn btn-sm" id="btnBackEng">▶ قفسه زبان</button>
        <div class="sec-nav">${navItems.map(x => `<a href="${x[0]}">${x[1]}</a>`).join("")}</div>
      </div>
      <div class="btn-row" id="engToolsRight">
        <button type="button" class="btn btn-sm" id="btnOpenToc" title="فهرست سریع بخش‌های درس">📑 فهرست</button>
        <button type="button" class="btn btn-sm" id="btnTogglePen" title="قلم هایلایتر فعال (کشیدن روی متن = هایلایت فوری)">🖍️ قلم</button>
        <button type="button" class="btn btn-sm" id="btnToggleFind" title="جستجو در متن همین درس">🔍</button>
        <button type="button" class="btn btn-sm ${prog.bookmarked ? "btn-active" : ""}" id="btnBookmarkCh" title="نشانک‌گذاری درس">${prog.bookmarked ? "🔖 نشانک‌شده" : "🔖 نشانک"}</button>
        <button type="button" class="btn btn-sm" id="btnChapterHighlights" title="هایلایت‌ها و یادداشت‌های این فصل">🖍️ نکات</button>
        <button type="button" class="btn btn-sm" id="btnDlEng">⬇️ HTML</button>
      </div>`;
    root.appendChild(bar);
    root.appendChild(buildPenAndFindBars(root));

    const rightTools = bar.querySelector("#engToolsRight");
    rightTools.insertBefore(buildComfortControl(), rightTools.firstChild);

    bar.querySelector("#btnOpenToc").onclick = () => openTocDrawer(item);
    bar.querySelector("#btnTogglePen").onclick = () => {
      setPenMode(!penMode);
      showToast(penMode ? "🖍️ قلم هایلایتر روشن شد! روی هر متنی بکش تا فوری هایلایت شود." : "قلم هایلایتر خاموش شد.");
    };
    bar.querySelector("#btnToggleFind").onclick = () => {
      const fb = document.getElementById("chapterFindBar");
      if (!fb) return;
      const open = fb.classList.toggle("open");
      if (open) fb.querySelector("#inpChapterFind").focus();
      else clearChapterFindMarks(root);
    };

    bar.querySelector("#btnBackEng").onclick = () => switchTab("english");
    bar.querySelector("#btnBookmarkCh").onclick = function () {
      const p = getProg(item.id);
      p.bookmarked = !p.bookmarked;
      saveProg(item.id, p);
      this.classList.toggle("btn-active", p.bookmarked);
      this.textContent = p.bookmarked ? "🔖 نشانک‌شده" : "🔖 نشانک";
      showToast(p.bookmarked ? "🔖 درس نشانک شد!" : "نشانک برداشته شد.");
    };
    bar.querySelector("#btnChapterHighlights").onclick = () => openNotebookModal(item.id);
    bar.querySelector("#btnDlEng").onclick = exportStandaloneHtml;

    const hero = document.createElement("div");
    hero.className = "today-hero";
    hero.innerHTML = `
      <span class="badge b-green">📘 جزوه سبک خیلی سبز</span>
      <span class="badge b-blue">${esc(item.book)}</span>
      <h1 style="margin:6px 0 4px; font-size:1.22rem;">${esc(item.unit)}</h1>
      <div style="font-size:0.83rem; color:var(--muted);">🎧 دکمه 🔊 تلفظ آفلاین است • 🖍️ هر جمله یا قاعده‌ای را انتخاب کنی قلم هایلایتر و توضیح فوری AI باز می‌شود!</div>`;
    root.appendChild(hero);

    if (item.warning) {
      const w = document.createElement("div"); w.className = "box-red";
      w.innerHTML = "⚠️ " + formatRich(item.warning);
      root.appendChild(w);
    }

    // ۱. لغات
    if ((item.vocab || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text"; sec.id = "sec-vocab";
      sec.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px;">
          <h2 style="margin:0; font-size:1.1rem;">🟢 بانک کامل لغات (${toFa(item.vocab.length)} لغت)</h2>
          <span id="vPctBadge" class="badge b-green">0%</span>
        </div>
        <div class="progress-track"><div class="progress-fill" id="vPctBar"></div></div>
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; margin:12px 0;">
          <div class="btn-row">
            <button class="btn btn-sm ${vocabFilter === "all" ? "btn-primary" : ""}" data-vf="all">همه</button>
            <button class="btn btn-sm ${vocabFilter === "star" ? "btn-primary" : ""}" data-vf="star">⭐ حیاتی</button>
            <button class="btn btn-sm ${vocabFilter === "unknown" ? "btn-primary" : ""}" data-vf="unknown">فقط بلد نیستم</button>
            <button class="btn btn-sm ${vocabFilter === "hard" ? "btn-primary" : ""}" data-vf="hard">سخت‌ها 🚩</button>
          </div>
          <button class="btn btn-sm" id="btnHideFa">${hideFa ? "👁️ نمایش معنی فارسی" : "🙈 مخفی کردن معنی فارسی"}</button>
        </div>
        <div class="vocab-grid" id="vGrid"></div>`;
      root.appendChild(sec);

      const grid = sec.querySelector("#vGrid");
      function drawV() {
        const p = getProg(item.id);
        const tot = item.vocab.length, kn = item.vocab.filter(v => p.known[v.w]).length;
        const pc = tot ? Math.round((kn / tot) * 100) : 0;
        sec.querySelector("#vPctBadge").textContent = `تسلط: ${toFa(kn)} از ${toFa(tot)} (${toFa(pc)}%)`;
        sec.querySelector("#vPctBar").style.width = pc + "%";
        grid.className = "vocab-grid" + (hideFa ? " hide-fa" : "");
        grid.innerHTML = "";
        item.vocab.forEach(v => {
          const isK = !!p.known[v.w], isH = !!p.hard[v.w];
          if (vocabFilter === "star" && !v.star) return;
          if (vocabFilter === "unknown" && isK) return;
          if (vocabFilter === "hard" && !isH) return;

          const c = document.createElement("div");
          c.className = "v-card" + (isK ? " is-known" : "") + (isH ? " is-hard" : "");
          const top = document.createElement("div");
          top.style.display = "flex"; top.style.justifyContent = "space-between"; top.style.gap = "6px";
          top.innerHTML = `<div><span class="en" style="font-size:1.05rem; font-weight:800; color:var(--primary);">${esc(v.w)}</span> ${v.pos ? `<span class="badge b-blue">${esc(v.pos)}</span>` : ""} ${v.star ? "⭐" : ""}${v.pr ? `<div style="font-size:0.8rem; color:var(--muted);">${formatRich(v.pr)}</div>` : ""}</div>`;
          const ab = document.createElement("div"); ab.className = "btn-row";
          const bs = document.createElement("button"); bs.className = "btn-icon"; bs.textContent = "🔊"; bs.dataset.speak = v.w;
          const bt = document.createElement("a"); bt.className = "btn-icon"; bt.textContent = "🌐"; bt.target = "_blank"; bt.rel = "noopener"; bt.href = gTrans(v.w);
          ab.appendChild(bs); ab.appendChild(bt); top.appendChild(ab); c.appendChild(top);

          const fa = document.createElement("div"); fa.className = "v-fa"; fa.style.fontWeight = "700"; fa.innerHTML = formatRich(v.fa);
          c.appendChild(fa);
          if (v.syn || v.ant) {
            const sa = document.createElement("div"); sa.style.fontSize = "0.78rem"; sa.style.color = "var(--muted)";
            sa.innerHTML = (v.syn ? `هم‌معنی: <span class="en">${esc(v.syn)}</span> ` : "") + (v.ant ? `| متضاد: <span class="en">${esc(v.ant)}</span>` : "");
            c.appendChild(sa);
          }
          if (v.ex) {
            const ex = document.createElement("div"); ex.style.background = "var(--card)"; ex.style.padding = "7px 9px"; ex.style.borderRadius = "8px"; ex.style.border = "1px solid var(--border)"; ex.style.fontSize = "0.84rem";
            const r = document.createElement("div"); r.style.display = "flex"; r.style.justifyContent = "space-between"; r.style.gap = "5px";
            r.innerHTML = `<div class="en-block">${esc(v.ex)}</div>`;
            const eb = document.createElement("button"); eb.className = "btn-icon"; eb.textContent = "🔊"; eb.dataset.speak = v.ex;
            r.appendChild(eb); ex.appendChild(r);
            if (v.exFa) {
              const exFaDiv = document.createElement("div");
              exFaDiv.className = "v-ex-fa";
              exFaDiv.style.color = "var(--muted)";
              exFaDiv.style.marginTop = "2px";
              exFaDiv.innerHTML = formatRich(v.exFa);
              ex.appendChild(exFaDiv);
            }
            c.appendChild(ex);
          }
          const ft = document.createElement("div"); ft.style.display = "flex"; ft.style.justifyContent = "space-between"; ft.style.alignItems = "center";
          const lb = document.createElement("label"); lb.style.display = "flex"; lb.style.alignItems = "center"; lb.style.gap = "5px"; lb.style.fontSize = "0.82rem"; lb.style.cursor = "pointer";
          const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = isK;
          cb.onchange = () => { const pr = getProg(item.id); pr.known[v.w] = cb.checked; if (cb.checked) delete pr.hard[v.w]; saveProg(item.id, pr); drawV(); };
          lb.appendChild(cb); lb.appendChild(document.createTextNode("بلدم ✅"));
          const hb = document.createElement("button"); hb.className = "btn btn-sm"; hb.textContent = isH ? "🚩 سخت است" : "سخت 🚩";
          hb.onclick = () => { const pr = getProg(item.id); pr.hard[v.w] = !pr.hard[v.w]; if (pr.hard[v.w]) pr.known[v.w] = false; saveProg(item.id, pr); drawV(); };
          ft.appendChild(lb); ft.appendChild(hb); c.appendChild(ft);
          grid.appendChild(c);
        });
      }
      sec.querySelectorAll("[data-vf]").forEach(b => b.onclick = () => {
        vocabFilter = b.dataset.vf;
        sec.querySelectorAll("[data-vf]").forEach(x => x.classList.remove("btn-primary"));
        b.classList.add("btn-primary"); drawV();
      });
      sec.querySelector("#btnHideFa").onclick = function () {
        hideFa = !hideFa;
        this.textContent = hideFa ? "👁️ نمایش معنی فارسی" : "🙈 مخفی کردن معنی فارسی"; drawV();
      };
      drawV();
    }

    // ۲. گرامر
    if ((item.grammar || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text"; sec.id = "sec-grammar";
      sec.innerHTML = `<h2 style="margin:0 0 12px; font-size:1.1rem;">🔵 درسنامه گرامر و مهارت‌ها</h2>`;
      item.grammar.forEach(g => {
        const box = document.createElement("div"); box.className = "box";
        let h = `<h3 style="margin:0 0 6px; font-size:0.98rem;">📌 ${formatRich(g.title)}</h3>`;
        if (g.explain) h += `<p style="margin:4px 0;">${formatRich(g.explain)}</p>`;
        if (g.formula) h += `<div class="box-blue"><strong>فرمول / قاعده:</strong> ${formatRich(g.formula)}</div>`;
        (g.good || []).forEach(x => { h += `<div class="box-green">✅ <span class="en">${esc(x)}</span></div>`; });
        (g.bad || []).forEach(x => { h += `<div class="box-red">❌ <span class="en" style="text-decoration:line-through;">${esc(x)}</span></div>`; });
        if (g.tip) h += `<div class="box-amber">💡 <strong>نکته طلایی:</strong> ${formatRich(g.tip)}</div>`;
        if (g.compare) h += `<div style="font-size:0.84rem; color:var(--muted); margin-top:6px;">🔄 ${formatRich(g.compare)}</div>`;
        box.innerHTML = h; sec.appendChild(box);
      });
      root.appendChild(sec);
    }

    // ۳. ریدینگ‌ها
    if ((item.readings || []).length) root.appendChild(buildReadingsBlock(item));

    // ۴. مکالمه و رایتینگ
    if ((item.patterns || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text"; sec.id = "sec-patterns";
      sec.innerHTML = `<h2 style="margin:0 0 12px; font-size:1.1rem;">💬 الگوهای مکالمه و رایتینگ</h2>`;
      item.patterns.forEach(pt => {
        const row = document.createElement("div"); row.className = "box";
        row.style.display = "flex"; row.style.justifyContent = "space-between"; row.style.alignItems = "center"; row.style.gap = "10px";
        row.innerHTML = `<div style="flex:1;">${pt.category ? `<span class="badge b-blue">${esc(pt.category)}</span>` : ""}<div class="en-block" style="font-weight:700; margin-top:3px;">${esc(pt.en)}</div><div style="font-size:0.86rem; color:var(--muted);">${formatRich(pt.fa)}</div></div>`;
        const b = document.createElement("button"); b.className = "btn-icon"; b.textContent = "🔊"; b.dataset.speak = pt.en;
        row.appendChild(b); sec.appendChild(row);
      });
      root.appendChild(sec);
    }

    // ۵. تمرین‌های PDF
    if ((item.exercises || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text"; sec.id = "sec-exercises";
      sec.innerHTML = `<div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; margin-bottom:10px;"><h2 style="margin:0; font-size:1.1rem;">✍️ حل آموزشی تمرین‌های PDF</h2><div class="btn-row"><button class="btn btn-sm" id="exO">👁️ باز کردن همه</button><button class="btn btn-sm" id="exC">🙈 بستن همه</button></div></div>`;
      item.exercises.forEach(ex => {
        sec.innerHTML += `<h3 style="font-size:0.94rem; color:var(--primary); margin:12px 0 6px;">📌 ${formatRich(ex.title)}</h3>`;
        (ex.items || []).forEach(it => {
          sec.innerHTML += `<details class="acc"><summary>${formatRich(it.q)}</summary><div class="acc-body"><div>✅ <strong>پاسخ:</strong> ${formatRich(it.a)}</div>${it.clue ? `<div style="color:var(--muted); margin-top:4px;">🔍 <strong>سرنخ:</strong> ${formatRich(it.clue)}</div>` : ""}</div></details>`;
        });
      });
      sec.querySelector("#exO").onclick = () => sec.querySelectorAll("details.acc").forEach(d => d.open = true);
      sec.querySelector("#exC").onclick = () => sec.querySelectorAll("details.acc").forEach(d => d.open = false);
      root.appendChild(sec);
    }

    // ۶. تله‌ها
    if ((item.traps || []).length) {
      const sec = document.createElement("section");
      sec.className = "card reader-text"; sec.id = "sec-traps";
      sec.innerHTML = `<h2 style="margin:0 0 10px; font-size:1.1rem;">⚠️ تله‌های امتحانی و نکات ترکیبی</h2>`;
      item.traps.forEach(t => {
        sec.innerHTML += `<div class="box-amber">${t.isReview ? `<span class="badge b-purple" style="margin-left:5px;">مرور ۳۰٪</span>` : ""}<strong>${formatRich(t.title)}</strong><div style="margin-top:3px;">${formatRich(t.text)}</div></div>`;
      });
      root.appendChild(sec);
    }

    // ۷. آزمونک (با قابلیت تصادفی‌سازی و تکرار فقط غلط‌ها!)
    if ((item.quiz || []).length) root.appendChild(buildQuizBlock(item, false, !!opts.shuffleQuiz));

    // ۸. یادداشت شخصی فصل
    root.appendChild(buildUnitScratchpad(item));

    // ۹. گزارش چت
    root.appendChild(buildLangReportBlock(item));
  }

  function buildReadingsBlock(item) {
    const sec = document.createElement("section");
    sec.className = "card reader-text"; sec.id = "sec-readings";
    sec.innerHTML = `<h2 style="margin:0 0 10px; font-size:1.1rem;">🟣 تحلیل ریدینگ و پلیر صوتی</h2>`;
    item.readings.forEach(r => {
      const rt = document.createElement("h3"); rt.className = "en-block"; rt.style.color = "var(--primary)"; rt.textContent = "📖 " + r.title;
      sec.appendChild(rt);
      (r.paragraphs || []).forEach(p => {
        const box = document.createElement("div"); box.className = "box";
        box.innerHTML = `
          <div style="display:flex; flex-wrap:wrap; justify-content:space-between; gap:6px;"><span class="badge b-purple">${esc(p.label || "Paragraph")}</span>${p.heading ? `<span class="en">${esc(p.heading)}</span>` : ""}</div>
          ${p.topic ? `<div style="margin-top:5px;"><strong>🎯 Topic:</strong> ${formatRich(p.topic)}</div>` : ""}
          ${p.mainIdea ? `<div><strong>⭐ Main Idea:</strong> ${formatRich(p.mainIdea)}</div>` : ""}
          ${p.clues ? `<div class="box-amber" style="margin-top:6px;">🔍 ${formatRich(p.clues)}</div>` : ""}`;
        if (p.enSummary) {
          const ab = document.createElement("div"); ab.className = "btn-row"; ab.style.margin = "8px 0";
          const p1 = document.createElement("button"); p1.className = "btn btn-primary btn-sm"; p1.textContent = "▶️ پخش (1x)"; p1.dataset.speak = p.enSummary; p1.dataset.rate = "1";
          const p2 = document.createElement("button"); p2.className = "btn btn-sm"; p2.textContent = "🐢 آهسته (0.75x)"; p2.dataset.speak = p.enSummary; p2.dataset.rate = "0.75";
          const st = document.createElement("button"); st.className = "btn btn-sm"; st.textContent = "⏹️ توقف"; st.onclick = stopSpeech;
          ab.appendChild(p1); ab.appendChild(p2); ab.appendChild(st); box.appendChild(ab);
          const ed = document.createElement("div"); ed.className = "en-block"; ed.style.background = "var(--card)"; ed.style.padding = "9px 11px"; ed.style.borderRadius = "9px"; ed.style.border = "1px solid var(--border)"; ed.textContent = p.enSummary;
          box.appendChild(ed);
        }
        if (p.faTrans) {
          const fd = document.createElement("div"); fd.style.marginTop = "8px"; fd.innerHTML = "<strong>ترجمه فارسی:</strong> " + formatRich(p.faTrans);
          box.appendChild(fd);
        }
        sec.appendChild(box);
      });
    });
    return sec;
  }

  function shuffleQuiz(list) {
    const copy = list.map(q => {
      const pairs = (q.opts || []).map((o, i) => ({ o, ok: i === q.ans }));
      for (let i = pairs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pairs[i], pairs[j]] = [pairs[j], pairs[i]]; }
      return Object.assign({}, q, { opts: pairs.map(x => x.o), ans: pairs.findIndex(x => x.ok) });
    });
    for (let i = copy.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [copy[i], copy[j]] = [copy[j], copy[i]]; }
    return copy;
  }

  function buildQuizBlock(item, isExamMode, startShuffled) {
    const sec = document.createElement("section");
    sec.className = "card reader-text"; sec.id = "sec-quiz";
    let activeList = startShuffled ? shuffleQuiz(item.quiz || []) : (item.quiz || []).slice();

    function renderQList(onlyWrong) {
      if (onlyWrong) {
        const p = getProg(item.id);
        const wrongQs = new Set(Object.keys(p.wrong || {}));
        const filtered = (item.quiz || []).filter(q => wrongQs.has(q.q));
        if (!filtered.length) { showToast("🎉 عالی! هیچ سؤال غلطی برای تکرار ثبت نشده!"); return; }
        activeList = shuffleQuiz(filtered);
      }
      sec.innerHTML = "";
      let answered = 0, correct = 0;

      const top = document.createElement("div");
      top.style.display = "flex"; top.style.flexWrap = "wrap"; top.style.justifyContent = "space-between"; top.style.alignItems = "center"; top.style.gap = "8px"; top.style.marginBottom = "12px";
      top.innerHTML = `<h2 style="margin:0; font-size:1.1rem;">🎯 ${isExamMode ? "سؤالات آزمون" : "آزمونک تعاملی"} (${toFa(activeList.length)} سؤال)</h2><span id="qScore" class="badge b-blue">آماده پاسخ</span>`;
      sec.appendChild(top);

      if (!isExamMode) {
        const tools = document.createElement("div"); tools.className = "btn-row"; tools.style.marginBottom = "12px";
        const bShuf = document.createElement("button"); bShuf.className = "btn btn-sm"; bShuf.textContent = "🔀 آزمون مجدد (ترتیب تصادفی)";
        bShuf.onclick = () => { activeList = shuffleQuiz(item.quiz || []); renderQList(false); showToast("ترتیب سؤالات و گزینه‌ها تصادفی شد!"); };
        const bWrg = document.createElement("button"); bWrg.className = "btn btn-sm"; bWrg.textContent = "🎯 فقط غلط‌های قبلی";
        bWrg.onclick = () => renderQList(true);
        tools.appendChild(bShuf); tools.appendChild(bWrg);
        sec.appendChild(tools);
      }

      activeList.forEach((q, idx) => {
        const card = document.createElement("div"); card.className = "box";
        card.innerHTML = `<div style="display:flex; justify-content:space-between; margin-bottom:5px;"><strong>سؤال ${toFa(idx + 1)}</strong>${q.isReview ? `<span class="badge b-purple">مرور قبلی</span>` : `<span class="badge b-green">جدید</span>`}</div><div class="en-block" style="font-weight:700; margin-bottom:8px;">${esc(q.q)}</div>`;
        const ow = document.createElement("div");
        const exp = document.createElement("div"); exp.className = "box-green hidden"; exp.style.marginTop = "8px";
        exp.innerHTML = "💡 <strong>توضیح:</strong> " + formatRich(q.exp || "");
        let locked = false;

        (q.opts || []).forEach((opt, oi) => {
          const b = document.createElement("button"); b.className = "q-opt";
          b.textContent = String.fromCharCode(65 + oi) + ") " + opt;
          b.onclick = () => {
            if (isExamMode) {
              if (examSubmitted) return;
              examAnswers[idx] = oi;
              ow.querySelectorAll(".q-opt").forEach(x => x.classList.remove("selected"));
              b.classList.add("selected"); return;
            }
            if (locked) return; locked = true; answered++;
            const p = getProg(item.id);
            if (oi === q.ans) {
              correct++; b.classList.add("correct"); delete p.wrong[q.q];
            } else {
              b.classList.add("wrong");
              if (ow.children[q.ans]) ow.children[q.ans].classList.add("correct");
              p.wrong[q.q] = q.q + " [جواب درست: " + (q.opts[q.ans] || "") + "]";
            }
            saveProg(item.id, p);
            exp.classList.remove("hidden");
            const sc20 = ((correct / activeList.length) * 20).toFixed(1);
            sec.querySelector("#qScore").textContent = `${toFa(correct)}/${toFa(activeList.length)} (نمره ${toFa(sc20)} از ۲۰)`;
            const ra = document.getElementById("repArea"); if (ra) ra.value = makeLangReport(item);
          };
          ow.appendChild(b);
        });
        card.appendChild(ow); card.appendChild(exp); sec.appendChild(card);
      });

      if (isExamMode) {
        const fb = document.createElement("button"); fb.className = "btn btn-primary"; fb.style.width = "100%"; fb.style.justifyContent = "center"; fb.style.padding = "12px";
        fb.textContent = "🏁 پایان آزمون و تصحیح کامل";
        fb.onclick = () => {
          if (examSubmitted) return; examSubmitted = true; clearInterval(examTimerId);
          let ok = 0; const p = getProg(item.id); p.wrong = {};
          const cards = sec.querySelectorAll(".box");
          activeList.forEach((q, idx) => {
            const ops = cards[idx].querySelectorAll(".q-opt");
            const ex = cards[idx].querySelector(".box-green");
            if (ops[q.ans]) ops[q.ans].classList.add("correct");
            if (examAnswers[idx] === q.ans) ok++;
            else {
              if (examAnswers[idx] != null && ops[examAnswers[idx]]) ops[examAnswers[idx]].classList.add("wrong");
              p.wrong[q.q] = q.q + " [درست: " + (q.opts[q.ans] || "") + "]";
            }
            ex.classList.remove("hidden");
          });
          saveProg(item.id, p);
          const sc20 = activeList.length ? ((ok / activeList.length) * 20).toFixed(1) : 0;
          sec.querySelector("#qScore").textContent = `نمره نهایی: ${toFa(sc20)} از ۲۰ (${toFa(ok)} از ${toFa(activeList.length)})`;
          fb.disabled = true; fb.textContent = `✅ تصحیح شد — نمره شما: ${toFa(sc20)} از ۲۰`;
          const ra = document.getElementById("repArea"); if (ra) ra.value = makeLangReport(item);
        };
        sec.appendChild(fb);
      }
    }
    renderQList(false);
    return sec;
  }

  function makeLangReport(item) {
    const p = getProg(item.id);
    const v = item.vocab || [];
    const hard = v.filter(x => p.hard[x.w] || !p.known[x.w]).map(x => x.w);
    const known = v.filter(x => p.known[x.w]).map(x => x.w);
    const wr = Object.values(p.wrong || {});
    const lines = ["=== گزارش عملکرد از Ketabkhan Pro ===", "منبع: " + item.book + " — " + item.unit];
    if (item.mode === "review") {
      lines.push("لغات تسلط‌یافته (حذف از نقاط ضعف): " + (known.length ? known.join(", ") : "ندارد"));
      lines.push("لغات هنوز سخت: " + (hard.length ? hard.join(", ") : "ندارد"));
    } else if (v.length) {
      lines.push("تسلط لغات: " + known.length + " از " + v.length);
      lines.push("لغات سخت / تیک‌نخورده: " + (hard.length ? hard.slice(0, 35).join(", ") : "همه را بلدم!"));
    }
    if (wr.length) { lines.push("غلط‌های آزمونک:"); wr.forEach((w, i) => lines.push((i + 1) + ") " + w)); }
    lines.push("====================================");
    return lines.join("\n");
  }

  function buildLangReportBlock(item) {
    const sec = document.createElement("section");
    sec.className = "card no-print"; sec.id = "sec-report";
    sec.innerHTML = `<h3 style="margin:0 0 6px;">📋 همگام‌سازی نقاط ضعف با AI Studio</h3><div style="font-size:0.84rem; color:var(--muted);">بعد از اتمام مطالعه یا آزمونک، کپی کن و در AI Studio بفرست تا STATE BLOCK آپدیت شود.</div><div class="btn-row" style="margin-top:8px;"><button class="btn btn-primary btn-sm" id="btnCpRep">📋 کپی گزارش نقاط ضعف</button></div><textarea id="repArea" class="field" style="margin-top:8px;" readonly></textarea>`;
    const ta = sec.querySelector("#repArea");
    ta.value = makeLangReport(item);
    sec.querySelector("#btnCpRep").onclick = () => copyTextReliable(makeLangReport(item), ta);
    return sec;
  }

  /* ===== حالت آزمون جامع زمان‌دار ===== */
  function renderExamReader(root, item) {
    const mins = item.examMinutes || 30;
    examSecLeft = mins * 60;
    const bar = document.createElement("div"); bar.className = "reader-toolbar";
    bar.innerHTML = `<div class="btn-row"><button class="btn btn-sm" id="bBackE">▶ بازگشت</button><strong>⏱️ زمان: <span id="tDisp">${mins}:00</span></strong></div><div class="btn-row"><button class="btn btn-primary btn-sm" id="tGo">▶️ شروع تایمر</button><button class="btn btn-sm" id="tSt">⏸️ توقف</button></div>`;
    root.appendChild(bar);
    bar.querySelector("#bBackE").onclick = () => switchTab("english");
    bar.querySelector("#tGo").onclick = () => {
      clearInterval(examTimerId);
      examTimerId = setInterval(() => {
        if (examSecLeft > 0) {
          examSecLeft--;
          const m = Math.floor(examSecLeft / 60), s = examSecLeft % 60;
          bar.querySelector("#tDisp").textContent = String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
        } else { clearInterval(examTimerId); showToast("⏰ وقت آزمون تمام شد!"); }
      }, 1000);
    };
    bar.querySelector("#tSt").onclick = () => clearInterval(examTimerId);

    const h = document.createElement("div"); h.className = "today-hero";
    h.innerHTML = `<span class="badge b-amber">📝 آزمون جامع زمان‌دار</span><h1 style="margin:6px 0 0; font-size:1.2rem;">${esc(item.unit)}</h1>`;
    root.appendChild(h);
    if ((item.readings || []).length) root.appendChild(buildReadingsBlock(item));
    if ((item.quiz || []).length) root.appendChild(buildQuizBlock(item, true, false));
    root.appendChild(buildLangReportBlock(item));
  }

  /* ===== حالت فلش‌کارت مرور (با نوار پیشرفت و میان‌بر کیبورد) ===== */
  function renderReviewReader(root, item) {
    const bar = document.createElement("div"); bar.className = "reader-toolbar";
    bar.innerHTML = `<button class="btn btn-sm" id="bBackR">▶ بازگشت به برنامه امروز</button><span class="badge b-purple">${esc(item.unit)}</span>`;
    root.appendChild(bar);
    bar.querySelector("#bBackR").onclick = () => switchTab("today");

    const vocab = item.vocab || [];
    let idx = 0, flipped = false;
    if (vocab.length) {
      const sec = document.createElement("section"); sec.className = "card";
      sec.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h2 style="margin:0; font-size:1.08rem;">🃏 فلش‌کارت صوتی لغات سخت</h2>
          <span id="fcCnt" class="badge b-purple"></span>
        </div>
        <div class="progress-track" style="margin-bottom:12px;"><div class="progress-fill" id="fcBar"></div></div>
        <div id="fcCard" class="fc-box"></div>
        <div class="btn-row" style="justify-content:center; margin-top:12px;">
          <button class="btn" id="fcP">◀ قبلی</button>
          <button class="btn btn-primary" id="fcOk">✅ یاد گرفتم!</button>
          <button class="btn" id="fcH">🔁 هنوز سخته</button>
          <button class="btn" id="fcN">بعدی ▶</button>
        </div>
        <div style="text-align:center; font-size:0.75rem; color:var(--muted); margin-top:8px;">میان‌بر کیبورد: Space (برگرداندن) • ←/→ (جابه‌جایی) • 1 (یاد گرفتم) • 2 (سخت)</div>`;
      root.appendChild(sec);
      function drawFC() {
        const v = vocab[idx];
        sec.querySelector("#fcCnt").textContent = `کارت ${toFa(idx + 1)} از ${toFa(vocab.length)}`;
        sec.querySelector("#fcBar").style.width = Math.round(((idx + 1) / vocab.length) * 100) + "%";
        const box = sec.querySelector("#fcCard"); box.innerHTML = "";
        if (!flipped) {
          const w = document.createElement("div"); w.className = "en"; w.style.fontSize = "1.75rem"; w.style.fontWeight = "800"; w.style.color = "var(--primary)"; w.textContent = v.w;
          box.appendChild(w);
          if (v._srcUnit) {
            const uBadge = document.createElement("span");
            uBadge.className = "badge b-blue";
            uBadge.textContent = v._srcUnit;
            box.appendChild(uBadge);
          }
          const row = document.createElement("div"); row.className = "btn-row";
          const sp = document.createElement("button"); sp.className = "btn btn-sm"; sp.textContent = "🔊 پخش تلفظ";
          sp.onclick = e => { e.stopPropagation(); speakText(v.w, 0.95); };
          const tr = document.createElement("a"); tr.className = "btn btn-sm"; tr.textContent = "🌐 ترجمه"; tr.target = "_blank"; tr.rel = "noopener"; tr.href = gTrans(v.w); tr.onclick = e => e.stopPropagation();
          row.appendChild(sp); row.appendChild(tr); box.appendChild(row);
          const hint = document.createElement("div");
          hint.style.fontSize = "0.8rem"; hint.style.color = "var(--muted)";
          hint.textContent = "برای دیدن معنی کلیک کن 👇";
          box.appendChild(hint);
        } else {
          box.innerHTML = `<div style="font-size:1.25rem; font-weight:800;">${formatRich(v.fa)}</div>${v.pr ? `<div style="color:var(--muted);">${formatRich(v.pr)}</div>` : ""}${v.ex ? `<div class="en-block" style="background:var(--card); padding:8px 12px; border-radius:9px;">${esc(v.ex)}</div>` : ""}${v.exFa ? `<div style="font-size:0.85rem; color:var(--muted);">${formatRich(v.exFa)}</div>` : ""}`;
        }
      }
      const doFlip = () => { flipped = !flipped; drawFC(); };
      const doPrev = () => { idx = (idx - 1 + vocab.length) % vocab.length; flipped = false; drawFC(); };
      const doNext = () => { idx = (idx + 1) % vocab.length; flipped = false; drawFC(); };
      const doOk = () => {
        const v = vocab[idx];
        const targetId = v._srcId || item.id;
        const p = getProg(targetId); p.known[v.w] = true; delete p.hard[v.w]; saveProg(targetId, p);
        const pSelf = getProg(item.id); pSelf.known[v.w] = true; delete pSelf.hard[v.w]; saveProg(item.id, pSelf);
        idx = (idx + 1) % vocab.length; flipped = false; drawFC();
        showToast("✅ عالی! این لغت در فصل اصلی هم تیک «بلدم» خورد!");
      };
      const doHard = () => {
        const v = vocab[idx];
        const targetId = v._srcId || item.id;
        const p = getProg(targetId); p.hard[v.w] = true; p.known[v.w] = false; saveProg(targetId, p);
        idx = (idx + 1) % vocab.length; flipped = false; drawFC();
      };

      sec.querySelector("#fcCard").onclick = doFlip;
      sec.querySelector("#fcP").onclick = doPrev;
      sec.querySelector("#fcN").onclick = doNext;
      sec.querySelector("#fcOk").onclick = doOk;
      sec.querySelector("#fcH").onclick = doHard;

      flashcardKeyHandler = e => {
        if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
        if (e.code === "Space") { e.preventDefault(); doFlip(); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); doNext(); }
        else if (e.key === "ArrowRight") { e.preventDefault(); doPrev(); }
        else if (e.key === "1") { e.preventDefault(); doOk(); }
        else if (e.key === "2") { e.preventDefault(); doHard(); }
      };
      document.addEventListener("keydown", flashcardKeyHandler);
      drawFC();
    }
    if ((item.quiz || []).length) root.appendChild(buildQuizBlock(item, false, true));
    root.appendChild(buildLangReportBlock(item));
  }

  /* ===== دانلود فایل JSON تمیز برای فصل فعلی ===== */
  function exportChapterJson() {
    if (!currentItem) return;
    const blob = new Blob([JSON.stringify(currentItem, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = (currentItem.id || "chapter").replace(/[^a-zA-Z0-9_-]/g, "_") + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast("⬇️ فایل JSON این فصل دانلود شد!");
  }

  /* ===== دانلود HTML مستقل برای فصل فعلی (با تزریق inline فایل‌های CSS و JS) ===== */
  function isLocalAssetUrl(rawUrl) {
    if (!rawUrl) return false;
    return !/^(?:https?:|data:|blob:|\/\/)/i.test(rawUrl.trim());
  }

  async function fetchAssetText(url) {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) throw new Error("Failed to load " + url + " (" + res.status + ")");
    return await res.text();
  }

  async function exportStandaloneHtml() {
    if (!currentItem) return;
    try {
      const clone = document.documentElement.cloneNode(true);
      clone.querySelector("body")?.classList.remove("focus-mode");
      const r = clone.querySelector("#appRoot"); if (r) r.innerHTML = "";
      const rp = clone.querySelector("#readProgress"); if (rp) rp.style.width = "0%";
      clone.querySelectorAll(".modal-backdrop").forEach(m => m.classList.remove("open"));
      const dr = clone.querySelector("#aiDrawer"); if (dr) dr.classList.remove("open");
      const hlt = clone.querySelector("#hlToolbar"); if (hlt) hlt.classList.remove("open");
      const hlp = clone.querySelector("#hlPopover"); if (hlp) hlp.classList.remove("open");
      const toastEl = clone.querySelector("#toast");
      if (toastEl) { toastEl.classList.remove("show"); toastEl.textContent = ""; }
      const keyEl = clone.querySelector("#inpApiKey");
      if (keyEl) keyEl.removeAttribute("value");
      const baseEl = clone.querySelector("#inpApiBase");
      if (baseEl) baseEl.removeAttribute("value");

      const localLinks = Array.from(clone.querySelectorAll('link[rel="stylesheet"][href]'))
        .filter(l => isLocalAssetUrl(l.getAttribute("href")));
      for (const linkEl of localLinks) {
        const href = linkEl.getAttribute("href");
        const cssText = await fetchAssetText(href);
        const styleEl = document.createElement("style");
        styleEl.setAttribute("data-inline-asset", href);
        styleEl.textContent = cssText.replace(/<\/style/gi, "<\\/style");
        linkEl.replaceWith(styleEl);
      }

      const localScripts = Array.from(clone.querySelectorAll("script[src]"))
        .filter(s => isLocalAssetUrl(s.getAttribute("src")));
      for (const scriptEl of localScripts) {
        const src = scriptEl.getAttribute("src");
        const jsText = await fetchAssetText(src);
        const inlineScript = document.createElement("script");
        inlineScript.setAttribute("data-inline-asset", src);
        inlineScript.textContent = jsText.replace(/<\/script/gi, "<\\/script");
        scriptEl.replaceWith(inlineScript);
      }

      const emb = clone.querySelector("#embedded-item");
      if (emb) emb.textContent = JSON.stringify(currentItem).replace(/<\/script/gi, "<\\/script");

      const blob = new Blob(["<!DOCTYPE html>\n" + clone.outerHTML], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = (currentItem.id || "chapter").replace(/[^a-zA-Z0-9_-]/g, "_") + ".html";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showToast("⬇️ فایل HTML مستقل (همراه با CSS و JS داخلی) دانلود شد!");
    } catch (err) {
      exportChapterJson();
    }
  }

  /* ===== مودال افزودن PDF یا JSON ===== */
  function setAddModalTab(tab) {
    const isPdf = tab === "pdf";
    const panePdf = document.getElementById("addPanePdf");
    const paneJson = document.getElementById("addPaneJson");
    if (panePdf) panePdf.classList.toggle("hidden", !isPdf);
    if (paneJson) paneJson.classList.toggle("hidden", isPdf);
    document.querySelectorAll("#addModeTabs [data-add-tab]").forEach(b => {
      b.classList.toggle("active", b.dataset.addTab === tab);
    });
    if (!isPdf) {
      const jp = document.getElementById("jsonPaste");
      if (jp) jp.focus();
    }
  }

  function handleSelectedPdfFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      showToast("⚠️ لطفاً یک فایل با فرمت PDF انتخاب کن!");
      return;
    }
    pendingPdfFile = file;
    const lbl = document.getElementById("pdfFileLabel");
    const meta = document.getElementById("pdfFileMeta");
    const titleInp = document.getElementById("inpPdfTitle");
    if (lbl) lbl.textContent = "✅ " + file.name;
    if (meta) meta.textContent = "حجم فایل: " + formatBytes(file.size) + " — آماده ذخیره آفلاین";
    if (titleInp && !titleInp.value.trim()) {
      titleInp.value = file.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();
    }
  }

  function resetPdfModalFields() {
    pendingPdfFile = null;
    const inp = document.getElementById("inpPdfFile");
    const lbl = document.getElementById("pdfFileLabel");
    const meta = document.getElementById("pdfFileMeta");
    const titleInp = document.getElementById("inpPdfTitle");
    const authInp = document.getElementById("inpPdfAuthor");
    if (inp) inp.value = "";
    if (lbl) lbl.textContent = "فایل PDF را اینجا رها کن یا کلیک کن";
    if (meta) meta.textContent = "پشتیبانی از فایل‌های حجیم و کاملاً آفلاین (IndexedDB)";
    if (titleInp) titleInp.value = "";
    if (authInp) authInp.value = "";
  }

  function openAddModal(defaultTab, defaultShelf) {
    const tab = defaultTab || (activeTab === "books" ? "pdf" : "json");
    const selShelf = document.getElementById("selPdfShelf");
    if (selShelf) selShelf.value = defaultShelf || (activeTab === "english" ? "english" : "books");
    setAddModalTab(tab);
    document.getElementById("addModal").classList.add("open");
  }

  /* ===== راه‌اندازی اولیه ===== */
  document.addEventListener("DOMContentLoaded", () => {
    library = safeGet(LIB_KEY, []);
    checkedMap = safeGet(CHK_KEY, {});
    omittedSet = new Set(safeGet(OMIT_KEY, []));
    startCfg = safeGet(START_KEY, { month: 9, day: 11 });
    customPlans = safeGet(PLANS_KEY, []);
    customPlanTicks = safeGet(PLAN_TICKS_KEY, {});
    currentTodayDay = computeFirstPendingDay();

    applyTheme(safeGet(THEME_KEY, "light"));
    applyFont(safeGet(FONT_KEY, 16));
    applyReaderPrefs(safeGet(PREFS_KEY, { lineHeight: 1.95, width: "normal", justify: false, ruler: false }));

    if (KP.ai && typeof KP.ai.init === "function") {
      KP.ai.init({
        getCurrentItem: () => currentItem,
        getLibrary: () => library,
        safeGet,
        safeSet,
        esc,
        formatRich,
        showToast,
        copyTextReliable,
        toFa
      });
    }

    function buildFullExportPayload() {
      const progAll = {};
      library.forEach(l => { progAll[l.id] = getProg(l.id); });
      return {
        version: "Ketabkhan_Pro_v1",
        library,
        progress: progAll,
        checked: checkedMap,
        omitted: Array.from(omittedSet),
        start: startCfg,
        customPlans,
        customPlanTicks,
        aiChats: safeGet("kp_ai_chats_v1", {}),
        date: new Date().toISOString()
      };
    }

    function applySyncedPayload(p) {
      if (!p || typeof p !== "object") return;
      isApplyingRemoteSync = true;
      try {
        if (Array.isArray(p.library)) { library = p.library; safeSet(LIB_KEY, library); }
        if (p.progress) Object.keys(p.progress).forEach(id => saveProg(id, p.progress[id]));
        if (p.checked) { checkedMap = p.checked; safeSet(CHK_KEY, checkedMap); }
        if (Array.isArray(p.omitted)) { omittedSet = new Set(p.omitted); safeSet(OMIT_KEY, Array.from(omittedSet)); }
        if (p.start) { startCfg = p.start; safeSet(START_KEY, startCfg); }
        if (Array.isArray(p.customPlans)) { customPlans = p.customPlans; safeSet(PLANS_KEY, customPlans); }
        if (p.customPlanTicks && typeof p.customPlanTicks === "object") { customPlanTicks = p.customPlanTicks; safeSet(PLAN_TICKS_KEY, customPlanTicks); }
        if (p.aiChats && typeof p.aiChats === "object") {
          safeSet("kp_ai_chats_v1", p.aiChats);
          if (KP.ai && typeof KP.ai.reloadChats === "function") KP.ai.reloadChats();
        }
        if (KP.ai && typeof KP.ai.refreshThreads === "function") KP.ai.refreshThreads();
      } finally {
        isApplyingRemoteSync = false;
      }
      if (!currentItem) {
        currentTodayDay = computeFirstPendingDay();
        switchTab(activeTab);
      }
    }

    if (KP.sync && typeof KP.sync.init === "function") {
      KP.sync.init({
        safeGet,
        safeSet,
        exportPayload: buildFullExportPayload,
        applyPayload: applySyncedPayload,
        mergeItems,
        showToast,
        toFa
      });
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
    }

    // نوار پیشرفت اسکرول + دکمه بازگشت به بالا + ذخیره خودکار محل مطالعه
    window.addEventListener("scroll", () => {
      const topBtn = document.getElementById("btnBackTop");
      if (topBtn) topBtn.classList.toggle("show", window.scrollY > 320);

      const bar = document.getElementById("readProgress");
      if (!bar) return;
      if (!currentItem) { bar.style.width = "0%"; return; }
      const h = document.documentElement.scrollHeight - window.innerHeight;
      bar.style.width = (h > 0 ? Math.min(100, Math.round((window.scrollY / h) * 100)) : 0) + "%";

      if (!currentItem._isLiveAuto) {
        clearTimeout(scrollSaveTm);
        scrollSaveTm = setTimeout(() => {
          if (!currentItem) return;
          const p = getProg(currentItem.id);
          p.lastScrollY = Math.round(window.scrollY);
          saveProg(currentItem.id, p);
        }, 450);
      }
    });

    // حرکت خط‌کش تمرکز مطالعه همراه با نشانگر ماوس
    const rulerEl = document.getElementById("readingRuler");
    if (rulerEl) {
      document.addEventListener("mousemove", e => {
        if (readerPrefs.ruler && currentItem) {
          rulerEl.style.top = e.clientY + "px";
        }
      });
    }

    // دکمه بازگشت به بالا و بستن کشوی فهرست فصل
    const backTopBtn = document.getElementById("btnBackTop");
    if (backTopBtn) backTopBtn.onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });
    const btnCloseToc = document.getElementById("btnCloseToc");
    if (btnCloseToc) btnCloseToc.onclick = closeTocDrawer;

    // مودال افزودن کتاب / درس به برنامه مطالعه روزانه
    const btnClosePlan = document.getElementById("btnClosePlanModal");
    if (btnClosePlan) btnClosePlan.onclick = () => document.getElementById("planModal").classList.remove("open");
    const selPlanUnit = document.getElementById("selPlanUnit");
    if (selPlanUnit) selPlanUnit.onchange = () => syncPlanModalUI(true);
    ["inpPlanTitle", "inpPlanPerDay", "inpPlanDateDay", "selPlanDateMonth", "inpPlanTotal"].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.oninput = () => syncPlanModalUI(false);
        el.onchange = () => syncPlanModalUI(false);
      }
    });
    document.querySelectorAll("#planQuickMins [data-quick-min]").forEach(btn => {
      btn.onclick = () => {
        const inp = document.getElementById("inpPlanPerDay");
        if (inp) inp.value = btn.dataset.quickMin;
        syncPlanModalUI(false);
      };
    });

    const btnSavePlan = document.getElementById("btnSaveCustomPlan");
    if (btnSavePlan) {
      btnSavePlan.onclick = () => {
        const sel = document.getElementById("selPlanBook");
        const meta = (sel && sel._metaList || []).find(o => o.key === sel.value) || {};
        const title = (document.getElementById("inpPlanTitle").value || "").trim();
        if (!title) { showToast("عنوان کتاب یا درس را وارد کن!"); return; }
        const unit = document.getElementById("selPlanUnit").value || "chapter";
        const perDay = Math.max(1, parseInt(document.getElementById("inpPlanPerDay").value, 10) || 1);
        const startMonth = Math.max(0, Math.min(11, parseInt(document.getElementById("selPlanDateMonth").value, 10) || 0));
        const startDayOfMonth = Math.max(1, Math.min(J_DAYS[startMonth] || 30, parseInt(document.getElementById("inpPlanDateDay").value, 10) || 1));
        const total = unit === "minute" ? 0 : Math.max(0, parseInt((document.getElementById("inpPlanTotal").value || "").trim() || "0", 10) || 0);
        const diff = jalaliDiffDays(startCfg.month, startCfg.day, startMonth, startDayOfMonth);

        customPlans.push({
          id: "plan_" + Date.now(),
          title,
          bookTitle: meta.bookTitle || title,
          itemId: meta.itemId || "",
          unit,
          perDay,
          startDate: { month: startMonth, day: startDayOfMonth },
          startDay: Math.max(1, diff + 1),
          total
        });
        safeSet(PLANS_KEY, customPlans);
        document.getElementById("planModal").classList.remove("open");
        showToast(`✅ «${title}» از تاریخ ${formatJalali(startMonth, startDayOfMonth)} به برنامه اضافه شد!`);
        if (activeTab === "today" || activeTab === "planner") switchTab(activeTab);
      };
    }

    // باز کردن خودکار آکاردئون‌ها هنگام چاپ
    let prevAccState = [];
    window.addEventListener("beforeprint", () => {
      prevAccState = Array.from(document.querySelectorAll("details.acc")).map(d => { const o = d.open; d.open = true; return { d, o }; });
    });
    window.addEventListener("afterprint", () => {
      prevAccState.forEach(x => { x.d.open = x.o; });
    });

    // کلید Escape برای بستن مودال‌ها، پاپ‌اورها، فهرست، قلم و حالت تمرکز
    document.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        hideHlToolbar();
        hideHlPopover();
        closeTocDrawer();
        if (penMode) setPenMode(false);
        document.querySelectorAll(".comfort-popover.open").forEach(p => p.classList.remove("open"));
        document.querySelectorAll(".modal-backdrop.open").forEach(m => m.classList.remove("open"));
        if (focusMode) setFocusMode(false);
      }
    });

    // رویدادهای قلم هایلایتر
    let selTm = null;
    document.addEventListener("mouseup", () => { clearTimeout(selTm); selTm = setTimeout(checkTextSelectionForToolbar, 30); });
    document.addEventListener("touchend", () => { clearTimeout(selTm); selTm = setTimeout(checkTextSelectionForToolbar, 120); });

    const hlToolbar = document.getElementById("hlToolbar");
    if (hlToolbar) {
      hlToolbar.addEventListener("mousedown", e => e.preventDefault()); // حفظ انتخاب متن هنگام کلیک روی دکمه‌ها
      hlToolbar.querySelectorAll("[data-hl-color]").forEach(btn => {
        btn.onclick = () => createHighlightFromPending(btn.dataset.hlColor, false);
      });
      document.getElementById("btnHlWithNote").onclick = () => createHighlightFromPending("yellow", true);
      document.getElementById("btnHlSpeak").onclick = () => {
        if (pendingSelection && pendingSelection.text) speakText(pendingSelection.text, 0.95);
        hideHlToolbar();
      };
      document.getElementById("btnHlAskAi").onclick = () => {
        const txt = pendingSelection ? pendingSelection.text : "";
        hideHlToolbar();
        if (txt && KP.ai && KP.ai.askSelection) KP.ai.askSelection(txt);
      };
    }

    // رویدادهای پاپ‌اور ویرایش هایلایت
    document.getElementById("btnCloseHlPop").onclick = hideHlPopover;
    document.getElementById("btnSaveHlNote").onclick = () => {
      if (!activeHlEdit) return;
      const { itemId, hlId } = activeHlEdit;
      const p = getProg(itemId);
      const hl = (p.highlights || []).find(x => x.id === hlId);
      if (hl) {
        hl.note = document.getElementById("hlPopNote").value.trim();
        saveProg(itemId, p);
        const m = document.querySelector(`mark[data-hl-id="${hlId}"]`);
        if (m) {
          if (hl.note) { m.dataset.hasNote = "1"; m.title = "📝 " + hl.note; }
          else { delete m.dataset.hasNote; m.title = "برای یادداشت یا حذف کلیک کن"; }
        }
        showToast("💾 یادداشت ذخیره شد!");
      }
      hideHlPopover();
    };
    document.getElementById("btnDelHl").onclick = () => {
      if (!activeHlEdit) return;
      const { itemId, hlId } = activeHlEdit;
      const p = getProg(itemId);
      p.highlights = (p.highlights || []).filter(x => x.id !== hlId);
      saveProg(itemId, p);
      const m = document.querySelector(`mark[data-hl-id="${hlId}"]`);
      if (m && m.parentNode) m.replaceWith(document.createTextNode(m.textContent));
      updateReaderHlBadge();
      hideHlPopover();
      showToast("🗑️ هایلایت حذف شد.");
    };
    document.getElementById("btnHlPopAi").onclick = () => {
      if (!activeHlEdit) return;
      const { itemId, hlId } = activeHlEdit;
      const hl = (getProg(itemId).highlights || []).find(x => x.id === hlId);
      hideHlPopover();
      if (hl && KP.ai && KP.ai.askSelection) KP.ai.askSelection(hl.text);
    };

    // رویدادهای دفترچه نکات
    document.getElementById("btnNotebook").onclick = () => openNotebookModal(null);
    document.getElementById("btnCloseNotebook").onclick = () => document.getElementById("notebookModal").classList.remove("open");
    document.getElementById("nbColorFilters").querySelectorAll("[data-nb-color]").forEach(btn => {
      btn.onclick = () => {
        notebookColorFilter = btn.dataset.nbColor;
        renderNotebookModal();
      };
    });
    document.getElementById("btnCopyNotebook").onclick = () => copyTextReliable(compileNotebookText());

    // خروج از حالت تمرکز
    document.getElementById("btnExitFocus").onclick = () => setFocusMode(false);

    // رویدادهای هدر
    document.getElementById("goHomeBrand").onclick = () => switchTab("today");
    document.querySelectorAll(".tab-btn").forEach(b => b.onclick = () => switchTab(b.dataset.tab));
    document.getElementById("btnOpenAdd").onclick = () => openAddModal("pdf");
    document.getElementById("btnCloseAdd").onclick = () => document.getElementById("addModal").classList.remove("open");
    document.getElementById("btnClearPaste").onclick = () => { document.getElementById("jsonPaste").value = ""; };
    document.querySelectorAll("#addModeTabs [data-add-tab]").forEach(btn => {
      btn.onclick = () => setAddModalTab(btn.dataset.addTab);
    });

    const inpPdfFile = document.getElementById("inpPdfFile");
    const dropzone = document.getElementById("pdfDropzone");
    if (inpPdfFile) {
      inpPdfFile.onchange = ev => handleSelectedPdfFile(ev.target.files[0]);
    }
    if (dropzone) {
      dropzone.addEventListener("dragover", e => { e.preventDefault(); dropzone.classList.add("dragover"); });
      dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
      dropzone.addEventListener("drop", e => {
        e.preventDefault();
        dropzone.classList.remove("dragover");
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          handleSelectedPdfFile(e.dataTransfer.files[0]);
        }
      });
    }
    const btnSavePdf = document.getElementById("btnSavePdf");
    if (btnSavePdf) {
      btnSavePdf.onclick = async () => {
        if (!pendingPdfFile) {
          showToast("اول یک فایل PDF انتخاب کن!");
          return;
        }
        const title = (document.getElementById("inpPdfTitle").value || "").trim()
          || pendingPdfFile.name.replace(/\.pdf$/i, "");
        const author = (document.getElementById("inpPdfAuthor").value || "").trim();
        const shelf = (document.getElementById("selPdfShelf").value || "books");
        const id = "pdf_" + Date.now();

        btnSavePdf.disabled = true;
        btnSavePdf.textContent = "⏳ در حال ذخیره...";
        try {
          await savePdfBlob(id, pendingPdfFile);
          const item = {
            id,
            mode: "pdf",
            shelf,
            book: title,
            author,
            unit: pendingPdfFile.name,
            fileName: pendingPdfFile.name,
            fileSize: pendingPdfFile.size,
            addedAt: Date.now(),
            updatedAt: Date.now()
          };
          if (KP.sync && typeof KP.sync.clearItemDeleted === "function") KP.sync.clearItemDeleted(id, "pdf");
          library.push(item);
          safeSet(LIB_KEY, library);
          if (KP.ai && typeof KP.ai.refreshThreads === "function") KP.ai.refreshThreads();
          document.getElementById("addModal").classList.remove("open");
          resetPdfModalFields();
          showToast("✅ کتاب PDF با موفقیت در کتابخانه ذخیره شد!");
          openItem(item);
        } catch (err) {
          alert("خطا در ذخیره فایل PDF:\n" + (err && err.message ? err.message : err));
        } finally {
          btnSavePdf.disabled = false;
          btnSavePdf.textContent = "✅ افزودن PDF و شروع مطالعه";
        }
      };
    }
    document.getElementById("btnTheme").onclick = () => {
      const next = themeList[(themeList.indexOf(currentTheme) + 1) % themeList.length];
      applyTheme(next);
    };

    document.getElementById("btnSavePaste").onclick = () => {
      try {
        const obj = parseJsonInput(document.getElementById("jsonPaste").value);
        document.getElementById("addModal").classList.remove("open");
        document.getElementById("jsonPaste").value = "";
        saveIncomingItem(obj);
      } catch (e) { alert("خطا در خواندن JSON! مطمئن شو کل کد JSON را کامل کپی کرده‌ای.\n\n" + e.message); }
    };
    document.getElementById("inpJsonFile").onchange = ev => {
      const f = ev.target.files[0]; if (!f) return;
      const r = new FileReader(); r.onload = () => { document.getElementById("jsonPaste").value = r.result; };
      r.readAsText(f, "UTF-8"); ev.target.value = "";
    };

    // پشتیبان‌گیری و بازیابی یکپارچه (همه کتاب‌ها + زبان + برنامه ۲۱ روزه + هایلایت‌ها و نشانک‌ها!)
    document.getElementById("btnBackupAll").onclick = () => {
      const pack = buildFullExportPayload();
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "Ketabkhan_Backup.json"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showToast("💾 پشتیبان یکپارچه دانلود شد! (شامل کتاب‌ها، هایلایت‌ها، یادداشت‌ها و چت‌ها)");
    };
    document.getElementById("inpRestoreAll").onchange = ev => {
      const f = ev.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const p = JSON.parse(r.result);
          const mergeMode = library.length > 0 && Array.isArray(p.library) && confirm(
            "آیا فایل پشتیبان با کتاب‌های فعلی «ادغام» شود؟\n\n• OK (تأیید) = ادغام هوشمند (هم کتاب‌های قبلی می‌ماند و هم فایل پشتیبان اضافه می‌شود)\n• Cancel (لغو) = جایگزینی کامل کتابخانه با فایل پشتیبان"
          );

          if (Array.isArray(p.library)) {
            if (mergeMode) {
              p.library.forEach(item => {
                const idx = library.findIndex(x => x.id === item.id && x.mode === item.mode);
                if (idx !== -1) library[idx] = mergeItems(library[idx], item);
                else library.push(item);
              });
            } else {
              library = p.library;
            }
            safeSet(LIB_KEY, library);
          }
          if (p.progress) Object.keys(p.progress).forEach(id => saveProg(id, p.progress[id]));
          if (p.checked) {
            checkedMap = mergeMode ? Object.assign({}, checkedMap, p.checked) : p.checked;
            safeSet(CHK_KEY, checkedMap);
          }
          if (Array.isArray(p.omitted)) {
            omittedSet = mergeMode ? new Set([...omittedSet, ...p.omitted]) : new Set(p.omitted);
            safeSet(OMIT_KEY, Array.from(omittedSet));
          }
          if (p.start) { startCfg = p.start; safeSet(START_KEY, startCfg); }
          if (Array.isArray(p.customPlans)) {
            if (mergeMode) {
              const ids = new Set(customPlans.map(x => x.id));
              p.customPlans.forEach(pl => { if (!ids.has(pl.id)) customPlans.push(pl); });
            } else {
              customPlans = p.customPlans;
            }
            safeSet(PLANS_KEY, customPlans);
          }
          if (p.customPlanTicks && typeof p.customPlanTicks === "object") {
            customPlanTicks = mergeMode ? Object.assign({}, customPlanTicks, p.customPlanTicks) : p.customPlanTicks;
            safeSet(PLAN_TICKS_KEY, customPlanTicks);
          }
          if (p.aiChats && typeof p.aiChats === "object") {
            const mergedChats = mergeMode ? Object.assign({}, safeGet("kp_ai_chats_v1", {}), p.aiChats) : p.aiChats;
            safeSet("kp_ai_chats_v1", mergedChats);
            if (KP.ai && typeof KP.ai.reloadChats === "function") KP.ai.reloadChats();
          }
          if (KP.ai && typeof KP.ai.refreshThreads === "function") KP.ai.refreshThreads();
          currentTodayDay = computeFirstPendingDay();
          switchTab(activeTab);
          showToast(mergeMode
            ? "✅ پشتیبان با کتاب‌های فعلی ادغام شد (هیچ کتابی حذف نشد)!"
            : "✅ کل اطلاعات، فصل‌ها، هایلایت‌ها و تیک‌ها با موفقیت بازیابی شد!");
        } catch (e) { alert("فایل پشتیبان معتبر نیست: " + e.message); }
      };
      r.readAsText(f, "UTF-8"); ev.target.value = "";
    };

    // کلیک‌های عمومی (صدا + هایلایت کلیک‌شده + بستن پاپ‌اور تنظیمات + باز کردن / حذف از قفسه‌ها)
    document.addEventListener("click", e => {
      if (!e.target.closest(".comfort-wrap")) {
        document.querySelectorAll(".comfort-popover.open").forEach(p => p.classList.remove("open"));
      }
      const mark = e.target.closest("mark.hl[data-hl-id]");
      if (mark && currentItem) {
        e.stopPropagation();
        openHlPopover(currentItem.id, mark.dataset.hlId, mark);
        return;
      }
      if (!e.target.closest("#hlPopover") && !e.target.closest("#hlToolbar")) {
        hideHlPopover();
      }
      const sp = e.target.closest("[data-speak]");
      if (sp) { speakText(sp.dataset.speak, parseFloat(sp.dataset.rate || "1")); return; }
      const op = e.target.closest("[data-open]");
      if (op) {
        const [id, mode] = op.dataset.open.split("|");
        const found = library.find(x => x.id === id && x.mode === mode);
        if (found) openItem(found, op.dataset.openQuiz ? { shuffleQuiz: true, scrollTo: "#sec-quiz" } : {});
        return;
      }
      const dl = e.target.closest("[data-del]");
      if (dl) {
        if (confirm("مطمئنی این مورد از کتابخانه حذف شود؟")) {
          const [id, mode] = dl.dataset.del.split("|");
          if (KP.sync && typeof KP.sync.markItemDeleted === "function") KP.sync.markItemDeleted(id, mode);
          library = library.filter(x => !(x.id === id && x.mode === mode));
          safeSet(LIB_KEY, library);
          if (mode === "pdf") deletePdfBlob(id);
          if (KP.ai && typeof KP.ai.refreshThreads === "function") KP.ai.refreshThreads();
          switchTab(activeTab);
        }
      }
    });

    // بررسی درس تعبیه‌شده (در حالت فایل دانلودی مستقل)
    const emb = document.getElementById("embedded-item");
    if (emb && emb.textContent.trim()) {
      try { openItem(JSON.parse(emb.textContent.trim())); return; } catch (e) {}
    }
    switchTab("today");
  });
})(window);
