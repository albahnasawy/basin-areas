/* =======================================================================
   إدخال مواقع الأحواض — وحدة مستقلة تمامًا عن جزء المساحات.
   لا تلمس أي عنصر أو دالة أو جدول يخص المساحات.
   ======================================================================= */
(function () {
  "use strict";

  var SUPABASE_URL = "https://zvwfxkniyfvzwpomhcow.supabase.co";
  var SUPABASE_KEY = "sb_publishable_HfRZdE830-8ezv4B2rqmmw_1_kzh7yc";
  var TABLE = "basin_locations";

  var $ = function (id) { return document.getElementById(id); };
  var ASSOCIATIONS = window.ASSOCIATIONS || [];
  var byCode = {};
  ASSOCIATIONS.forEach(function (a) { byCode[a.code] = a; });
  window.BASIN_LOC = { SUPABASE_URL: SUPABASE_URL, TABLE: TABLE, hdrs: hdrs, ASSOCIATIONS: ASSOCIATIONS, byCode: byCode };

  var locSelect, locSearch, locPresident, locList, locWrap, locLocked,
      locFilled, locUpdated, locMeta, locMsg, locSave;

  var currentAssoc = null;
  var existing = null;      // السجل المحفوظ للجمعية الحالية
  var points = {};          // basinCode -> {lat, lon, link, at}

  function hdrs(extra) {
    var base = {
      "apikey": SUPABASE_KEY,
      "Authorization": "Bearer " + SUPABASE_KEY,
      "Content-Type": "application/json"
    };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) base[k] = extra[k];
      }
    }
    return base;
  }
  function setMsg(el, text, kind) {
    if (!el) return;
    el.textContent = text || "";
    el.className = "save-msg" + (kind ? " " + kind : "");
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtDate(iso) {
    if (!iso) return "—";
    try {
      var d = new Date(iso);
      return d.toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" }) +
        " — " + d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return iso; }
  }
  function normAr(s) {
    return String(s || "").replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();
  }

  /* ---------- قراءة الإحداثيات من نص أو لينك ---------- */
  function parseCoords(text) {
    if (!text) return null;
    var s = String(text).trim();
    var m = s.match(/!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/);
    if (!m) m = s.match(/@(-?\d+\.?\d*),(-?\d+\.?\d*)/);
    if (!m) m = s.match(/[?&]q=(-?\d+\.?\d*),(-?\d+\.?\d*)/);
    if (!m) m = s.match(/(-?\d{1,3}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
    if (!m) return null;
    var lat = parseFloat(m[1]), lon = parseFloat(m[2]);
    if (isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat: lat, lon: lon };
  }
  function mapLink(lat, lon) {
    return "https://maps.google.com/?q=" + lat.toFixed(6) + "," + lon.toFixed(6);
  }

  /* ---------- بناء قائمة الجمعيات ---------- */
  function fillSelect(filter) {
    var q = normAr(filter);
    locSelect.innerHTML = '<option value="">— اختار الجمعية —</option>';
    ASSOCIATIONS.forEach(function (a) {
      if (q && normAr(a.name).indexOf(q) === -1 && a.code.indexOf(q) === -1) return;
      var o = document.createElement("option");
      o.value = a.code;
      o.textContent = a.name + "  (" + a.code + ")";
      locSelect.appendChild(o);
    });
    if (currentAssoc) locSelect.value = currentAssoc.code;
  }

  /* ---------- عرض أحواض الجمعية ---------- */
  function renderList(locked) {
    var filled = 0;
    var html = "";
    currentAssoc.basins.forEach(function (b) {
      var p = points[b.code];
      var has = p && p.lat != null;
      if (has) filled++;
      html += '<div class="card loc-item">' +
        '<div class="loc-top">' +
        '<strong>' + esc(b.name) + '</strong>' +
        '<span class="loc-chip' + (has ? " ok" : "") + '">' + (has ? "تم" : "لم يتم") + "</span>" +
        "</div>" +
        (has
          ? '<p class="meta loc-coords">' +
            p.lat.toFixed(6) + ", " + p.lon.toFixed(6) +
            (p.link ? ' &nbsp;·&nbsp; <a href="' + esc(p.link) + '" target="_blank" rel="noopener">افتح الخريطة</a>' : "") +
            "</p>"
          : "") +
        (locked ? "" :
          '<div class="loc-actions">' +
          '<button type="button" class="loc-gps" data-code="' + esc(b.code) + '">' +
          (has ? "تحديث موقعي الحالي" : "موقعي الحالي") + "</button>" +
          '<input type="text" class="loc-paste" data-code="' + esc(b.code) + '" ' +
          'placeholder="أو الصق لينك الخريطة / الإحداثيات" ' +
          'value="' + esc(p && p.link && !p.fromGps ? p.link : "") + '" />' +
          "</div>") +
        "</div>";
    });
    locList.innerHTML = html;
    locFilled.textContent = filled + " / " + currentAssoc.basins.length;
    locUpdated.textContent = existing ? fmtDate(existing.updated_at) : "—";
    locMeta.innerHTML = currentAssoc.basins.length + " حوض" +
      (existing ? " &nbsp;•&nbsp; اتسجل منهم <strong>" + filled + "</strong>" : "");
  }

  /* ---------- تحميل سجل الجمعية ---------- */
  function loadExisting(code) {
    existing = null; points = {};
    return fetch(SUPABASE_URL + "/rest/v1/" + TABLE + "?select=*&assoc_code=eq." + encodeURIComponent(code), {
      headers: hdrs()
    }).then(function (r) { return r.json(); })
      .then(function (rows) {
        if (rows && rows.length) {
          existing = rows[0];
          (existing.locations || []).forEach(function (p) {
            points[p.basin_code] = {
              lat: p.lat, lon: p.lon, link: p.link || mapLink(p.lat, p.lon),
              fromGps: !!p.from_gps, at: p.at
            };
          });
        }
      })
      .catch(function () { /* الجدول لسه ما اتعملش — الفورم يشتغل عادي */ });
  }

  /* ---------- اختيار جمعية ---------- */
  function onAssocChange() {
    var code = locSelect.value;
    currentAssoc = code ? byCode[code] : null;
    setMsg(locMsg, "");
    locLocked.classList.add("hidden");
    locWrap.classList.add("hidden");
    locMeta.textContent = "";
    if (!currentAssoc) return;
    locMeta.textContent = currentAssoc.basins.length + " حوض";
    loadExisting(code).then(function () {
      var locked = !!(existing && existing.filled_count > 0 && !existing.reopened);
      if (existing) {
        locPresident.value = existing.president_name || "";
        $("loc-locked-president").textContent = existing.president_name || "—";
        $("loc-locked-date").textContent = fmtDate(existing.updated_at);
      }
      if (locked) {
        locLocked.classList.remove("hidden");
        locPresident.disabled = true;
        locWrap.classList.add("hidden");
        locMeta.innerHTML = currentAssoc.basins.length + " حوض &nbsp;•&nbsp; مكتملة";
        return;
      }
      locPresident.disabled = false;
      locWrap.classList.remove("hidden");
      renderList(false);
    });
  }

  /* ---------- أحداث القائمة ---------- */
  function onListClick(e) {
    var btn = e.target.closest ? e.target.closest(".loc-gps") : null;
    if (!btn) return;
    var code = btn.getAttribute("data-code");
    if (!navigator.geolocation) {
      setMsg(locMsg, "الجهاز لا يدعم تحديد الموقع. الصق لينك الخريطة بدلًا منه.", "err");
      return;
    }
    var old = btn.textContent;
    btn.disabled = true;
    btn.textContent = "بيجيب الموقع…";
    navigator.geolocation.getCurrentPosition(function (pos) {
      var lat = pos.coords.latitude, lon = pos.coords.longitude;
      points[code] = { lat: lat, lon: lon, link: mapLink(lat, lon), fromGps: true, at: new Date().toISOString() };
      renderList(false);
      setMsg(locMsg, "تم تسجيل الموقع بدقة " + Math.round(pos.coords.accuracy || 0) + " متر.", "ok");
    }, function (err) {
      btn.disabled = false; btn.textContent = old;
      var m = err && err.code === 1
        ? "لازم تسمح للمتصفح بالوصول للموقع، أو الصق لينك الخريطة."
        : "مش قادر يجيب الموقع دلوقتي. الصق لينك الخريطة أو الإحداثيات.";
      setMsg(locMsg, m, "err");
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  }

  function onListInput(e) {
    var inp = e.target.closest ? e.target.closest(".loc-paste") : null;
    if (!inp) return;
    var code = inp.getAttribute("data-code");
    var txt = inp.value.trim();
    if (!txt) { delete points[code]; return; }
    var c = parseCoords(txt);
    if (c) {
      points[code] = { lat: c.lat, lon: c.lon, link: mapLink(c.lat, c.lon), fromGps: false, at: new Date().toISOString() };
    } else {
      delete points[code];
    }
  }
  function onListBlur(e) {
    var inp = e.target.closest ? e.target.closest(".loc-paste") : null;
    if (!inp) return;
    var code = inp.getAttribute("data-code");
    var txt = inp.value.trim();
    if (txt && !points[code]) {
      setMsg(locMsg, "مش قادر أقرا إحداثيات من ده. الصق لينك جوجل مابس أو اكتب «31.040522,31.533465».", "err");
    } else if (points[code]) {
      renderList(false);
    }
  }

  /* ---------- الحفظ ---------- */
  function save() {
    if (!currentAssoc) { setMsg(locMsg, "اختار الجمعية الأول.", "err"); return; }
    var president = (locPresident.value || "").trim();
    if (!president) { setMsg(locMsg, "اكتب اسم رئيس المكتب الزراعي.", "err"); locPresident.focus(); return; }
    var rows = [];
    currentAssoc.basins.forEach(function (b) {
      var p = points[b.code];
      if (p && p.lat != null) {
        rows.push({
          basin_code: b.code, basin_name: b.name,
          lat: p.lat, lon: p.lon, link: p.link || mapLink(p.lat, p.lon),
          from_gps: !!p.fromGps, at: p.at || new Date().toISOString()
        });
      }
    });
    if (!rows.length) { setMsg(locMsg, "سجّل موقع حوض واحد على الأقل.", "err"); return; }
    locSave.disabled = true;
    setMsg(locMsg, "بيحفظ…");
    fetch(SUPABASE_URL + "/rest/v1/" + TABLE + "?on_conflict=assoc_code", {
      method: "POST",
      headers: hdrs({ "Prefer": "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify([{
        assoc_code: currentAssoc.code,
        assoc_name: currentAssoc.name,
        president_name: president,
        locations: rows,
        filled_count: rows.length,
        reopened: false,
        updated_at: new Date().toISOString()
      }])
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + " " + t); });
    }).then(function () {
      setMsg(locMsg, "تم حفظ مواقع " + rows.length + " حوض.", "ok");
      return loadExisting(currentAssoc.code).then(function () { renderList(true); });
    }).catch(function (err) {
      setMsg(locMsg, "تعذّر الحفظ — " + (String(err.message || err).indexOf("404") > -1
        ? "جدول المواقع لسه ما اتعملش في Supabase." : "حاول تاني."), "err");
    }).finally(function () { locSave.disabled = false; });
  }

  window.BASIN_LOC.esc = esc;
  window.BASIN_LOC.fmtDate = fmtDate;
  window.BASIN_LOC.mapLink = mapLink;

  /* ---------- التشغيل ---------- */
  function init() {
    locSelect = $("loc-select");
    locSearch = $("loc-search");
    locPresident = $("loc-president");
    locList = $("loc-list");
    locWrap = $("loc-wrap");
    locLocked = $("loc-locked");
    locFilled = $("loc-filled");
    locUpdated = $("loc-updated");
    locMeta = $("loc-meta");
    locMsg = $("loc-msg");
    locSave = $("loc-save");
    if (!locSelect || !$("tab-locations")) return;

    fillSelect("");
    locSearch.addEventListener("input", function () { fillSelect(locSearch.value); });
    locSelect.addEventListener("change", onAssocChange);
    locList.addEventListener("click", onListClick);
    locList.addEventListener("input", onListInput);
    locList.addEventListener("blur", onListBlur, true);
    locSave.addEventListener("click", save);

    $("tab-locations").addEventListener("click", function () {
      if (window.__showView) window.__showView("locations");
      else {
        $("view-form").classList.add("hidden");
        $("view-admin").classList.add("hidden");
        $("view-locations").classList.remove("hidden");
        $("tab-form").classList.remove("active");
        $("tab-admin").classList.remove("active");
        $("tab-locations").classList.add("active");
      }
    });

  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
