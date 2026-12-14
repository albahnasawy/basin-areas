/* =======================================================================
   مواقع الأحواض — صفحة الإدارة وتصدير الإكسيل.
   ملف مستقل، بيعتمد على window.BASIN_LOC اللي بيعمله locations.js.
   لا يلمس أي حاجة تخص المساحات.
   ======================================================================= */
(function () {
  "use strict";
  var L = window.BASIN_LOC;
  if (!L) return;
  var $ = function (id) { return document.getElementById(id); };
  var ASSOCIATIONS = L.ASSOCIATIONS, byCode = L.byCode;
  var esc = L.esc, fmtDate = L.fmtDate, mapLink = L.mapLink;
  var SUPABASE_URL = L.SUPABASE_URL, TABLE = L.TABLE, hdrs = L.hdrs;

  function setMsg(el, text, kind) {
    if (!el) return;
    el.textContent = text || "";
    el.className = "save-msg" + (kind ? " " + kind : "");
  }

  /* ---------- صفحة الإدارة: من أدخل ومن لم يدخل ---------- */
  var adminRows = null;
  function loadAdminLocations() {
    setMsg($("loc-admin-msg"), "بيحدّث…");
    return fetch(SUPABASE_URL + "/rest/v1/" + TABLE + "?select=*&order=updated_at.desc", { headers: hdrs() })
      .then(function (r) { return r.json(); })
      .then(function (rows) {
        adminRows = Array.isArray(rows) ? rows : [];
        renderAdminLocations();
        setMsg($("loc-admin-msg"), "");
      }).catch(function () {
        adminRows = [];
        renderAdminLocations();
        setMsg($("loc-admin-msg"), "تعذّر تحميل بيانات المواقع.", "err");
      });
  }
  function renderAdminLocations() {
    var rows = adminRows || [];
    var map = {};
    rows.forEach(function (r) { map[r.assoc_code] = r; });
    var done = ASSOCIATIONS.filter(function (a) { return map[a.code]; });
    var pending = ASSOCIATIONS.filter(function (a) { return !map[a.code]; });
    var pts = rows.reduce(function (n, r) { return n + (r.filled_count || 0); }, 0);
    $("loc-stat-done").textContent = done.length;
    $("loc-stat-pending").textContent = pending.length;
    $("loc-stat-points").textContent = pts;

    var html = '<h3 class="section-title" style="margin-top:16px">أدخلت مواقعها <span class="count-badge">' + done.length + "</span></h3>";
    if (!done.length) html += '<p class="meta">لا توجد جمعية أدخلت مواقعها بعد.</p>';
    done.forEach(function (a) {
      var r = map[a.code];
      html += '<div class="card" style="padding:12px;margin-bottom:8px">' +
        "<strong>" + esc(a.name) + "</strong>" +
        '<p class="meta" style="margin:4px 0 0">' + esc(r.president_name || "—") +
        " · " + (r.filled_count || 0) + " من " + a.basins.length + " حوض · " + fmtDate(r.updated_at) + "</p></div>";
    });
    html += '<h3 class="section-title" style="margin-top:16px">لم تدخل بعد <span class="count-badge">' + pending.length + "</span></h3>";
    if (!pending.length) html += '<p class="meta">كل الجمعيات أدخلت مواقعها.</p>';
    pending.forEach(function (a) {
      html += '<div class="card" style="padding:10px;margin-bottom:6px"><span>' + esc(a.name) +
        '</span> <span class="meta">· ' + a.basins.length + " حوض</span></div>";
    });
    $("loc-admin-list").innerHTML = html;
  }

  /* ---------- كاتب إكسيل صغير (بدون أي مكتبة خارجية) ---------- */
  var CRC_T = (function () {
    var t = new Array(256), c, n, k;
    for (n = 0; n < 256; n++) { c = n; for (k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(u8) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function utf8(s) {
    if (window.TextEncoder) return new TextEncoder().encode(s);
    var b = unescape(encodeURIComponent(s)), u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }
  function zipStore(entries) {
    // entries: [{name, data:Uint8Array}] — بلا ضغط (store)
    var parts = [], central = [], offset = 0;
    entries.forEach(function (e) {
      var nameU8 = utf8(e.name), crc = crc32(e.data), size = e.data.length;
      var lh = new Uint8Array(30 + nameU8.length), dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true);
      dv.setUint16(8, 0, true); dv.setUint16(10, 0, true); dv.setUint16(12, 0, true);
      dv.setUint32(14, crc, true); dv.setUint32(18, size, true); dv.setUint32(22, size, true);
      dv.setUint16(26, nameU8.length, true); dv.setUint16(28, 0, true);
      lh.set(nameU8, 30);
      parts.push(lh, e.data);
      var cd = new Uint8Array(46 + nameU8.length), dv2 = new DataView(cd.buffer);
      dv2.setUint32(0, 0x02014b50, true); dv2.setUint16(4, 20, true); dv2.setUint16(6, 20, true);
      dv2.setUint16(8, 0x0800, true); dv2.setUint16(10, 0, true); dv2.setUint16(12, 0, true);
      dv2.setUint32(16, crc, true); dv2.setUint32(20, size, true); dv2.setUint32(24, size, true);
      dv2.setUint16(28, nameU8.length, true); dv2.setUint16(30, 0, true); dv2.setUint16(32, 0, true);
      dv2.setUint16(34, 0, true); dv2.setUint16(36, 0, true); dv2.setUint32(38, 0, true);
      dv2.setUint32(42, offset, true);
      cd.set(nameU8, 46);
      central.push(cd);
      offset += lh.length + size;
    });
    var cdSize = central.reduce(function (n, c) { return n + c.length; }, 0);
    var eocd = new Uint8Array(22), dv3 = new DataView(eocd.buffer);
    dv3.setUint32(0, 0x06054b50, true);
    dv3.setUint16(8, entries.length, true); dv3.setUint16(10, entries.length, true);
    dv3.setUint32(12, cdSize, true); dv3.setUint32(16, offset, true);
    var all = parts.concat(central, [eocd]);
    var total = all.reduce(function (n, p) { return n + p.length; }, 0);
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }
  function colName(i) {
    var s = "";
    i = i + 1;
    while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }
  function xmlEsc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function makeXlsx(aoa, widths) {
    var rowsXml = aoa.map(function (row, r) {
      var cells = row.map(function (v, c) {
        var ref = colName(c) + (r + 1);
        if (typeof v === "number" && isFinite(v)) return '<c r="' + ref + '"><v>' + v + "</v></c>";
        return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + "</t></is></c>";
      }).join("");
      return '<row r="' + (r + 1) + '">' + cells + "</row>";
    }).join("");
    var cols = (widths || []).map(function (w, i) {
      return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
    }).join("");
    var sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView rightToLeft="1" tabSelected="1" workbookViewId="0">' +
      '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<cols>' + cols + '</cols><sheetData>' + rowsXml + '</sheetData></worksheet>';
    var files = [
      { name: "[Content_Types].xml", data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '</Types>') },
      { name: "_rels/.rels", data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>') },
      { name: "xl/workbook.xml", data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="' + xmlEsc("مواقع الأحواض") + '" sheetId="1" r:id="rId1"/></sheets></workbook>') },
      { name: "xl/_rels/workbook.xml.rels", data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>') },
      { name: "xl/worksheets/sheet1.xml", data: utf8(sheet) }
    ];
    return zipStore(files);
  }

  /* ---------- تصدير إكسيل المواقع (ملف منفصل تمامًا عن المساحات) ---------- */
  function exportXlsx() {
    var rows = adminRows;
    if (!rows || !rows.length) { setMsg($("loc-admin-msg"), "مفيش بيانات مواقع تتصدّر.", "err"); return; }
    var aoa = [["م", "كود الجمعية", "اسم الجمعية", "اسم الحوض", "كود الحوض", "خط العرض", "خط الطول", "لينك الموقع", "رئيس المكتب", "تاريخ الإدخال"]];
    var n = 0;
    rows.forEach(function (r) {
      var assoc = byCode[r.assoc_code];
      var assocName = (assoc && assoc.name) || r.assoc_name || "";
      (r.locations || []).forEach(function (p) {
        n++;
        aoa.push([n, r.assoc_code, assocName, p.basin_name || "", p.basin_code || "",
          p.lat, p.lon, p.link || mapLink(p.lat, p.lon), r.president_name || "", fmtDate(p.at || r.updated_at)]);
      });
    });
    try {
      var bytes = makeXlsx(aoa, [6, 12, 24, 22, 22, 13, 13, 42, 20, 22]);
      var blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = "مواقع أحواض الجمعيات.xlsx";
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
      setMsg($("loc-admin-msg"), "تم تنزيل الملف — " + n + " حوض.", "ok");
    } catch (e) {
      setMsg($("loc-admin-msg"), "تعذّر تكوين الملف — حاول تاني.", "err");
    }
  }

  /* ---------- التشغيل ---------- */
  function init() {
    var btnR = $("loc-refresh"), btnE = $("loc-export"), content = $("admin-content");
    if (!btnR || !btnE) return;
    btnR.addEventListener("click", loadAdminLocations);
    btnE.addEventListener("click", exportXlsx);
    if (content && window.MutationObserver) {
      var wasOpen = !content.classList.contains("hidden");
      new MutationObserver(function () {
        var open = !content.classList.contains("hidden");
        if (open && !wasOpen) loadAdminLocations();
        wasOpen = open;
      }).observe(content, { attributes: true, attributeFilter: ["class"] });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
