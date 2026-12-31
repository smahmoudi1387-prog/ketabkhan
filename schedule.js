(function (global) {
  "use strict";

  const UNITS = [
    "IC U1","IC U2","IC U3","IC U4","IC U5","IC U6","IC U7","IC U8",
    "IC U9","IC U10","IC U11","IC U12","IC U13","IC U14","IC U15","IC U16",
    "INT Ch1","INT Ch2","INT Ch3","INT Ch4","INT Ch5","INT Ch6","INT Ch7","INT Ch8","INT Ch9","INT Ch10"
  ];
  const J_MONTHS = ["فروردین","اردیبهشت","خرداد","تیر","مرداد","شهریور","مهر","آبان","آذر","دی","بهمن","اسفند"];
  const J_DAYS = [31,31,31,31,31,31,30,30,30,30,30,29];
  const FA_N = ["۰","۱","۲","۳","۴","۵","۶","۷","۸","۹"];

  const SCHEDULE = [
    { day: 1, phase: "آموزش", tasks: [
      { type: "new", units: ["IC U1"], prefix: "درس جدید:" },
      { type: "new", units: ["INT Ch1"], prefix: "درس جدید:" }
    ]},
    { day: 2, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U1", "INT Ch1"], prefix: "مرور ۱ (لغات مخفی با 🔊 + فرمول گرامر):" },
      { type: "new", units: ["IC U2"], prefix: "درس جدید:", note: "+ Progress Check (U1–2)" }
    ]},
    { day: 3, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U2"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "new", units: ["IC U3"], prefix: "درس جدید:" },
      { type: "new", units: ["INT Ch2"], prefix: "درس جدید:" }
    ]},
    { day: 4, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U3", "INT Ch2"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U1", "INT Ch1"], prefix: "مرور ۲ (آزمونک تصادفی + سخت‌ها 🚩):" },
      { type: "new", units: ["IC U4"], prefix: "درس جدید:", note: "+ Progress Check (U3–4)" }
    ]},
    { day: 5, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U4"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U2"], prefix: "مرور ۲ (آزمونک تصادفی + سخت‌ها):" },
      { type: "new", units: ["IC U5"], prefix: "درس جدید:" },
      { type: "new", units: ["INT Ch3"], prefix: "درس جدید:" }
    ]},
    { day: 6, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U5", "INT Ch3"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U3", "INT Ch2"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "new", units: ["IC U6"], prefix: "درس جدید:", note: "+ Progress Check (U5–6)" },
      { type: "new", units: ["INT Ch4"], prefix: "درس جدید:" }
    ]},
    { day: 7, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U6", "INT Ch4"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U4"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "new", units: ["IC U7"], prefix: "درس جدید (روز سبک‌تر برای تثبیت):" }
    ]},
    { day: 8, phase: "آزمون نیمه اول", tasks: [
      { type: "rev1", units: ["IC U7"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U5", "INT Ch3"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U1", "INT Ch1"], prefix: "مرور ۳ (فلش‌کارت ترکیبی هفته قبل):" },
      { type: "new", units: ["IC U8"], prefix: "درس جدید:", note: "+ Progress Check (U7–8)" },
      { type: "exam", units: [], prefix: "آزمون جامع نیمه اول (فرمان «آزمون» در AI Studio)" }
    ]},
    { day: 9, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U8"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U6", "INT Ch4"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U2"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "new", units: ["IC U9"], prefix: "درس جدید:" },
      { type: "new", units: ["INT Ch5"], prefix: "درس جدید:" }
    ]},
    { day: 10, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U9", "INT Ch5"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U7"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U3", "INT Ch2"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "new", units: ["IC U10"], prefix: "درس جدید:", note: "+ Progress Check (U9–10)" },
      { type: "new", units: ["INT Ch6"], prefix: "درس جدید:" }
    ]},
    { day: 11, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U10", "INT Ch6"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U8"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U4"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "new", units: ["IC U11"], prefix: "درس جدید (تمرکز روی مرور):" }
    ]},
    { day: 12, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U11"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U9", "INT Ch5"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U5", "INT Ch3"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "new", units: ["IC U12"], prefix: "درس جدید:", note: "+ Progress Check (U11–12)" },
      { type: "new", units: ["INT Ch7"], prefix: "درس جدید:" }
    ]},
    { day: 13, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U12", "INT Ch7"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U10", "INT Ch6"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U6", "INT Ch4"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "new", units: ["IC U13"], prefix: "درس جدید:" },
      { type: "new", units: ["INT Ch8"], prefix: "درس جدید:" }
    ]},
    { day: 14, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U13", "INT Ch8"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U11"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U7"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "new", units: ["IC U14"], prefix: "درس جدید:", note: "+ Progress Check (U13–14)" }
    ]},
    { day: 15, phase: "آموزش", tasks: [
      { type: "rev1", units: ["IC U14"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U12", "INT Ch7"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U8"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "new", units: ["IC U15"], prefix: "درس جدید:" },
      { type: "new", units: ["INT Ch9"], prefix: "درس جدید:" }
    ]},
    { day: 16, phase: "پایان درس جدید", tasks: [
      { type: "rev1", units: ["IC U15", "INT Ch9"], prefix: "مرور ۱ (لغات مخفی با 🔊):" },
      { type: "rev2", units: ["IC U13", "INT Ch8"], prefix: "مرور ۲ (آزمونک تصادفی):" },
      { type: "rev3", units: ["IC U9", "INT Ch5"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "new", units: ["IC U16"], prefix: "درس جدید:", note: "+ Progress Check (U15–16)" },
      { type: "new", units: ["INT Ch10"], prefix: "درس جدید (پایان کل کتاب! 🎉):" }
    ]},
    { day: 17, phase: "جمع‌بندی", finalWeek: true, tasks: [
      { type: "rev1", units: ["IC U16", "INT Ch10"], prefix: "مرور ۱:" },
      { type: "rev2", units: ["IC U14"], prefix: "مرور ۲:" },
      { type: "rev3", units: ["IC U10", "IC U11", "INT Ch6"], prefix: "مرور ۳ (فلش‌کارت ترکیبی):" },
      { type: "exam", units: [], prefix: "آزمون جامع ۱ (نیمه اول هر دو کتاب — فرمان «آزمون» در AI Studio)" }
    ]},
    { day: 18, phase: "جمع‌بندی", finalWeek: true, tasks: [
      { type: "rev2", units: ["IC U15", "IC U16", "INT Ch9", "INT Ch10"], prefix: "مرور ۲:" },
      { type: "rev3", units: ["IC U12", "IC U13", "IC U14", "INT Ch7", "INT Ch8"], prefix: "مرور ۳:" },
      { type: "exam", units: [], prefix: "آزمون جامع ۲ (نیمه دوم هر دو کتاب — فرمان «آزمون» در AI Studio)" }
    ]},
    { day: 19, phase: "رفع اشکال", finalWeek: true, tasks: [
      { type: "rev3", units: UNITS, prefix: "مرور سراسری تمام لغات سخت 🚩 کل فصل‌ها:" },
      { type: "exam", units: [], prefix: "اجرای فرمان «مرور» در AI Studio برای غلط‌های آزمون ۱ و ۲" }
    ]},
    { day: 20, phase: "شبیه‌ساز نهایی", finalWeek: true, tasks: [
      { type: "exam", units: [], prefix: "آزمون شبیه‌ساز نهایی ۳۰ سؤالی زمان‌دار (فرمان «آزمون»)" },
      { type: "rev3", units: ["IC U15", "IC U16", "INT Ch9", "INT Ch10"], prefix: "مرور نهایی تله‌های امتحانی:" }
    ]},
    { day: 21, phase: "شب امتحان", finalWeek: true, tasks: [
      { type: "rev3", units: UNITS, prefix: "مرور خیلی سبک (فقط لغات سخت 🚩 — حداکثر ۹۰ دقیقه):" },
      { type: "exam", units: [], prefix: "استراحت کامل و خواب خوب برای درخشش فردا! 🌟" }
    ]}
  ];

  function toFa(n) {
    return String(n).replace(/\d/g, d => FA_N[d]);
  }

  function jalaliToDoy(m, d) {
    const mm = ((parseInt(m, 10) || 0) % 12 + 12) % 12;
    const dd = Math.max(1, Math.min(J_DAYS[mm], parseInt(d, 10) || 1));
    let doy = dd - 1;
    for (let i = 0; i < mm; i++) doy += J_DAYS[i];
    return doy;
  }

  function doyToJalali(doy) {
    let rem = ((parseInt(doy, 10) || 0) % 365 + 365) % 365;
    for (let m = 0; m < 12; m++) {
      if (rem < J_DAYS[m]) return { month: m, day: rem + 1 };
      rem -= J_DAYS[m];
    }
    return { month: 0, day: 1 };
  }

  function calcJalaliParts(m, d, off) {
    return doyToJalali(jalaliToDoy(m, d) + (parseInt(off, 10) || 0));
  }

  function formatJalali(m, d) {
    const mm = ((parseInt(m, 10) || 0) % 12 + 12) % 12;
    const dd = Math.max(1, Math.min(J_DAYS[mm], parseInt(d, 10) || 1));
    return toFa(dd) + " " + J_MONTHS[mm];
  }

  function calcJalali(m, d, off) {
    const p = calcJalaliParts(m, d, off);
    return formatJalali(p.month, p.day);
  }

  function jalaliDiffDays(fromM, fromD, toM, toD) {
    let diff = jalaliToDoy(toM, toD) - jalaliToDoy(fromM, fromD);
    if (diff < -180) diff += 365;
    else if (diff > 180) diff -= 365;
    return diff;
  }

  function getTodayJalali(fallback) {
    try {
      const parts = new Intl.DateTimeFormat("en-US-u-ca-persian", { month: "numeric", day: "numeric" }).formatToParts(new Date());
      const mp = parts.find(p => p.type === "month");
      const dp = parts.find(p => p.type === "day");
      const m = mp ? parseInt(mp.value, 10) - 1 : -1;
      const d = dp ? parseInt(dp.value, 10) : -1;
      if (m >= 0 && m < 12 && d >= 1 && d <= J_DAYS[m]) return { month: m, day: d };
    } catch (e) {}
    return fallback || { month: 9, day: 11 };
  }

  const KP = (global.Ketabkhan = global.Ketabkhan || {});
  KP.UNITS = UNITS;
  KP.J_MONTHS = J_MONTHS;
  KP.J_DAYS = J_DAYS;
  KP.FA_N = FA_N;
  KP.SCHEDULE = SCHEDULE;
  KP.toFa = toFa;
  KP.jalaliToDoy = jalaliToDoy;
  KP.doyToJalali = doyToJalali;
  KP.calcJalaliParts = calcJalaliParts;
  KP.formatJalali = formatJalali;
  KP.calcJalali = calcJalali;
  KP.jalaliDiffDays = jalaliDiffDays;
  KP.getTodayJalali = getTodayJalali;
})(window);
