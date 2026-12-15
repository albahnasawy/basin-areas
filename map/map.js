/* =======================================================================
   خريطة الأحواض — صفحة مستقلة تمامًا.
   تقرأ مواقع الأحواض من نفس جدول basin_locations في Supabase،
   فبتتحدّث لوحدها كل ما تُسجَّل أحواض جديدة. لا تلمس أي جزء من التطبيق.
   ======================================================================= */
(function () {
  "use strict";

  var SUPABASE_URL = "https://zvwfxkniyfvzwpomhcow.supabase.co";
  var SUPABASE_KEY = "sb_publishable_HfRZdE830-8ezv4B2rqmmw_1_kzh7yc";
  var TABLE = "basin_locations";
  var COLUMNS = "assoc_code,assoc_name,president_name,locations,filled_count,updated_at";

  var $ = function (id) { return document.getElementById(id); };

  var map, legendEl, resultsEl, statsEl, loaderEl, qEl, sheetEl;
  var assocColor = {};     // assoc_code -> لون
  var assocPoints = {};    // assoc_code -> [ {lat,lon,basinName,basinCode,assocName,assocCode} ]
  var markers = [];        // كل الدوائر على الخريطة
  var allPoints = [];

  /* ---------- أدوات ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function escXml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c];
    });
  }
  function normAr(s) {
    return String(s || "").replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();
  }
  function mapLink(lat, lon) {
    return "https://maps.google.com/?q=" + lat.toFixed(6) + "," + lon.toFixed(6);
  }
  function fmt(n) { return String(n); }

  /* لون مختلف لكل جمعية — توزيع دائري على درجات اللون */
  function colorFor(i) {
    var hue = Math.round((i * 137.508) % 360);
    var light = [42, 54, 36, 48][i % 4];
    var sat = [74, 86][Math.floor(i / 4) % 2];
    return "hsl(" + hue + "," + sat + "%," + light + "%)";
  }

  function setLoader(text, isErr) {
    if (!loaderEl) return;
    if (!text) { loaderEl.classList.add("hidden"); return; }
    loaderEl.classList.remove("hidden");
    loaderEl.classList.toggle("err", !!isErr);
    loaderEl.textContent = text;
  }

  /* ---------- قراءة البيانات ---------- */
  function fetchRows() {
    var url = SUPABASE_URL + "/rest/v1/" + TABLE + "?select=" + COLUMNS + "&order=assoc_name.asc";
    return fetch(url, {
      headers: {
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SUPABASE_KEY,
        "Accept": "application/json"
      }
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function buildPoints(rows) {
    var byCode = {};
    var list = [];
    (rows || []).forEach(function (row) {
      var code = String(row.assoc_code || "");
      var name = row.assoc_name || code;
      if (!byCode[code]) byCode[code] = { code: code, name: name, points: [] };
      (row.locations || []).forEach(function (p) {
        var lat = parseFloat(p.lat), lon = parseFloat(p.lon);
        if (isNaN(lat) || isNaN(lon)) return;
        if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
        var pt = {
          lat: lat,
          lon: lon,
          basinName: p.basin_name || p.src_name || "حوض",
          basinCode: p.basin_code || "",
          assocCode: code,
          assocName: name,
          at: p.at || ""
        };
        byCode[code].points.push(pt);
        list.push(pt);
      });
    });

    var assocs = Object.keys(byCode).map(function (k) { return byCode[k]; })
      .filter(function (a) { return a.points.length > 0; })
      .sort(function (a, b) { return a.name.localeCompare(b.name, "ar"); });

    assocs.forEach(function (a, i) { assocColor[a.code] = colorFor(i); });
    assocPoints = {};
    assocs.forEach(function (a) { assocPoints[a.code] = a.points; });

    return { assocs: assocs, points: list };
  }

  /* ---------- رسم الخريطة ---------- */
  function popupHtml(pt) {
    return '<span class="pop-basin">' + esc(pt.basinName) + "</span>" +
      '<span class="pop-assoc">' + esc(pt.assocName) + "</span>" +
      '<div class="pop-coords">' + pt.lat.toFixed(6) + ", " + pt.lon.toFixed(6) + "</div>" +
      '<a class="pop-link" href="' + mapLink(pt.lat, pt.lon) + '" target="_blank" rel="noopener">افتح في جوجل مابس</a>';
  }

  function radiusForZoom(z) {
    if (z <= 11) return 4.5;
    if (z <= 13) return 6;
    if (z <= 14) return 7.5;
    return 9;
  }
  function weightForZoom(z) {
    if (z <= 11) return 1;
    if (z <= 13) return 1.5;
    return 2;
  }

  function drawMarkers(points) {
    markers.forEach(function (m) { map.removeLayer(m); });
    markers = [];
    var z = map.getZoom();
    points.forEach(function (pt) {
      var color = assocColor[pt.assocCode] || "#177245";
      var m = L.circleMarker([pt.lat, pt.lon], {
        radius: radiusForZoom(z),
        color: "#ffffff",
        weight: weightForZoom(z),
        opacity: 1,
        fillColor: color,
        fillOpacity: 0.9
      });
      m.bindPopup(popupHtml(pt), { maxWidth: 260, autoPanPadding: [24, 24] });
      m._pt = pt;
      m.addTo(map);
      markers.push(m);
    });
  }

  /* كل ما نقرّب، الدواير تكبر شوية عشان تبقى سهلة للضغط على الموبايل */
  function applyZoomStyle() {
    var z = map.getZoom();
    var r = radiusForZoom(z), w = weightForZoom(z);
    markers.forEach(function (m) { m.setRadius(r); m.setStyle({ weight: w }); });
  }

  function fitAll() {
    if (!allPoints.length) return;
    var b = L.latLngBounds(allPoints.map(function (p) { return [p.lat, p.lon]; }));
    // على الشاشة الكبيرة اللوحة واقفة على الشمال، فنسيب لها مساحة
    if (window.matchMedia("(min-width:900px)").matches) {
      map.fitBounds(b, { paddingTopLeft: [400, 20], paddingBottomRight: [20, 20] });
    } else {
      map.fitBounds(b, { padding: [30, 30] });
    }
  }

  /* لينك مباشر لمنطقة معينة: /map/#map=31.0405,31.4460,15 */
  function applyHashView() {
    var m = String(location.hash || "").match(/map=(-?\d+\.?\d*),(-?\d+\.?\d*),(\d+)/);
    if (!m) return false;
    var lat = parseFloat(m[1]), lon = parseFloat(m[2]), z = parseInt(m[3], 10);
    if (isNaN(lat) || isNaN(lon) || isNaN(z)) return false;
    map.setView([lat, lon], Math.max(3, Math.min(19, z)));
    return true;
  }

  /* ---------- لوحة الجمعيات ---------- */
  function renderLegend(assocs) {
    var html = "";
    assocs.forEach(function (a) {
      html += '<button type="button" class="leg-item" data-code="' + esc(a.code) + '">' +
        '<span class="dot" style="background:' + assocColor[a.code] + '"></span>' +
        '<span class="leg-name">' + esc(a.name) + "</span>" +
        '<span class="leg-count">' + a.points.length + "</span>" +
        "</button>";
    });
    legendEl.innerHTML = html;
    $("assoc-count").textContent = "(" + assocs.length + ")";
  }

  function zoomAssoc(code) {
    var pts = assocPoints[code];
    if (!pts || !pts.length) return;
    var b = L.latLngBounds(pts.map(function (p) { return [p.lat, p.lon]; }));
    map.fitBounds(b, { padding: [40, 40], maxZoom: 16 });
    closeSheetOnMobile();
  }

  /* ---------- البحث ---------- */
  function runSearch(raw) {
    var q = normAr(raw);
    if (!q) {
      resultsEl.hidden = true;
      resultsEl.innerHTML = "";
      legendEl.hidden = false;
      return;
    }
    legendEl.hidden = true;
    var hits = [];
    var byAssoc = {};
    Object.keys(assocPoints).forEach(function (code) {
      var pts = assocPoints[code];
      pts.forEach(function (p) {
        var nameHit = normAr(p.basinName).indexOf(q) !== -1;
        var assocHit = normAr(p.assocName).indexOf(q) !== -1;
        if (!nameHit && !assocHit) return;
        // لو البحث باسم الجمعية، نعرض الحوض مرة واحدة لكل جمعية بحد أقصى
        if (assocHit && !nameHit) {
          if (byAssoc[code]) return;
          byAssoc[code] = true;
        }
        hits.push({ pt: p, assocHit: assocHit && !nameHit });
      });
    });

    if (!hits.length) {
      resultsEl.innerHTML = '<p class="empty">مفيش نتائج بـ«' + esc(raw) + '».</p>';
      resultsEl.hidden = false;
      return;
    }
    var html = "";
    hits.slice(0, 40).forEach(function (h, i) {
      html += '<button type="button" class="res-item" data-i="' + i + '">' +
        '<span class="r-basin">' + esc(h.pt.basinName) + "</span>" +
        '<span class="r-assoc">' + esc(h.pt.assocName) +
        (h.assocHit ? " — اعرض الجمعية كلها" : "") + "</span>" +
        "</button>";
    });
    resultsEl.innerHTML = html;
    resultsEl.hidden = false;
    resultsEl._hits = hits;
  }

  function goToHit(i) {
    var hits = resultsEl._hits || [];
    var h = hits[i];
    if (!h) return;
    if (h.assocHit) {
      zoomAssoc(h.pt.assocCode);
    } else {
      map.setView([h.pt.lat, h.pt.lon], 17, { animate: true });
      var found = null;
      markers.forEach(function (m) {
        if (!found && m._pt && m._pt.basinCode === h.pt.basinCode && m._pt.assocCode === h.pt.assocCode) found = m;
      });
      if (found) {
        found.setStyle({ weight: 3, color: "#14352a" });
        found.openPopup();
      }
    }
    closeSheetOnMobile();
  }

  /* ---------- KML ---------- */
  function buildKml() {
    var stamp = new Date().toISOString().slice(0, 10);
    var out = [];
    out.push('<?xml version="1.0" encoding="UTF-8"?>');
    out.push('<kml xmlns="http://www.opengis.net/kml/2.2">');
    out.push("<Document>");
    out.push("<name>أحواض الجمعيات الزراعية — الإدارة الزراعية بالمنصورة</name>");
    out.push("<description>مواقع " + allPoints.length + " حوض في " + Object.keys(assocPoints).length + " جمعية — " + stamp + "</description>");

    var codes = Object.keys(assocPoints);
    codes.forEach(function (code, i) {
      var rgb = hslToRgbHex(assocColor[code]);
      out.push('<Style id="a' + i + '"><IconStyle><color>' + rgb.kml + "</color>" +
        '<scale>0.8</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>' +
        '<LabelStyle><scale>0</scale></LabelStyle></Style>');
    });

    codes.forEach(function (code, i) {
      var pts = assocPoints[code];
      var name = pts[0].assocName;
      out.push("<Folder><name>" + escXml(name) + "</name>");
      pts.forEach(function (p) {
        var desc = escXml(p.basinName + " — " + name) +
          "<br/>" + p.lat.toFixed(6) + ", " + p.lon.toFixed(6) +
          '<br/><a href="' + mapLink(p.lat, p.lon) + '">افتح في جوجل مابس</a>';
        out.push("<Placemark><name>" + escXml(p.basinName + " — " + name) + "</name>" +
          "<description><![CDATA[" + desc.replace(/]]>/g, "]]&gt;") + "]]></description>" +
          '<styleUrl>#a' + i + "</styleUrl>" +
          "<Point><coordinates>" + p.lon.toFixed(6) + "," + p.lat.toFixed(6) + ",0</coordinates></Point>" +
          "</Placemark>");
      });
      out.push("</Folder>");
    });

    out.push("</Document></kml>");
    return out.join("\n");
  }

  /* hsl(x,72%,y%) -> hex + لون KML بصيغة aabbggrr */
  function hslToRgbHex(hsl) {
    var m = String(hsl).match(/hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)/);
    if (!m) return { hex: "#177245", kml: "ff457217" };
    var h = parseInt(m[1], 10) / 360, s = parseInt(m[2], 10) / 100, l = parseInt(m[3], 10) / 100;
    var r, g, b;
    if (s === 0) { r = g = b = l; }
    else {
      var hue2rgb = function (p, q, t) {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      var p = 2 * l - q;
      r = hue2rgb(p, q, h + 1 / 3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1 / 3);
    }
    var hex2 = function (v) {
      var s2 = Math.round(v * 255).toString(16);
      return s2.length === 1 ? "0" + s2 : s2;
    };
    var R = hex2(r), G = hex2(g), B = hex2(b);
    return { hex: "#" + R + G + B, kml: "ff" + B + G + R };
  }

  function downloadKml() {
    try {
      var kml = buildKml();
      var blob = new Blob([kml], { type: "application/vnd.google-earth.kml+xml" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "basin-locations-" + new Date().toISOString().slice(0, 10) + ".kml";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    } catch (e) {
      setLoader("تعذّر تجهيز ملف KML.", true);
    }
  }

  /* ---------- اللوحة على الموبايل ---------- */
  function closeSheetOnMobile() {
    if (window.matchMedia("(max-width:899px)").matches) {
      sheetEl.classList.remove("open");
      $("sheet-toggle").setAttribute("aria-expanded", "false");
    }
  }

  /* ---------- التشغيل ---------- */
  function init() {
    legendEl = $("legend");
    resultsEl = $("results");
    statsEl = $("stats");
    loaderEl = $("loader");
    qEl = $("q");
    sheetEl = $("sheet");

    map = L.map("map", { zoomControl: true }).setView([31.04, 31.45], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);

    map.on("zoomend", applyZoomStyle);

    $("sheet-toggle").addEventListener("click", function () {
      var open = sheetEl.classList.toggle("open");
      this.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) setTimeout(function () { map.invalidateSize(); }, 200);
    });

    legendEl.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest(".leg-item") : null;
      if (!btn) return;
      zoomAssoc(btn.getAttribute("data-code"));
    });

    resultsEl.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest(".res-item") : null;
      if (!btn) return;
      goToHit(parseInt(btn.getAttribute("data-i"), 10));
    });

    qEl.addEventListener("input", function () { runSearch(qEl.value); });
    $("kml-btn").addEventListener("click", downloadKml);
    $("fit-btn").addEventListener("click", function () { fitAll(); closeSheetOnMobile(); });

    fetchRows().then(function (rows) {
      var built = buildPoints(rows);
      allPoints = built.points;
      if (!allPoints.length) {
        setLoader("مفيش مواقع مسجلة لحد الآن.", true);
        statsEl.textContent = "مفيش مواقع مسجلة";
        return;
      }
      drawMarkers(allPoints);
      renderLegend(built.assocs);
      if (!applyHashView()) fitAll();
      statsEl.textContent = fmt(built.assocs.length) + " جمعية · " + fmt(allPoints.length) + " حوض";
      setLoader("");
      setTimeout(function () { map.invalidateSize(); }, 300);
    }).catch(function (err) {
      setLoader("تعذّر تحميل المواقع — " + String(err.message || err), true);
      statsEl.textContent = "تعذّر تحميل المواقع";
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
