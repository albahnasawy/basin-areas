/**
 * POST /api/admin-auth — التحقق من كلمة سر الأدمن (server-side).
 *
 * كلمة السر تُقرأ من متغير البيئة ADMIN_PASSWORD في Vercel ولا توجد في الكود.
 * - غير مظبوطة → 503 (fail-closed: الأدمن يفضل مقفول).
 * - غلط → 401.
 * - أكثر من 10 محاولات غلط في الدقيقة من نفس الـ IP → 429.
 * المقارنة timingSafeEqual حتى لا يتسرب طول كلمة السر من زمن الرد.
 * هذه الدالة تقفل واجهة الأدمن فقط؛ قراءة البيانات نفسها تتم من Supabase
 * بالمفتاح العام (كما كان متفقًا عليه)، فالقفل يمنع الوصول العادي من اللينك،
 * أما القفل الكامل فيحتاج تضييق RLS + مفتاح خدمة — خطوة لاحقة إن طلبها أحمد.
 */
const crypto = require("crypto");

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

  const configured = (process.env.ADMIN_PASSWORD || "").trim();
  if (!configured) {
    return res.status(503).json({ error: "ADMIN_PASSWORD_NOT_CONFIGURED" });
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

  const expected = Buffer.from(configured);
  const actual = Buffer.from(given);
  const ok = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

  if (!ok) {
    recordFailure(ip, now);
    return res.status(401).json({ error: "UNAUTHORIZED" });
  }

  attempts.delete(ip);
  return res.status(200).json({ ok: true });
};
