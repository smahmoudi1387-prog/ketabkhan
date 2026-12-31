(function (global) {
  "use strict";

  const KP = (global.Ketabkhan = global.Ketabkhan || {});

  /* ===== کلیدهای localStorage دستیار AI (سازگار با نسخه‌های قبلی) ===== */
  const API_KEY = "kp_gemini_key_v1";
  const MODEL_KEY = "kp_gemini_model_v1";
  const BASE_KEY = "kp_gemini_base_v1";
  const CHATS_KEY = "kp_ai_chats_v1";
  const DEFAULT_MODEL = "gemini-3.8-flash";
  const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";
  const MAX_MSGS_PER_THREAD = 40;
  const MAX_THREADS = 60;

  // هر کتاب/درس/PDF تاریخچه گفتگوی اختصاصی و ذخیره‌شده خودش را دارد
  let chatStore = {};
  let activeThreadKey = "global";
  let cachedActiveModels = [];

  let ctx = {
    getCurrentItem: () => null,
    safeGet: (k, fb) => {
      try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; }
    },
    safeSet: (k, v) => {
      try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
    },
    esc: s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    formatRich: s => String(s == null ? "" : s),
    showToast: () => {},
    copyTextReliable: () => {},
    toFa: n => String(n)
  };

  function sanitizeApiKey(raw) {
    return String(raw || "")
      .replace(/[\u200B-\u200D\uFEFF\u200E\u200F\s]+/g, "")
      .replace(/^["'`]+|["'`]+$/g, "");
  }

  function normalizeModelName(name) {
    return String(name || "")
      .replace(/[\u200B-\u200D\uFEFF\u200E\u200F]+/g, "")
      .trim()
      .replace(/^models\//i, "");
  }

  function normalizeBaseUrl(raw) {
    const cleaned = String(raw || "").trim().replace(/\/+$/, "");
    if (!cleaned) return DEFAULT_BASE_URL;
    if (!/^https?:\/\//i.test(cleaned)) return "https://" + cleaned;
    return cleaned;
  }

  function getActiveConfig() {
    const keyInput = document.getElementById("inpApiKey");
    const modelInput = document.getElementById("selAiModel");
    const baseInput = document.getElementById("inpApiBase");

    const apiKey = sanitizeApiKey((keyInput && keyInput.value) || ctx.safeGet(API_KEY, ""));
    const model = normalizeModelName((modelInput && modelInput.value) || ctx.safeGet(MODEL_KEY, DEFAULT_MODEL)) || DEFAULT_MODEL;
    const baseUrl = normalizeBaseUrl((baseInput && baseInput.value) || ctx.safeGet(BASE_KEY, DEFAULT_BASE_URL));
    return { apiKey, model, baseUrl };
  }

  /* ===== مدیریت تاریخچه چت جداگانه برای هر کتاب / درس / PDF ===== */
  function loadChatStore() {
    const raw = ctx.safeGet(CHATS_KEY, {});
    chatStore = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
  }

  function persistChatStore() {
    const keys = Object.keys(chatStore);
    if (keys.length > MAX_THREADS) {
      keys
        .sort((a, b) => (chatStore[b].updatedAt || 0) - (chatStore[a].updatedAt || 0))
        .slice(MAX_THREADS)
        .forEach(k => delete chatStore[k]);
    }
    ctx.safeSet(CHATS_KEY, chatStore);
  }

  function getThreadMeta(item) {
    if (!item) {
      return { key: "global", title: "صفحه اصلی و برنامه‌ریزی", scopeLabel: "چت عمومی کتابخانه" };
    }
    if (item._isLiveAuto) {
      return { key: "review:live", title: "مرور هوشمند فلش‌کارت", scopeLabel: "چت اختصاصی مرور لغات" };
    }
    if (item.mode === "pdf") {
      return {
        key: "pdf:" + item.id,
        title: item.book + (item.author ? " — " + item.author : ""),
        scopeLabel: "چت اختصاصی این PDF"
      };
    }
    if (item.mode === "book") {
      const bookKey = (item.book || item.id || "book").trim();
      return {
        key: "book:" + bookKey,
        title: item.book + " — " + item.unit,
        scopeLabel: "چت اختصاصی کتاب «" + bookKey + "»"
      };
    }
    return {
      key: (item.mode || "lesson") + ":" + (item.id || item.unit),
      title: item.book + " — " + item.unit,
      scopeLabel: "چت اختصاصی این درس"
    };
  }

  function getThreadMessages(key) {
    const rec = chatStore[key];
    return rec && Array.isArray(rec.messages) ? rec.messages : [];
  }

  function pushThreadMessage(key, role, text) {
    if (!chatStore[key] || !Array.isArray(chatStore[key].messages)) {
      chatStore[key] = { messages: [], updatedAt: Date.now() };
    }
    chatStore[key].messages.push({ role, text });
    if (chatStore[key].messages.length > MAX_MSGS_PER_THREAD) {
      chatStore[key].messages = chatStore[key].messages.slice(-MAX_MSGS_PER_THREAD);
    }
    chatStore[key].updatedAt = Date.now();
    persistChatStore();
  }

  function popLastUserMessage(key) {
    const rec = chatStore[key];
    if (!rec || !Array.isArray(rec.messages) || !rec.messages.length) return;
    if (rec.messages[rec.messages.length - 1].role === "user") {
      rec.messages.pop();
      rec.updatedAt = Date.now();
      persistChatStore();
    }
  }

  function renderActiveThread() {
    const box = document.getElementById("aiMsgs");
    if (!box) return;
    const item = ctx.getCurrentItem();
    const meta = getThreadMeta(item);
    activeThreadKey = meta.key;

    const msgs = getThreadMessages(activeThreadKey);
    box.innerHTML = "";

    if (!msgs.length) {
      const welcome = document.createElement("div");
      welcome.className = "ai-bubble ai-bot";
      welcome.innerHTML =
        `<strong>💬 ${ctx.esc(meta.scopeLabel)}</strong><br>` +
        `هر سؤالی درباره <strong>${ctx.esc(meta.title)}</strong> داری بپرس؛ این گفتگو جدا از سایر کتاب‌ها و درس‌ها ذخیره می‌شود! 😊<br>` +
        `<span style="font-size:0.78rem; color:var(--muted);">(هر جمله‌ای از متن را هم انتخاب کنی دکمه «🤖 AI» ظاهر می‌شود.)</span>`;
      box.appendChild(welcome);
      return;
    }

    msgs.forEach(m => {
      const div = document.createElement("div");
      div.className = "ai-bubble " + (m.role === "user" ? "ai-user" : "ai-bot");
      div.innerHTML = ctx.formatRich(m.text);
      box.appendChild(div);
    });
    box.scrollTop = box.scrollHeight;
  }

  function setConnStatus(state, message) {
    const box = document.getElementById("aiConnStatus");
    const dot = document.getElementById("aiStatusDot");
    if (box) {
      box.className = "ai-status-pill is-" + state;
      box.textContent = message;
    }
    if (dot) {
      dot.className = "status-dot is-" + state;
      dot.title = message;
    }
  }

  function diagnoseApiError(errMessage, httpStatus) {
    const raw = String(errMessage || "");
    const lower = raw.toLowerCase();

    if (lower.includes("user location is not supported") || lower.includes("location is not supported")) {
      return {
        short: "محدودیت آی‌پی ایران از سمت گوگل",
        detail: "گوگل دسترسی مستقیم از آی‌پی ایران را مسدود کرده است. فیلترشکن (VPN) را روشن کن یا در تنظیمات پایین یک آدرس پروکسی (Base URL) وارد کن."
      };
    }
    if (lower.includes("api key not valid") || lower.includes("api_key_invalid") || httpStatus === 401 || (httpStatus === 400 && lower.includes("key"))) {
      return {
        short: "کلید API نامعتبر است",
        detail: "کلید واردشده معتبر نیست یا منقضی شده. از Google AI Studio یک کلید جدید (شروع با AIza...) بساز و بدون فاصله اضافه پیست کن."
      };
    }
    if (httpStatus === 403 || lower.includes("permission denied")) {
      return {
        short: "عدم مجوز دسترسی کلید",
        detail: "این کلید اجازه دسترسی به Gemini API را ندارد یا در پروژه گوگل کلود غیرفعال است."
      };
    }
    if (httpStatus === 404 || lower.includes("is not found") || lower.includes("not found for api version")) {
      return {
        short: "مدل انتخاب‌شده روی این کلید فعال نیست",
        detail: "نام مدل روی این حساب فعال نیست. دکمه «🔄 دریافت مدل‌های فعال» را بزن تا مدل‌های واقعی حسابت لیست شوند."
      };
    }
    if (httpStatus === 429 || lower.includes("quota") || lower.includes("resource_exhausted") || lower.includes("rate limit")) {
      return {
        short: "سهمیه رایگان لحظه‌ای پر شد",
        detail: "محدودیت درخواست در دقیقه/روز پر شده است. ۳۰ ثانیه صبر کن یا یک مدل سبک‌تر مثل flash-lite انتخاب کن."
      };
    }
    if (lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("load failed") || lower.includes("network")) {
      return {
        short: "خطای شبکه / اتصال به گوگل",
        detail: "مرورگر نتوانست به سرور Gemini وصل شود. اتصال اینترنت و روشن بودن فیلترشکن را چک کن (یا آدرس پروکسی را در تنظیمات وارد کن)."
      };
    }
    return {
      short: "خطا در اتصال (" + (httpStatus || "شبکه") + ")",
      detail: raw || "خطای ناشناخته در ارتباط با Gemini API."
    };
  }

  function scoreModelPriority(id) {
    const m = id.toLowerCase();
    if (m.includes("embedding") || m.includes("imagen") || m.includes("veo") || m.includes("tts") || m.includes("audio") || m.includes("robotics") || m.includes("computer-use") || m.includes("aqa")) return 1;
    if (m.includes("neon") || m.includes("helium") || m.includes("carbon") || m.includes("hydrogen") || m.includes("argon")) return 120;
    if (m.startsWith("gemini-4")) return 115;
    if (m.startsWith("gemini-3") && m.includes("flash")) return 110;
    if (m.startsWith("gemini-3")) return 105;
    if (m.startsWith("gemini-") && m.includes("flash") && !m.includes("lite") && !m.includes("thinking") && !m.includes("exp")) return 100;
    if (m.startsWith("gemini-") && m.includes("flash") && !m.includes("exp")) return 92;
    if (m.startsWith("gemini-") && m.includes("flash")) return 85;
    if (m.startsWith("gemini-") && m.includes("pro") && !m.includes("exp")) return 75;
    if (m.startsWith("gemini-") && m.includes("pro")) return 65;
    if (m.startsWith("gemini-")) return 50;
    if (m.startsWith("gemma-")) return 35;
    return 10;
  }

  function sortModels(models) {
    return models.slice().sort((a, b) => {
      const diff = scoreModelPriority(b.id) - scoreModelPriority(a.id);
      if (diff !== 0) return diff;
      return b.id.localeCompare(a.id, undefined, { numeric: true });
    });
  }

  function pickBestFlashModel(models) {
    const sorted = sortModels(models);
    return sorted.length ? sorted[0].id : DEFAULT_MODEL;
  }

  function renderModelChips(models) {
    const wrap = document.getElementById("aiModelChips");
    if (!wrap) return;
    wrap.innerHTML = "";
    const top = sortModels(models).filter(m => scoreModelPriority(m.id) >= 35).slice(0, 10);
    if (!top.length) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    const cur = normalizeModelName((document.getElementById("selAiModel") || {}).value);
    top.forEach(m => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "model-chip" + (m.id === cur ? " active" : "");
      btn.textContent = m.id;
      btn.title = m.label || m.id;
      btn.onclick = () => {
        const inp = document.getElementById("selAiModel");
        if (inp) inp.value = m.id;
        ctx.safeSet(MODEL_KEY, m.id);
        renderModelChips(models);
        setConnStatus("ok", "🟢 متصل — مدل: " + m.id);
        ctx.showToast("✅ مدل «" + m.id + "» انتخاب و ذخیره شد.");
      };
      wrap.appendChild(btn);
    });
  }

  /* ===== آپدیت زمینه و سوییچ خودکار چت اختصاصی هر کتاب/درس ===== */
  function updateContext() {
    const lbl = document.getElementById("aiContextLabel");
    const chips = document.getElementById("aiQuickChips");
    if (!lbl || !chips) return;
    chips.innerHTML = "";

    const currentItem = ctx.getCurrentItem();
    const meta = getThreadMeta(currentItem);
    const prevKey = activeThreadKey;
    const msgCount = getThreadMessages(meta.key).length;

    let quick = [];
    if (!currentItem) {
      lbl.textContent = "💬 " + meta.scopeLabel + (msgCount ? ` (${ctx.toFa(msgCount)} پیام)` : "");
      quick = ["چطور لغات سخت را بهتر حفظ کنم؟", "برای مرور امروز راهنماییم کن"];
    } else if (currentItem.mode === "pdf") {
      lbl.textContent = "💬 PDF: " + currentItem.book + (msgCount ? ` (${ctx.toFa(msgCount)})` : "");
      quick = ["این مبحث را خیلی ساده برایم توضیح بده", "۵ سؤال تستی از این بخش بساز", "نکات کلیدی این فصل را فهرست کن"];
    } else if (currentItem.mode === "book") {
      lbl.textContent = "💬 کتاب: " + currentItem.book + " — " + currentItem.unit + (msgCount ? ` (${ctx.toFa(msgCount)})` : "");
      quick = ["نقد اصلی مورخان مدرن به این فصل چیه؟", "این فصل را در ۵ نکته خلاصه کن", "نقش ایران در این ماجرا چطور بود؟"];
    } else {
      lbl.textContent = "💬 درس: " + currentItem.book + " — " + currentItem.unit + (msgCount ? ` (${ctx.toFa(msgCount)})` : "");
      quick = ["این گرامر را با ۳ مثال ساده توضیح بده", "۵ تست جدید از همین فصل بساز", "تله‌های مهم این فصل را بگو"];
    }

    quick.forEach(q => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-sm";
      b.textContent = q;
      b.onclick = () => {
        const promptIn = document.getElementById("aiPromptIn");
        if (promptIn) {
          promptIn.value = q;
          promptIn.focus();
        }
      };
      chips.appendChild(b);
    });

    // اگر کتاب/درس عوض شده یا هنوز رندر نشده، چت اختصاصی همان کتاب را باز کن
    if (prevKey !== meta.key || !document.getElementById("aiMsgs").children.length) {
      renderActiveThread();
    }
  }

  /* ===== دستیار زنده AI Studio (API مستقیم + کشف صفحه‌بندی‌شده مدل‌ها + پل بدون کلید) ===== */
  function getLiveContextSnippet() {
    const currentItem = ctx.getCurrentItem();
    if (!currentItem) return "کاربر در صفحه اصلی کتابخانه هوشمند مطالعه و زبان است. به فارسی روان، دقیق و خلاصه پاسخ بده.";
    if (currentItem.mode === "pdf") {
      return `کاربر در حال مطالعه فایل PDF «${currentItem.book}»${currentItem.author ? ` (${currentItem.author})` : ""} در کتابخانه شخصی‌اش است. به فارسی روان، دقیق و آموزشی پاسخ بده.`;
    }
    if (currentItem.mode === "book") {
      const secs = (currentItem.sections || []).map(s => s.title).join("، ");
      return `کاربر در حال مطالعه کتاب «${currentItem.book}» (${currentItem.author || ""})، «${currentItem.unit}» است. زیربخش‌های فصل: ${secs}. مثل یک پژوهشگر تاریخ بی‌طرف و مربی صمیمی با نثر ساده فارسی پاسخ بده.`;
    }
    const gr = (currentItem.grammar || []).map(g => g.title).join("، ");
    return `کاربر دانشجوی فارسی‌زبان سطح A1-A2 در حال مطالعه کتاب «${currentItem.book}»، «${currentItem.unit}» است. مباحث فصل: ${gr}. با لحن صمیمی سبک خیلی سبز و مثال‌های ساده A1-A2 پاسخ بده و کلمات انگلیسی را داخل بک‌تیک بگذار.`;
  }

  function appendAiBubble(role, text) {
    const box = document.getElementById("aiMsgs");
    if (!box) return null;
    const div = document.createElement("div");
    div.className = "ai-bubble " + (role === "user" ? "ai-user" : "ai-bot");
    div.innerHTML = ctx.formatRich(text);
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
  }

  async function fetchActiveModels(opts) {
    opts = opts || {};
    const { apiKey, model, baseUrl } = getActiveConfig();
    const keyInput = document.getElementById("inpApiKey");

    if (!apiKey) {
      setConnStatus("idle", "⚪ کلید API وارد نشده");
      if (!opts.silent) {
        ctx.showToast("اول کلید API را در کادر بالا وارد کن!");
        if (keyInput) keyInput.focus();
      }
      return { ok: false, models: [] };
    }

    const btn = document.getElementById("btnFetchModels");
    const prevText = btn ? btn.textContent : "🔄 دریافت مدل‌های فعال";
    if (btn && !opts.silent) {
      btn.disabled = true;
      btn.textContent = "⏳ در حال دریافت...";
    }
    setConnStatus("warn", "⏳ در حال بررسی اتصال و دریافت کامل مدل‌ها...");

    try {
      // دریافت همه صفحات مدل‌ها (pageSize=100 + دنبال کردن nextPageToken تا ۵ صفحه)
      const collected = [];
      const seenIds = new Set();
      let pageToken = "";
      for (let page = 0; page < 5; page++) {
        let url = `${baseUrl}/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`;
        if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
        const res = await fetch(url);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const errMsg = (data.error && data.error.message) || ("HTTP " + res.status);
          const err = new Error(errMsg);
          err.httpStatus = res.status;
          throw err;
        }
        const batch = Array.isArray(data.models) ? data.models : [];
        batch.forEach(m => {
          if (!Array.isArray(m.supportedGenerationMethods) || !m.supportedGenerationMethods.includes("generateContent")) return;
          const id = normalizeModelName(m.name);
          if (!id || seenIds.has(id)) return;
          seenIds.add(id);
          collected.push({ id, label: m.displayName || "" });
        });
        if (!data.nextPageToken) break;
        pageToken = data.nextPageToken;
      }

      const supported = sortModels(collected);

      if (!supported.length) {
        setConnStatus("warn", "⚠️ هیچ مدل فعالی با پشتیبانی generateContent پیدا نشد");
        if (!opts.silent) ctx.showToast("⚠️ هیچ مدل فعالی با پشتیبانی generateContent پیدا نشد.");
        return { ok: false, models: [] };
      }

      cachedActiveModels = supported;

      const listEl = document.getElementById("aiModelList");
      if (listEl) {
        listEl.innerHTML = "";
        supported.forEach(m => {
          const opt = document.createElement("option");
          opt.value = m.id;
          if (m.label && m.label !== m.id) opt.label = m.label;
          listEl.appendChild(opt);
        });
      }

      let activeModel = model;
      const hasCurrent = supported.some(m => m.id === model);
      let autoSwitched = false;
      if (!hasCurrent && opts.autoSelectIfMissing) {
        activeModel = pickBestFlashModel(supported);
        const modelInput = document.getElementById("selAiModel");
        if (modelInput) modelInput.value = activeModel;
        ctx.safeSet(MODEL_KEY, activeModel);
        autoSwitched = true;
      }

      renderModelChips(supported);
      setConnStatus("ok", `🟢 متصل (${ctx.toFa(supported.length)} مدل فعال) — ${activeModel}`);

      if (!opts.silent) {
        if (autoSwitched) {
          ctx.showToast(`✅ اتصال برقرار شد! مدل «${model}» فعال نبود؛ مدل «${activeModel}» خودکار انتخاب شد.`);
        } else {
          ctx.showToast(`✅ ${ctx.toFa(supported.length)} مدل فعال دریافت شد و در لیست قرار گرفت!`);
        }
      }
      return { ok: true, models: supported, selectedModel: activeModel, autoSwitched };
    } catch (err) {
      const diag = diagnoseApiError(err && err.message, err && err.httpStatus);
      setConnStatus("err", "🔴 " + diag.short);
      if (!opts.silent) {
        ctx.showToast("❌ " + diag.short);
        appendAiBubble("bot", `❌ **${diag.short}**\n${diag.detail}`);
      }
      return { ok: false, models: [], error: diag };
    } finally {
      if (btn && !opts.silent) {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    }
  }

  async function callGenerateContent(baseUrl, apiKey, model, contents) {
    const res = await fetch(`${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: getLiveContextSnippet() }] },
        contents
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error((data.error && data.error.message) || ("HTTP " + res.status));
      err.httpStatus = res.status;
      throw err;
    }
    return data;
  }

  async function sendLiveAi() {
    const inp = document.getElementById("aiPromptIn");
    if (!inp) return;
    const q = inp.value.trim();
    if (!q) return;

    let { apiKey, model, baseUrl } = getActiveConfig();
    if (!apiKey) {
      const settingsEl = document.getElementById("aiSettingsDetails");
      if (settingsEl) settingsEl.open = true;
      ctx.showToast("اول کلید رایگان API را در «⚙️ تنظیمات» وارد کن، یا دکمه «🌐 کپی + باز کردن AI Studio» را بزن!");
      return;
    }

    ctx.safeSet(API_KEY, apiKey);
    ctx.safeSet(MODEL_KEY, model);
    if (baseUrl !== DEFAULT_BASE_URL) ctx.safeSet(BASE_KEY, baseUrl);

    const threadKey = getThreadMeta(ctx.getCurrentItem()).key;
    activeThreadKey = threadKey;

    inp.value = "";
    // اگر هنوز پیام خوش‌آمد اولیه داخل باکس بود و هیچ پیامی ذخیره نبود، پاکش کن تا گفتگو تمیز شروع شود
    if (!getThreadMessages(threadKey).length) {
      const box = document.getElementById("aiMsgs");
      if (box) box.innerHTML = "";
    }

    appendAiBubble("user", q);
    const loading = appendAiBubble("bot", "⏳ در حال پاسخ از Gemini...");
    pushThreadMessage(threadKey, "user", q);

    const contents = getThreadMessages(threadKey)
      .slice(-12)
      .map(m => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.text }] }));

    const btnSend = document.getElementById("btnSendAiLive");
    if (btnSend) btnSend.disabled = true;

    try {
      let data;
      try {
        data = await callGenerateContent(baseUrl, apiKey, model, contents);
      } catch (firstErr) {
        const isNotFound = firstErr && (firstErr.httpStatus === 404 || String(firstErr.message || "").toLowerCase().includes("not found"));
        if (!isNotFound) throw firstErr;

        if (loading) loading.innerHTML = ctx.formatRich(`⚠️ مدل \`${model}\` روی این کلید فعال نبود؛ در حال یافتن خودکار مدل فعال...`);
        const disc = await fetchActiveModels({ silent: true, autoSelectIfMissing: true });
        if (!disc.ok || !disc.selectedModel || disc.selectedModel === model) throw firstErr;

        model = disc.selectedModel;
        data = await callGenerateContent(baseUrl, apiKey, model, contents);
        ctx.showToast(`✅ خودکار به مدل فعال «${model}» سوئیچ شد!`);
      }

      const reply = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts)
        ? data.candidates[0].content.parts.map(p => p.text || "").join("\n")
        : "پاسخی دریافت نشد.";
      if (loading) loading.innerHTML = ctx.formatRich(reply);
      pushThreadMessage(threadKey, "model", reply);
      setConnStatus("ok", "🟢 متصل — مدل: " + model);
      updateContext();
    } catch (err) {
      popLastUserMessage(threadKey);
      const diag = diagnoseApiError(err && err.message, err && err.httpStatus);
      setConnStatus("err", "🔴 " + diag.short);
      if (loading) {
        loading.innerHTML =
          "❌ <strong>" + ctx.esc(diag.short) + "</strong><br>" +
          ctx.esc(diag.detail) +
          "<div style='margin-top:6px; font-size:0.76rem; color:var(--muted); direction:ltr; text-align:left;'>" +
          ctx.esc(err && err.message ? err.message : "") +
          "</div>";
      }
    } finally {
      if (btnSend) btnSend.disabled = false;
    }
  }

  function openWithPrompt(text, autoSend) {
    const drawer = document.getElementById("aiDrawer");
    const promptIn = document.getElementById("aiPromptIn");
    if (drawer) drawer.classList.add("open");
    if (promptIn) {
      promptIn.value = text || "";
      promptIn.focus();
    }
    if (autoSend && text) sendLiveAi();
  }

  function askSelection(selectedText) {
    const snippet = String(selectedText || "").trim();
    if (!snippet) return;
    const isEn = /[a-zA-Z]{3,}/.test(snippet) && !/[\u0600-\u06FF]{4,}/.test(snippet);
    const prompt = isEn
      ? `این بخش انگلیسی را خیلی ساده توضیح بده، ترجمه کن و اگر نکته گرامری یا لغت مهمی دارد بگو:\n\n«${snippet}»`
      : `این بخش را خیلی ساده، روشن و خلاصه توضیح بده:\n\n«${snippet}»`;
    openWithPrompt(prompt, false);
    ctx.showToast("🤖 متن انتخاب‌شده در دستیار AI قرار گرفت!");
  }

  function reloadChats() {
    loadChatStore();
    renderActiveThread();
    updateContext();
  }

  function init(deps) {
    ctx = Object.assign(ctx, deps || {});
    loadChatStore();

    const keyInput = document.getElementById("inpApiKey");
    const modelInput = document.getElementById("selAiModel");
    const baseInput = document.getElementById("inpApiBase");

    const savedKey = sanitizeApiKey(ctx.safeGet(API_KEY, ""));
    const savedModel = normalizeModelName(ctx.safeGet(MODEL_KEY, "")) || DEFAULT_MODEL;
    const savedBase = ctx.safeGet(BASE_KEY, "");

    if (keyInput) keyInput.value = savedKey;
    if (modelInput) modelInput.value = savedModel;
    if (baseInput && savedBase && savedBase !== DEFAULT_BASE_URL) baseInput.value = savedBase;

    if (savedKey) {
      setConnStatus("warn", "🟡 کلید ذخیره شده — برای اطمینان «تست» را بزن");
    } else {
      setConnStatus("idle", "⚪ کلید API وارد نشده");
    }

    const drawer = document.getElementById("aiDrawer");
    const btnOpen = document.getElementById("btnOpenAi");
    const btnClose = document.getElementById("btnCloseAi");
    const btnClear = document.getElementById("btnClearAiChat");
    const btnSave = document.getElementById("btnSaveApi");
    const btnFetch = document.getElementById("btnFetchModels");
    const btnToggleKey = document.getElementById("btnToggleApiKey");
    const btnSendLive = document.getElementById("btnSendAiLive");
    const btnSendWeb = document.getElementById("btnSendAiWeb");
    const promptIn = document.getElementById("aiPromptIn");

    if (btnOpen && drawer) btnOpen.onclick = () => drawer.classList.add("open");
    if (btnClose && drawer) btnClose.onclick = () => drawer.classList.remove("open");
    if (btnToggleKey && keyInput) {
      btnToggleKey.onclick = () => {
        const isPwd = keyInput.type === "password";
        keyInput.type = isPwd ? "text" : "password";
        btnToggleKey.textContent = isPwd ? "🙈" : "👁️";
      };
    }
    if (btnClear) {
      btnClear.onclick = () => {
        const key = getThreadMeta(ctx.getCurrentItem()).key;
        delete chatStore[key];
        persistChatStore();
        renderActiveThread();
        updateContext();
        ctx.showToast("🧹 چت همین بخش پاک شد (چت سایر کتاب‌ها محفوظ است).");
      };
    }
    if (btnSave) {
      btnSave.onclick = async () => {
        const keyVal = sanitizeApiKey(keyInput ? keyInput.value : "");
        const modelVal = normalizeModelName(modelInput ? modelInput.value : "") || DEFAULT_MODEL;
        const baseVal = normalizeBaseUrl(baseInput ? baseInput.value : "");

        if (keyInput) keyInput.value = keyVal;
        if (modelInput) modelInput.value = modelVal;

        ctx.safeSet(API_KEY, keyVal);
        ctx.safeSet(MODEL_KEY, modelVal);
        if (baseInput && baseInput.value.trim()) {
          ctx.safeSet(BASE_KEY, baseVal);
        } else {
          ctx.safeSet(BASE_KEY, "");
        }

        if (!keyVal) {
          setConnStatus("idle", "⚪ کلید API پاک شد");
          ctx.showToast("کلید API پاک شد.");
          return;
        }
        if (!keyVal.startsWith("AIza")) {
          ctx.showToast("⚠️ کلیدهای Google AI Studio معمولاً با AIza شروع می‌شوند؛ در حال تست...");
        }
        await fetchActiveModels({ autoSelectIfMissing: true });
      };
    }
    if (btnFetch) {
      btnFetch.onclick = () => fetchActiveModels({ autoSelectIfMissing: false });
    }
    if (btnSendLive) btnSendLive.onclick = sendLiveAi;
    if (promptIn) {
      promptIn.addEventListener("keydown", e => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          sendLiveAi();
        }
      });
    }
    if (btnSendWeb) {
      btnSendWeb.onclick = () => {
        const promptInEl = document.getElementById("aiPromptIn");
        const q = (promptInEl && promptInEl.value.trim()) || "لطفاً درباره این بخش توضیح بده.";
        const currentItem = ctx.getCurrentItem();
        const full = `[زمینه مطالعه: ${currentItem ? currentItem.book + " — " + currentItem.unit : "عمومی"}]\nسؤال من: ${q}`;
        ctx.copyTextReliable(full);
        window.open("https://aistudio.google.com/", "_blank", "noopener");
      };
    }

    renderActiveThread();
  }

  KP.ai = {
    DEFAULT_MODEL,
    CHATS_KEY,
    init,
    updateContext,
    reloadChats,
    openWithPrompt,
    askSelection,
    sendLiveAi,
    fetchActiveModels,
    getLiveContextSnippet,
    appendAiBubble
  };
})(window);
