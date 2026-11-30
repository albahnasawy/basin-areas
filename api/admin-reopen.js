/**
 * POST /api/admin-reopen — إعادة فتح إدخال جمعية للتعديل.
 *
 * يستقبل { password, assoc_code } ويتحقق من كلمة السر (ADMIN_PASSWORD)
 * ثم ينادي دالة قاعدة البيانات reopen_association (انظر supabase-reopen.sql)
 * بالمفتاح العام — الدالة ترفع علم reopened فقط، ولا تحذف أي بيانات،
 * ولا تلمس أي جدول غير basin_submissions.
 * لا يحتاج مفتاح خدمة إطلاقًا.
 * - كلمة السر غير مظبوطة في Vercel → 503 (fail-closed).
 * - كلمة السر غلط → 401.
 * - أكثر من 10 محاولات غلط في الدقيقة من نفس الـ IP → 429.
 * - دالة قاعدة البيانات لسه ما اتنفذتش (ملف SQL ما اتشغّلش) → 502 RPC_NOT_FOUND.
 * - لا يوجد إدخال بهذا الكود → 404.
 */
const crypto = require("crypto");

const SUPABASE_URL = "https://zvwfxkniyfvzwpomhcow.supabase.co";
// المفتاح العام — علني بالتصميم، موجود في كود المتصفح أيضًا.
const PUBLISHABLE_KEY = "sb_publishable_HfRZdE830-8ezv4B2rqmmw_1_kzh7yc";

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
  if (!configuredPw) {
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
    const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/reopen_association", {
      method: "POST",
      headers: {
        apikey: PUBLISHABLE_KEY,
        Authorization: "Bearer " + PUBLISHABLE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_assoc_code: assocCode }),
    });
    if (r.status === 404) {
      // الدالة غير موجودة — ملف supabase-reopen.sql لسه ما اتشغّلش.
      return res.status(502).json({ error: "RPC_NOT_FOUND" });
    }
    if (!r.ok) {
      return res.status(502).json({ error: "SUPABASE_ERROR" });
    }
    const n = await r.json();
    if (!n) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    return res.status(200).json({ ok: true, reopened: n });
  } catch (e) {
    return res.status(502).json({ error: "SUPABASE_ERROR" });
  }
};
