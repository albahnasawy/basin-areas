/* بيان مساحات الأحواض — الإدارة الزراعية بالمنصورة
   تخزين البيانات: Supabase (مشروع Right Advisor الحالي) — جدول basin_submissions
   المفتاح المستخدم هنا هو المفتاح العام (publishable) المنشور أصلًا في ريبو الدليل،
   وليس مفتاح الخدمة. جدول البيانات محمي بـ RLS: إدخال وقراءة وتحديث فقط. */
(function () {
  "use strict";

  var SUPABASE_URL = "https://zvwfxkniyfvzwpomhcow.supabase.co";
  var SUPABASE_KEY = "sb_publishable_HfRZdE830-8ezv4B2rqmmw_1_kzh7yc";
  var TABLE = "basin_submissions";
  var EXCELJS_CDN = "https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js";

  var ASSOCIATIONS = window.ASSOCIATIONS || [];
  var byCode = {};
  ASSOCIATIONS.forEach(function (a) { byCode[a.code] = a; });

  var $ = function (id) { return document.getElementById(id); };
  var assocSelect = $("assoc-select"), assocSearch = $("assoc-search"),
      assocMeta = $("assoc-meta"), presidentInput = $("president"),
      basinsWrap = $("basins-wrap"), basinsList = $("basins-list"),
      filledCountEl = $("filled-count"), assocTotalEl = $("assoc-total"),
      saveBtn = $("save-btn"), saveMsg = $("save-msg"),
      presidentField = $("president-field"),
      lockedCard = $("locked-card"), lockedPresident = $("locked-president"),
      lockedDate = $("locked-date"), reopenLink = $("reopen-link"),
      editBanner = $("edit-banner");

  var currentAssoc = null;      // association object
  var values = {};              // basinCode -> {f,q,s}
  var existingSubmission = null;
  var submissionsCache = null;  // array or null when not loaded / failed

  /* ---------- helpers ---------- */
  function num(v) {
    var n = parseInt(v, 10);
    return isNaN(n) || n < 0 ? 0 : n;
  }
  // 24 سهم = 1 قيراط ، 24 قيراط = 1 فدان
  function normalize(v) {
    var s = num(v.s), q = num(v.q), f = num(v.f);
    q += Math.floor(s / 24); s = s % 24;
    f += Math.floor(q / 24); q = q % 24;
    return { f: f, q: q, s: s };
  }
  function fmtTotal(f, q, s) {
    return f + " فدان، " + q + " قيراط، " + s + " سهم";
  }
  function fmtDate(iso) {
    try {
      return new Intl.DateTimeFormat("ar-EG", {
        dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Cairo"
      }).format(new Date(iso));
    } catch (e) { return iso || ""; }
  }
  function setMsg(el, text, kind) {
    el.textContent = text || "";
    el.className = "save-msg" + (kind ? " " + kind : "");
  }
  function supabaseHeaders(extra) {
    var h = {
      "apikey": SUPABASE_KEY,
      "Authorization": "Bearer " + SUPABASE_KEY,
      "Content-Type": "application/json"
    };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  /* ---------- tabs ---------- */
  $("tab-form").addEventListener("click", function () { showView("form"); });
  $("tab-admin").addEventListener("click", function () { showView("admin"); gateAdmin(); });
  function showView(which) {
    var isForm = which === "form";
    var isAdmin = which === "admin";
    var isLoc = which === "locations";
    $("view-form").classList.toggle("hidden", !isForm);
    $("view-admin").classList.toggle("hidden", !isAdmin);
    var locView = $("view-locations");
    if (locView) locView.classList.toggle("hidden", !isLoc);
    $("tab-form").classList.toggle("active", isForm);
    $("tab-admin").classList.toggle("active", isAdmin);
    var locTab = $("tab-locations");
    if (locTab) locTab.classList.toggle("active", isLoc);
    $("tab-form").setAttribute("aria-selected", isForm ? "true" : "false");
    $("tab-admin").setAttribute("aria-selected", isAdmin ? "true" : "false");
    if (locTab) locTab.setAttribute("aria-selected", isLoc ? "true" : "false");
    window.__currentView = which;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  window.__showView = showView;

  /* ---------- association select ---------- */
  // توحيد الحروف العربية في البحث: الهمزات ← ا، التاء المربوطة ← ه، الألف المقصورة ← ي، وحذف التشكيل
  function normAr(s) {
    return String(s || "").replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();
  }
  function fillSelect(filter) {
    var q = normAr(filter);
    assocSelect.innerHTML = '<option value="">— اختار الجمعية —</option>';
    ASSOCIATIONS.forEach(function (a) {
      if (q && normAr(a.name).indexOf(q) === -1 && a.code.indexOf(q) === -1) return;
      var o = document.createElement("option");
      o.value = a.code;
      o.textContent = a.name + "  (" + a.code + ")";
      assocSelect.appendChild(o);
    });
    if (currentAssoc) assocSelect.value = currentAssoc.code;
  }
  fillSelect("");
  assocSearch.addEventListener("input", function () { fillSelect(assocSearch.value); });

  assocSelect.addEventListener("change", function () {
    var code = assocSelect.value;
    currentAssoc = code ? byCode[code] : null;
    existingSubmission = null;
    values = {};
    if (!currentAssoc) {
      assocMeta.textContent = "";
      basinsWrap.classList.add("hidden");
      lockedCard.classList.add("hidden");
      editBanner.classList.add("hidden");
      presidentField.classList.remove("hidden");
      return;
    }
    assocMeta.textContent = "كود الجمعية: " + currentAssoc.code + " — عدد الأحواض: " + currentAssoc.basins.length;
    lockedCard.classList.add("hidden");
    editBanner.classList.add("hidden");
    presidentField.classList.remove("hidden");
    renderBasins();
    basinsWrap.classList.remove("hidden");
    // لو الجمعية دي أدخلت قبل كده، اقفل الفورم واعرض إشعار بس
    loadExisting(currentAssoc.code);
  });

  function loadExisting(code) {
    fetch(SUPABASE_URL + "/rest/v1/" + TABLE + "?select=*&assoc_code=eq." + encodeURIComponent(code), {
      headers: supabaseHeaders()
    }).then(function (r) { return r.json(); })
    .then(function (rows) {
      if (!rows || !rows.length) { lockedCard.classList.add("hidden"); editBanner.classList.add("hidden"); return; }
      existingSubmission = rows[0];
      if (existingSubmission.reopened) {
        // مفتوحة للتعديل: عبّئ القيم السابقة واسم الرئيس واعرض الفورم
        (existingSubmission.basins || []).forEach(function (b) {
          values[b.code] = normalize({ f: b.f, q: b.q, s: b.s });
        });
        presidentInput.value = existingSubmission.president_name || "";
        editBanner.classList.remove("hidden");
        lockedCard.classList.add("hidden");
        renderBasins();
        return;
      }
      // قفل: لا قيم ولا تعديل — إشعار بالمدخِل والتاريخ فقط + زر طلب إعادة فتح
      lockedPresident.textContent = existingSubmission.president_name || "";
      lockedDate.textContent = fmtDate(existingSubmission.updated_at);
      var msg = "طلب إعادة فتح إدخال بيانات جمعية " + currentAssoc.name + " (كود " + currentAssoc.code + ") للتعديل." +
        (existingSubmission.president_name ? " رئيس المكتب الزراعي: " + existingSubmission.president_name + "." : "");
      reopenLink.href = "https://wa.me/201000823808?text=" + encodeURIComponent(msg);
      presidentField.classList.add("hidden");
      basinsWrap.classList.add("hidden");
      editBanner.classList.add("hidden");
      lockedCard.classList.remove("hidden");
    })
    .catch(function () { /* لو الجدول لسه ما اتعملش، الفورم يشتغل عادي والخطأ يظهر عند الحفظ */ });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- basins form ---------- */
  function renderBasins() {
    basinsList.innerHTML = "";
    currentAssoc.basins.forEach(function (b) {
      var v = values[b.code] || { f: 0, q: 0, s: 0 };
      var div = document.createElement("div");
      div.className = "basin";
      div.innerHTML =
        '<div class="basin-head"><span class="basin-name"></span><span class="basin-code"></span></div>' +
        '<div class="units">' +
        '<div class="unit"><label>سهم</label><input type="number" inputmode="numeric" min="0" step="1" data-code="' + b.code + '" data-unit="s" value="' + (v.s || "") + '" placeholder="0" /></div>' +
        '<div class="unit"><label>قيراط</label><input type="number" inputmode="numeric" min="0" step="1" data-code="' + b.code + '" data-unit="q" value="' + (v.q || "") + '" placeholder="0" /></div>' +
        '<div class="unit"><label>فدان</label><input type="number" inputmode="numeric" min="0" step="1" data-code="' + b.code + '" data-unit="f" value="' + (v.f || "") + '" placeholder="0" /></div>' +
        '</div>';
      div.querySelector(".basin-name").textContent = b.name;
      div.querySelector(".basin-code").textContent = "كود الحوض: " + b.code;
      basinsList.appendChild(div);
    });
    updateSummary();
  }

  basinsList.addEventListener("input", function (e) {
    var t = e.target;
    if (!t.dataset || !t.dataset.code) return;
    var code = t.dataset.code, unit = t.dataset.unit;
    values[code] = values[code] || { f: 0, q: 0, s: 0 };
    values[code][unit] = num(t.value);
    t.classList.toggle("filled", (values[code].f + values[code].q + values[code].s) > 0);
    updateSummary();
  });
  // تحويل تلقائي عند مغادرة الخانة: 24 سهم ← 1 قيراط ، 24 قيراط ← 1 فدان
  basinsList.addEventListener("change", function (e) {
    var t = e.target;
    if (!t.dataset || !t.dataset.code) return;
    var v = normalize(values[t.dataset.code]);
    values[t.dataset.code] = v;
    var card = t.closest(".basin");
    card.querySelector('[data-unit="f"]').value = v.f || "";
    card.querySelector('[data-unit="q"]').value = v.q || "";
    card.querySelector('[data-unit="s"]').value = v.s || "";
    updateSummary();
  });

  function updateSummary() {
    if (!currentAssoc) return;
    var filled = 0, tf = 0, tq = 0, ts = 0, converted = false;
    currentAssoc.basins.forEach(function (b) {
      var raw = values[b.code] || { f: 0, q: 0, s: 0 };
      var v = normalize(raw);
      if (raw.s !== v.s || raw.q !== v.q) converted = true;
      if (v.f + v.q + v.s > 0) filled++;
      tf += v.f; tq += v.q; ts += v.s;
    });
    var total = normalize({ f: tf, q: tq, s: ts });
    filledCountEl.textContent = filled + " / " + currentAssoc.basins.length;
    assocTotalEl.textContent = fmtTotal(total.f, total.q, total.s);
    return converted;
  }

  /* ---------- save ---------- */
  saveBtn.addEventListener("click", function () {
    if (!currentAssoc) { setMsg(saveMsg, "اختار الجمعية أولًا.", "err"); return; }
    if (existingSubmission && !existingSubmission.reopened) { setMsg(saveMsg, "تم إدخال بيانات هذه الجمعية بالفعل — اطلب إعادة الفتح من الإدارة للتعديل.", "err"); return; }
    var president = presidentInput.value.trim();
    if (!president) {
      setMsg(saveMsg, "اكتب اسم رئيس المكتب الزراعي قبل الحفظ.", "err");
      presidentInput.focus();
      return;
    }
    var basins = [], filled = 0;
    currentAssoc.basins.forEach(function (b) {
      var v = normalize(values[b.code] || { f: 0, q: 0, s: 0 });
      if (v.f + v.q + v.s > 0) filled++;
      basins.push({ code: b.code, name: b.name, row: b.row, f: v.f, q: v.q, s: v.s });
    });
    if (filled === 0) {
      setMsg(saveMsg, "املأ مساحة حوض واحد على الأقل قبل الحفظ.", "err");
      return;
    }
    saveBtn.disabled = true;
    setMsg(saveMsg, "جارٍ الحفظ…", "");
    var payload = {
      assoc_code: currentAssoc.code,
      assoc_name: currentAssoc.name,
      president_name: president,
      basins: basins,
      filled_count: filled,
      reopened: false, // الحفظ بعد التعديل يقفل الجمعية من جديد
      updated_at: new Date().toISOString()
    };
    fetch(SUPABASE_URL + "/rest/v1/" + TABLE + "?on_conflict=assoc_code", {
      method: "POST",
      headers: supabaseHeaders({ "Prefer": "resolution=merge-duplicates,return=representation" }),
      body: JSON.stringify(payload)
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + " " + t); });
      return r.json();
    }).then(function () {
      submissionsCache = null;
      setMsg(saveMsg, "تم حفظ بيانات جمعية " + currentAssoc.name + " بنجاح — " + filled + " حوض معبأ من " + currentAssoc.basins.length + ".", "ok");
      // بعد الحفظ مباشرة الجمعية بتتقفل: إشعار بالمدخِل والتاريخ + زر طلب إعادة فتح
      existingSubmission = { president_name: president, updated_at: payload.updated_at, reopened: false };
      editBanner.classList.add("hidden");
      lockedPresident.textContent = president;
      lockedDate.textContent = fmtDate(payload.updated_at);
      reopenLink.href = "https://wa.me/201000823808?text=" + encodeURIComponent(
        "طلب إعادة فتح إدخال بيانات جمعية " + currentAssoc.name + " (كود " + currentAssoc.code + ") للتعديل. رئيس المكتب الزراعي: " + president + ".");
      presidentField.classList.add("hidden");
      basinsWrap.classList.add("hidden");
      lockedCard.classList.remove("hidden");
    }).catch(function (err) {
      var msg = "تعذّر الحفظ. ";
      if (String(err.message || "").indexOf("42P01") !== -1 || String(err.message || "").indexOf("404") !== -1) {
        msg += "جدول البيانات لم يُنشأ بعد في Supabase — نفّذ ملف supabase.sql المرفق مع التطبيق ثم أعد المحاولة.";
      } else {
        msg += "تأكد من الاتصال بالإنترنت وحاول مرة أخرى.";
      }
      setMsg(saveMsg, msg, "err");
    }).finally(function () { saveBtn.disabled = false; });
  });

  /* ---------- admin lock ---------- */
  var adminUnlocked = false;
  try { adminUnlocked = sessionStorage.getItem("basin_admin") === "1"; } catch (e) {}

  function gateAdmin() {
    var locked = !adminUnlocked;
    $("admin-lock").classList.toggle("hidden", !locked);
    $("admin-content").classList.toggle("hidden", locked);
    if (!locked) loadAdmin();
  }

  $("unlock-btn").addEventListener("click", function () {
    var pw = $("admin-password").value;
    if (!pw) { setMsg($("unlock-msg"), "اكتب كلمة السر الأول.", "err"); return; }
    var btn = $("unlock-btn");
    btn.disabled = true;
    setMsg($("unlock-msg"), "جارٍ التحقق…", "");
    fetch("/api/admin-auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: pw })
    }).then(function (r) {
      if (r.status === 200) {
        adminUnlocked = true;
        try {
          sessionStorage.setItem("basin_admin", "1");
          // كلمة السر تفضل في ذاكرة التبويب بس (sessionStorage) لاستخدامها في إعادة الفتح، وتتمسح مع القفل أو قفل التبويب
          sessionStorage.setItem("basin_admin_pw", pw);
        } catch (e) {}
        $("admin-password").value = "";
        setMsg($("unlock-msg"), "", "");
        gateAdmin();
      } else if (r.status === 401) {
        setMsg($("unlock-msg"), "كلمة السر غلط — حاول تاني.", "err");
      } else if (r.status === 503) {
        setMsg($("unlock-msg"), "كلمة سر الأدمن لسه ما اتظبطتش في Vercel — ضيف ADMIN_PASSWORD من الإعدادات.", "err");
      } else if (r.status === 429) {
        setMsg($("unlock-msg"), "محاولات كتير غلط — استنى دقيقة وحاول تاني.", "err");
      } else {
        setMsg($("unlock-msg"), "تعذّر التحقق — تأكد من الاتصال وحاول تاني.", "err");
      }
    }).catch(function () {
      setMsg($("unlock-msg"), "تعذّر التحقق — تأكد من الاتصال وحاول تاني.", "err");
    }).finally(function () { btn.disabled = false; });
  });
  $("admin-password").addEventListener("keydown", function (e) {
    if (e.key === "Enter") $("unlock-btn").click();
  });
  $("lock-btn").addEventListener("click", function () {
    adminUnlocked = false;
    try { sessionStorage.removeItem("basin_admin"); sessionStorage.removeItem("basin_admin_pw"); } catch (e) {}
    gateAdmin();
  });

  /* ---------- admin ---------- */
  $("refresh-btn").addEventListener("click", function () { loadAdmin(true); });

  $("admin-done-list").addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest(".reopen-btn") : null;
    if (!btn) return;
    var code = btn.getAttribute("data-code");
    var assoc = byCode[code];
    if (!assoc) return;
    if (!window.confirm("سيتم إعادة فتح إدخال جمعية " + assoc.name + " للتعديل، وستظهر بياناتها السابقة في الفورم. متابعة؟")) return;
    var pw = "";
    try { pw = sessionStorage.getItem("basin_admin_pw") || ""; } catch (err) {}
    if (!pw) {
      pw = window.prompt("اكتب كلمة سر الأدمن للتأكيد:") || "";
      if (!pw) return;
    }
    btn.disabled = true;
    setMsg($("admin-msg"), "جارٍ إعادة فتح الإدخال…", "");
    fetch("/api/admin-reopen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: pw, assoc_code: code })
    }).then(function (r) {
      if (r.status === 200) {
        loadAdmin(true).then(function (ok) {
          if (ok) setMsg($("admin-msg"), "تمت إعادة فتح إدخال جمعية " + assoc.name + " — بياناتها السابقة ستظهر في الفورم للتعديل.", "ok");
        });
      } else if (r.status === 401) {
        setMsg($("admin-msg"), "كلمة السر غلط — أعد فتح صفحة الأدمن من جديد.", "err");
      } else if (r.status === 404) {
        loadAdmin(true).then(function (ok) {
          if (ok) setMsg($("admin-msg"), "الإدخال غير موجود أصلًا — تم تحديث القائمة.", "err");
        });
      } else if (r.status === 429) {
        setMsg($("admin-msg"), "محاولات كتير — استنى دقيقة وحاول تاني.", "err");
      } else if (r.status === 503) {
        setMsg($("admin-msg"), "إعادة الفتح لسه ما اتظبطتش في Vercel — ضيف ADMIN_PASSWORD من الإعدادات.", "err");
      } else if (r.status === 502) {
        r.json().then(function (j) {
          if (j && j.error === "RPC_NOT_FOUND") setMsg($("admin-msg"), "دالة إعادة الفتح لسه ما اتنفذتش في Supabase — شغّل ملف supabase-reopen.sql في SQL Editor.", "err");
          else setMsg($("admin-msg"), "تعذّر إعادة الفتح — حاول مرة أخرى.", "err");
        }).catch(function () { setMsg($("admin-msg"), "تعذّر إعادة الفتح — حاول مرة أخرى.", "err"); });
      } else {
        setMsg($("admin-msg"), "تعذّر إعادة الفتح — حاول مرة أخرى.", "err");
      }
    }).catch(function () {
      setMsg($("admin-msg"), "تعذّر إعادة الفتح — تأكد من الاتصال وحاول مرة أخرى.", "err");
    }).finally(function () { btn.disabled = false; });
  });

  function loadAdmin(force) {
    if (!force && submissionsCache) { renderAdmin(submissionsCache); return Promise.resolve(true); }
    setMsg($("admin-msg"), "جارٍ تحميل البيانات…", "");
    return fetch(SUPABASE_URL + "/rest/v1/" + TABLE +
      "?select=assoc_code,assoc_name,president_name,filled_count,updated_at,created_at,reopened,basins&order=updated_at.desc", {
      headers: supabaseHeaders()
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (rows) {
      submissionsCache = rows || [];
      renderAdmin(submissionsCache);
      setMsg($("admin-msg"), "", "");
      return true;
    }).catch(function () {
      submissionsCache = [];
      renderAdmin([]);
      setMsg($("admin-msg"), "تعذّر تحميل البيانات — تأكد أن جدول basin_submissions موجود في Supabase (ملف supabase.sql)، وأن الاتصال بالإنترنت يعمل.", "err");
      return false;
    });
  }

  function renderAdmin(rows) {
    var map = {};
    rows.forEach(function (r) { map[r.assoc_code] = r; });
    var done = 0, basinsFilled = 0;
    ASSOCIATIONS.forEach(function (a) {
      var sub = map[a.code];
      if (sub) { done++; basinsFilled += (sub.filled_count || 0); }
    });
    $("stat-done").textContent = done + " / 68";
    $("stat-pending").textContent = (68 - done);
    $("stat-basins").textContent = basinsFilled + " / 1088";
    $("admin-done-count").textContent = done;
    $("admin-pending-count").textContent = (68 - done);

    var doneList = $("admin-done-list"), pendingList = $("admin-pending-list");
    doneList.innerHTML = ""; pendingList.innerHTML = "";
    ASSOCIATIONS.forEach(function (a) {
      var sub = map[a.code];
      var div = document.createElement("div");
      div.className = "admin-item";
      if (sub) {
        var filledHtml = (sub.basins || []).filter(function (b) {
          var v = normalize({ f: b.f, q: b.q, s: b.s });
          return (v.f + v.q + v.s) > 0;
        }).map(function (b) {
          var v = normalize({ f: b.f, q: b.q, s: b.s });
          return '<div class="bv-row"><span>' + escapeHtml(b.name || "") + '</span><strong>' +
            v.f + ' فدان، ' + v.q + ' قيراط، ' + v.s + ' سهم</strong></div>';
        }).join("");
        var badgeHtml = sub.reopened
          ? '<span class="badge reopened">أُعيد فتحها</span>'
          : '<span class="badge done">أدخلت ✓</span>';
        var reopenHtml = sub.reopened
          ? '<p class="detail">الحالة: <strong>مفتوحة للتعديل — بانتظار الحفظ من رئيس المكتب الزراعي</strong></p>'
          : '<button class="reopen-btn" type="button" data-code="' + a.code + '">إعادة فتح الإدخال</button>';
        div.innerHTML = '<div class="row1"><span class="name"></span>' + badgeHtml + '</div>' +
          '<p class="detail">رئيس المكتب الزراعي: <strong></strong> &nbsp;•&nbsp; التاريخ: <strong>' + fmtDate(sub.updated_at) + '</strong><br>الأحواض المعبأة: <strong>' + (sub.filled_count || 0) + ' / ' + a.basins.length + '</strong></p>' +
          (filledHtml ? '<details class="basin-values"><summary>عرض المساحات المدخلة</summary>' + filledHtml + '</details>' : "") +
          reopenHtml;
        div.querySelector(".name").textContent = a.name;
        div.querySelectorAll(".detail strong")[0].textContent = sub.president_name || "";
        doneList.appendChild(div);
      } else {
        div.innerHTML = '<div class="row1"><span class="name"></span><span class="badge missing">لم تدخل بعد</span></div>' +
          '<p class="detail">عدد الأحواض: <strong>' + a.basins.length + '</strong> &nbsp;•&nbsp; كود الجمعية: <strong>' + a.code + '</strong></p>';
        div.querySelector(".name").textContent = a.name;
        pendingList.appendChild(div);
      }
    });
    $("admin-done-empty").classList.toggle("hidden", done > 0);
    $("admin-pending-empty").classList.toggle("hidden", (68 - done) > 0);
    renderBatches(rows);
  }

  /* ---------- ملفات الإكسيل — كل 5 جمعيات ---------- */
  var lastBatches = [];
  function buildBatches(rows) {
    // ترتيب زمني ثابت حسب أول إدخال (created_at) — إعادة الحفظ لا تغيّر المجموعة، وكل جمعية في ملف واحد فقط
    var subs = (rows || []).filter(function (r) { return byCode[r.assoc_code]; });
    subs.sort(function (x, y) {
      return String(x.created_at || x.updated_at || "").localeCompare(String(y.created_at || y.updated_at || ""));
    });
    var batches = [];
    for (var i = 0; i < subs.length; i += 5) batches.push(subs.slice(i, i + 5));
    return batches;
  }
  function renderBatches(rows) {
    lastBatches = buildBatches(rows);
    var list = $("batch-list");
    if (!list) return;
    list.innerHTML = "";
    if (!lastBatches.length) {
      list.innerHTML = '<p class="empty">لا توجد جمعيات أدخلت بياناتها بعد — أول مجموعة تكتمل عند 5 جمعيات.</p>';
      return;
    }
    lastBatches.forEach(function (batch, idx) {
      var div = document.createElement("div");
      div.className = "batch-item";
      var names = batch.map(function (s) { return s.assoc_name || (byCode[s.assoc_code] && byCode[s.assoc_code].name) || ""; }).join("، ");
      if (batch.length === 5) {
        div.innerHTML = '<div><div class="b-name">المجموعة ' + (idx + 1) + ' — 5 جمعيات</div>' +
          '<div class="b-names">' + escapeHtml(names) + '</div></div>' +
          '<button class="batch-btn" type="button" data-batch="' + idx + '">تحميل الملف</button>';
      } else {
        div.innerHTML = '<div><div class="b-name">المجموعة التالية — ' + batch.length + ' / 5</div>' +
          '<div class="b-names">' + escapeHtml(names) + '</div></div>' +
          '<span class="b-wait">باقي ' + (5 - batch.length) + ' جمعيات لتكتمل</span>';
      }
      list.appendChild(div);
    });
  }
  var batchListEl = $("batch-list");
  if (batchListEl) batchListEl.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest(".batch-btn") : null;
    if (!btn) return;
    var idx = parseInt(btn.getAttribute("data-batch"), 10);
    var batch = lastBatches[idx];
    if (!batch) return;
    btn.disabled = true;
    setMsg($("batch-msg"), "جارٍ تجهيز ملف المجموعة…", "");
    var needTotal = $("total-toggle").checked;
    buildBatchWorkbook(batch, needTotal).then(function (out) {
      downloadWorkbook(out, "بيان_مساحات_المجموعة_" + (idx + 1) + ".xlsx");
      setMsg($("batch-msg"), "تم تحميل ملف المجموعة " + (idx + 1) + " بنجاح.", "ok");
    }).catch(function () {
      setMsg($("batch-msg"), "تعذّر تجهيز الملف — تأكد من الاتصال بالإنترنت وحاول مرة أخرى.", "err");
    }).finally(function () { btn.disabled = false; });
  });

  /* ---------- Excel export (same template, values only) ---------- */
  // بناء ملف إكسيل من القالب الأصلي لسجلات معينة (كل السجلات أو مجموعة واحدة)
  function buildWorkbook(rows, needTotal) {
    return loadExcelJs().then(function () {
      if (!window.BASIN_TEMPLATE_B64) throw new Error("template");
      var bin = atob(window.BASIN_TEMPLATE_B64);
      var buf = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return buf.buffer;
    }).then(function (buf) {
      return ExcelJS.Workbook ? new ExcelJS.Workbook().xlsx.load(buf) : null;
    }).then(function (wb) {
      var ws = wb.getWorksheet(1);
      var totalS = 0, totalQ = 0, totalF = 0;
      rows.forEach(function (sub) {
        (sub.basins || []).forEach(function (b) {
          var v = normalize({ f: b.f, q: b.q, s: b.s });
          if (!b.row) return;
          ws.getCell(b.row, 7).value = v.s || null; // س = سهم
          ws.getCell(b.row, 8).value = v.q || null; // ط = قيراط
          ws.getCell(b.row, 9).value = v.f || null; // ف = فدان
          totalS += v.s; totalQ += v.q; totalF += v.f;
        });
      });
      if (needTotal) {
        var t = normalize({ f: totalF, q: totalQ, s: totalS });
        ws.getCell(1097, 7).value = t.s || null;
        ws.getCell(1097, 8).value = t.q || null;
        ws.getCell(1097, 9).value = t.f || null;
      }
      return wb.xlsx.writeBuffer();
    });
  }
  // بناء ملف مستقل لمجموعة واحدة: نفس تصميم القالب (الترويسة + الأعمدة + صف الجملة + التوقيعات)
  // لكن صفوفه هي أحواض جمعيات المجموعة فقط — لا صفوف لأي جمعية أخرى إطلاقًا.
  function buildBatchWorkbook(rows, needTotal) {
    return loadExcelJs().then(function () {
      if (!window.BASIN_TEMPLATE_B64) throw new Error("template");
      var bin = atob(window.BASIN_TEMPLATE_B64);
      var buf = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return buf.buffer;
    }).then(function (buf) {
      return ExcelJS.Workbook ? new ExcelJS.Workbook().xlsx.load(buf) : null;
    }).then(function (wb0) {
      var ws0 = wb0.getWorksheet(1);
      var wb = new ExcelJS.Workbook();
      var ws = wb.addWorksheet(ws0.name);
      // عرض الأعمدة + اتجاه RTL + إعدادات الصفحة من القالب
      ws0.columns.forEach(function (c, i) { ws.getColumn(i + 1).width = c.width; });
      try { ws.views = JSON.parse(JSON.stringify(ws0.views || [])); } catch (e) {}
      try { ws.pageSetup = JSON.parse(JSON.stringify(ws0.pageSetup || {})); } catch (e) {}

      function copyStyle(dst, src) {
        if (!src || !src.style) return;
        try { dst.style = JSON.parse(JSON.stringify(src.style)); } catch (e) {}
      }
      function copyRow(dstRowNum, srcRowNum, values) {
        var srcRow = ws0.getRow(srcRowNum);
        var dstRow = ws.getRow(dstRowNum);
        if (srcRow.height) dstRow.height = srcRow.height;
        for (var c = 1; c <= 9; c++) {
          var cell = dstRow.getCell(c);
          cell.value = values ? values[c - 1] : srcRow.getCell(c).value;
          copyStyle(cell, srcRow.getCell(c));
        }
        return dstRow;
      }
      function parseRange(r) {
        var m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(r);
        return m ? { c1: m[1], r1: parseInt(m[2], 10), c2: m[3], r2: parseInt(m[4], 10) } : null;
      }
      // الترويسة (صفوف 1..8) كما هي + الدمج الواقع داخلها
      for (var r = 1; r <= 8; r++) copyRow(r, r);
      (ws0.model.merges || []).forEach(function (rng) {
        var p = parseRange(rng);
        if (p && p.r1 >= 1 && p.r2 <= 8) ws.mergeCells(p.c1 + p.r1 + ":" + p.c2 + p.r2);
      });
      // صفوف أحواض المجموعة فقط، بنفس ترتيب القالب، وترقيم م متسلسل 1..N
      var totalS = 0, totalQ = 0, totalF = 0, seq = 0;
      rows.forEach(function (sub) {
        (sub.basins || []).forEach(function (b) {
          if (!b.row) return;
          var v = normalize({ f: b.f, q: b.q, s: b.s });
          seq++;
          var srcRow = ws0.getRow(b.row);
          var vals = [];
          for (var c = 1; c <= 9; c++) vals.push(srcRow.getCell(c).value);
          vals[0] = seq; // م متسلسل في البيان المستقل
          vals[6] = v.s || null;
          vals[7] = v.q || null;
          vals[8] = v.f || null;
          copyRow(8 + seq, b.row, vals);
          totalS += v.s; totalQ += v.q; totalF += v.f;
        });
      });
      // صف الجملة (مجموع المجموعة فقط) + صف التوقيعات
      var totalRowNum = 8 + seq + 1;
      var t = normalize({ f: totalF, q: totalQ, s: totalS });
      var totalVals = [];
      for (var c = 1; c <= 9; c++) totalVals.push(ws0.getRow(1097).getCell(c).value);
      if (needTotal) { totalVals[6] = t.s || null; totalVals[7] = t.q || null; totalVals[8] = t.f || null; }
      copyRow(totalRowNum, 1097, totalVals);
      ws.mergeCells("A" + totalRowNum + ":D" + totalRowNum);
      var sigRowNum = totalRowNum + 1;
      copyRow(sigRowNum, 1098);
      ws.mergeCells("G" + sigRowNum + ":I" + sigRowNum);
      return wb.xlsx.writeBuffer();
    });
  }
  function downloadWorkbook(out, filename) {
    var blob = new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  $("export-btn").addEventListener("click", function () {
    var btn = $("export-btn");
    btn.disabled = true;
    setMsg($("export-msg"), "جارٍ تجهيز ملف الإكسيل…", "");
    var needTotal = $("total-toggle").checked;

    function doExport(rows) {
      buildWorkbook(rows, needTotal).then(function (out) {
        downloadWorkbook(out, "بيان_الجمعيات_الزراعية_مساحات.xlsx");
        setMsg($("export-msg"), "تم تحميل ملف الإكسيل بنجاح.", "ok");
      }).catch(function () {
        setMsg($("export-msg"), "تعذّر تجهيز الملف — تأكد من الاتصال بالإنترنت وحاول مرة أخرى.", "err");
      }).finally(function () { btn.disabled = false; });
    }

    if (submissionsCache && submissionsCache.length !== undefined) {
      doExport(submissionsCache);
    } else {
      fetch(SUPABASE_URL + "/rest/v1/" + TABLE + "?select=assoc_code,basins&order=assoc_code", {
        headers: supabaseHeaders()
      }).then(function (r) { return r.json(); })
      .then(function (rows) { submissionsCache = rows || []; doExport(submissionsCache); })
      .catch(function () { setMsg($("export-msg"), "تعذّر تحميل البيانات من Supabase.", "err"); btn.disabled = false; });
    }
  });

  function loadExcelJs() {
    if (window.ExcelJS) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = EXCELJS_CDN;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }
})();
