(function (global) {
  "use strict";

  const KP = (global.Ketabkhan = global.Ketabkhan || {});

  /* ===== کلیدهای localStorage دستیار AI (سازگار با نسخه‌های قبلی) ===== */
  const API_KEY = "kp_gemini_key_v1";
  const MODEL_KEY = "kp_gemini_model_v1";
  const DEFAULT_MODEL = "gemini-3.8-flash";

  let aiHistory = [];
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

  function normalizeModelName(name) {
    return String(name || "").trim().replace(/^models\//i, "");
  }

  /* ===== آپدیت زمینه دستیار AI ===== */
  function updateContext() {
    const lbl = document.getElementById("aiContextLabel");
    const chips = document.getElementById("aiQuickChips");
    if (!lbl || !chips) return;
    chips.innerHTML = "";

    const currentItem = ctx.getCurrentItem();
    let quick = [];
    if (!currentItem) {
      lbl.textContent = "زمینه: کتابخانه و برنامه‌ریزی";
      quick = ["چطور لغات سخت را بهتر حفظ کنم؟", "برای مرور امروز راهنماییم کن"];
    } else if (currentItem.mode === "book") {
      lbl.textContent = "زمینه کتاب: " + currentItem.book + " — " + currentItem.unit;
      quick = ["نقد اصلی مورخان مدرن به این فصل چیه؟", "این اصطلاح تاریخی را خیلی ساده توضیح بده", "نقش ایران در این ماجرا چطور بود؟"];
    } else {
      lbl.textContent = "زمینه زبان: " + currentItem.book + " — " + currentItem.unit;
      quick = ["این گرامر را با ۳ مثال خیلی ساده توضیح بده", "۵ تست جدید از همین فصل برام بساز", "فرق دو کلمه این فصل را بگو"];
    }

    quick.forEach(q => {
      const b = document.createElement("button");
      b.className = "btn btn-sm";
      b.textContent = q;
      b.onclick = () => {
        const promptIn = document.getElementById("aiPromptIn");
        if (promptIn) promptIn.value = q;
      };
      chips.appendChild(b);
    });
  }

  /* ===== دستیار زنده AI Studio (API مستقیم + پل بدون کلید) ===== */
  function getLiveContextSnippet() {
    const currentItem = ctx.getCurrentItem();
    if (!currentItem) return "کاربر در صفحه اصلی کتابخانه هوشمند مطالعه و زبان است.";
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

  async function fetchActiveModels() {
    const keyInput = document.getElementById("inpApiKey");
    const apiKey = (keyInput && keyInput.value.trim()) || ctx.safeGet(API_KEY, "");
    if (!apiKey) {
      ctx.showToast("اول کلید API را در کادر بالا وارد کن!");
      if (keyInput) keyInput.focus();
      return;
    }

    const btn = document.getElementById("btnFetchModels");
    const prevText = btn ? btn.textContent : "🔄 دریافت مدل‌های فعال";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "⏳ در حال دریافت...";
    }

    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data.error && data.error.message) || ("HTTP " + res.status));
      }

      const rawModels = Array.isArray(data.models) ? data.models : [];
      const supported = rawModels
        .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
        .map(m => ({
          id: normalizeModelName(m.name),
          label: m.displayName || ""
        }))
        .filter(m => m.id);

      if (!supported.length) {
        ctx.showToast("⚠️ هیچ مدل فعالی با پشتیبانی generateContent پیدا نشد.");
        return;
      }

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

      ctx.showToast(`✅ ${ctx.toFa(supported.length)} مدل فعال دریافت شد و در لیست قرار گرفت!`);
    } catch (err) {
      ctx.showToast("❌ خطا در دریافت مدل‌ها: " + (err && err.message ? err.message : "خطای اتصال"));
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    }
  }

  async function sendLiveAi() {
    const inp = document.getElementById("aiPromptIn");
    if (!inp) return;
    const q = inp.value.trim();
    if (!q) return;

    const keyInput = document.getElementById("inpApiKey");
    const modelInput = document.getElementById("selAiModel");
    const apiKey = (keyInput && keyInput.value.trim()) || ctx.safeGet(API_KEY, "");
    const model = normalizeModelName((modelInput && modelInput.value) || ctx.safeGet(MODEL_KEY, DEFAULT_MODEL)) || DEFAULT_MODEL;

    if (!apiKey) {
      ctx.showToast("اول کلید رایگان API را در «⚙️ تنظیمات» وارد کن، یا دکمه «🌐 کپی + باز کردن AI Studio» را بزن!");
      return;
    }

    inp.value = "";
    appendAiBubble("user", q);
    const loading = appendAiBubble("bot", "⏳ در حال پاسخ از Gemini...");
    aiHistory.push({ role: "user", parts: [{ text: q }] });

    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: getLiveContextSnippet() }] },
          contents: aiHistory.slice(-10)
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data.error && data.error.message) || ("HTTP " + res.status));
      const reply = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts)
        ? data.candidates[0].content.parts.map(p => p.text || "").join("\n")
        : "پاسخی دریافت نشد.";
      if (loading) loading.innerHTML = ctx.formatRich(reply);
      aiHistory.push({ role: "model", parts: [{ text: reply }] });
    } catch (err) {
      if (loading) {
        loading.innerHTML = "❌ خطا در اتصال زنده: " + ctx.esc(err && err.message ? err.message : "خطای ناشناخته") + "<br><span style='font-size:0.78rem;'>(مطمئن شو فیلترشکن روشن است و کلید API و نام مدل درست وارد شده؛ همچنین می‌توانی از دکمه «🌐 باز کردن AI Studio» استفاده کنی.)</span>";
      }
    }
  }

  function openWithPrompt(text) {
    const drawer = document.getElementById("aiDrawer");
    const promptIn = document.getElementById("aiPromptIn");
    if (drawer) drawer.classList.add("open");
    if (promptIn) promptIn.value = text || "";
  }

  function init(deps) {
    ctx = Object.assign(ctx, deps || {});

    const keyInput = document.getElementById("inpApiKey");
    const modelInput = document.getElementById("selAiModel");
    if (keyInput) keyInput.value = ctx.safeGet(API_KEY, "");
    if (modelInput) {
      const savedModel = normalizeModelName(ctx.safeGet(MODEL_KEY, ""));
      modelInput.value = savedModel || DEFAULT_MODEL;
    }

    const drawer = document.getElementById("aiDrawer");
    const btnOpen = document.getElementById("btnOpenAi");
    const btnClose = document.getElementById("btnCloseAi");
    const btnClear = document.getElementById("btnClearAiChat");
    const btnSave = document.getElementById("btnSaveApi");
    const btnFetch = document.getElementById("btnFetchModels");
    const btnSendLive = document.getElementById("btnSendAiLive");
    const btnSendWeb = document.getElementById("btnSendAiWeb");

    if (btnOpen && drawer) btnOpen.onclick = () => drawer.classList.add("open");
    if (btnClose && drawer) btnClose.onclick = () => drawer.classList.remove("open");
    if (btnClear) {
      btnClear.onclick = () => {
        aiHistory = [];
        const msgs = document.getElementById("aiMsgs");
        if (msgs) msgs.innerHTML = "";
        appendAiBubble("bot", "چت پاک شد! سؤالت را بپرس 😊");
      };
    }
    if (btnSave) {
      btnSave.onclick = () => {
        const keyVal = keyInput ? keyInput.value.trim() : "";
        const modelVal = normalizeModelName(modelInput ? modelInput.value : "") || DEFAULT_MODEL;
        if (modelInput) modelInput.value = modelVal;
        ctx.safeSet(API_KEY, keyVal);
        ctx.safeSet(MODEL_KEY, modelVal);
        ctx.showToast("✅ کلید API و مدل ذخیره شدند!");
      };
    }
    if (btnFetch) btnFetch.onclick = fetchActiveModels;
    if (btnSendLive) btnSendLive.onclick = sendLiveAi;
    if (btnSendWeb) {
      btnSendWeb.onclick = () => {
        const promptIn = document.getElementById("aiPromptIn");
        const q = (promptIn && promptIn.value.trim()) || "لطفاً درباره این بخش توضیح بده.";
        const currentItem = ctx.getCurrentItem();
        const full = `[زمینه مطالعه: ${currentItem ? currentItem.book + " — " + currentItem.unit : "عمومی"}]\nسؤال من: ${q}`;
        ctx.copyTextReliable(full);
        window.open("https://aistudio.google.com/", "_blank", "noopener");
      };
    }
  }

  KP.ai = {
    DEFAULT_MODEL,
    init,
    updateContext,
    openWithPrompt,
    sendLiveAi,
    fetchActiveModels,
    getLiveContextSnippet,
    appendAiBubble
  };
})(window);
