/**
 * POST /api/admin-reopen — إعادة فتح إدخال جمعية (حذف إدخالها من Supabase).
 *
 * يستقبل { password, assoc_code } ويتحقق من كلمة السر (ADMIN_PASSWORD)
 * ثم يحذف الصف بمفتاح الخدمة SUPABASE_SERVICE_ROLE_KEY (يتجاوز RLS،
 * فلا حاجة لسياسة حذف عامة — المفتاح العام لا يستطيع الحذف أصلًا).
 * - أحد المفتاحين غير مظبوط → 503 (fail-closed).
 * - كلمة السر غلط → 401.
 * - أكثر من 10 محاولات غلط في الدقيقة من نفس الـ IP → 429.
 * - لا يوجد إدخال بهذا الكود → 404.
 */
const crypto = require("crypto");

const SUPABASE_URL = "https://zvwfxkniyfvzwpomhcow.supabase.co";
const TABLE = "basin_submissions";

const attempts = new Map(); // ip -> { count, resetAt }
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 60 * 1000;

function clientIp(req) {
  const fwd = req.headers["x-forwarded-for"] || "";
  return fwd.split(",")[0].trim() || req.socket?.remoteAddress || "unknown";
}

function tooMany(ip, now) {
  const rec = attempts.get(ip);
  if (!rec) return false;
  if (now >= rec.resetAt) {
    attempts.delete(ip);
    return false;
  }
  return rec.count >= MAX_ATTEMPTS;
}

function recordFailure(ip, now) {
  const rec = attempts.get(ip) || { count: 0, resetAt: now + WINDOW_MS };
  if (now >= rec.resetAt) {
    rec.count = 1;
    rec.resetAt = now + WINDOW_MS;
  } else {
    rec.count += 1;
  }
  attempts.set(ip, rec);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
  }

  const configuredPw = (process.env.ADMIN_PASSWORD || "").trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!configuredPw || !serviceKey) {
    return res.status(503).json({ error: "REOPEN_NOT_CONFIGURED" });
  }

  const ip = clientIp(req);
  const now = Date.now();
  if (tooMany(ip, now)) {
    return res.status(429).json({ error: "TOO_MANY_ATTEMPTS" });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (e) {
      body = {};
    }
  }
  const given = String((body && body.password) || "");
  const assocCode = String((body && body.assoc_code) || "").trim();

  const expected = Buffer.from(configuredPw);
  const actual = Buffer.from(given);
  const ok = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!ok) {
    recordFailure(ip, now);
    return res.status(401).json({ error: "UNAUTHORIZED" });
  }
  attempts.delete(ip);

  if (!assocCode || assocCode.length > 32 || /[^0-9A-Za-z_-]/.test(assocCode)) {
    return res.status(400).json({ error: "INVALID_ASSOC_CODE" });
  }

  try {
    const r = await fetch(
      SUPABASE_URL + "/rest/v1/" + TABLE + "?assoc_code=eq." + encodeURIComponent(assocCode),
      {
        method: "DELETE",
        headers: {
          apikey: serviceKey,
          Authorization: "Bearer " + serviceKey,
          Prefer: "return=representation",
        },
      }
    );
    if (!r.ok) {
      return res.status(502).json({ error: "SUPABASE_ERROR" });
    }
    const deleted = await r.json();
    if (!deleted || !deleted.length) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    return res.status(200).json({ ok: true, deleted: deleted.length });
  } catch (e) {
    return res.status(502).json({ error: "SUPABASE_ERROR" });
  }
};
