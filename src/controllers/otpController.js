const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const pool = require("../../db");
const { sendTelegramOtp } = require("../services/telegramOtpService");

const OTP_TTL_MINUTES = 5;

function generateOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(code) {
  const secret = process.env.JWT_SECRET || "";
  return crypto.createHmac("sha256", secret).update(String(code)).digest("hex");
}

async function writeAudit(actorUserId, action, details = {}) {
  try {
    await pool.query(
      "INSERT INTO audit_logs (actor_user_id, action, details) VALUES ($1, $2, $3::jsonb)",
      [actorUserId, action, JSON.stringify(details)]
    );
  } catch (e) {
    console.error("audit log warning:", e.message);
  }
}

exports.sendOtp = async (req, res) => {
  try {
    const identifier = String(req.body.email || req.body.phone || req.body.identifier || "").trim();
    const purpose = req.body.purpose === "reset_password" ? "reset_password" : "login";

    if (!identifier) {
      return res.status(400).json({ error: "email or phone is required" });
    }

    const { rows } = await pool.query(
      `SELECT id, telegram_chat_id, role
       FROM users
       WHERE LOWER(email) = LOWER($1) OR phone = $1
       LIMIT 1`,
      [identifier]
    );

    const user = rows[0];
    const chatId = req.body.telegram_chat_id || (user && user.telegram_chat_id);

    if (!user || !chatId) {
      return res.status(400).json({
        error: "User not found or Telegram chat is not linked yet",
      });
    }

    const code = generateOtpCode();
    const codeHash = hashOtp(code);
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

    await pool.query(
      `UPDATE otp_codes
       SET consumed_at = NOW()
       WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL`,
      [String(chatId), purpose]
    );

    await pool.query(
      `INSERT INTO otp_codes (user_id, channel, destination, purpose, code_hash, expires_at)
       VALUES ($1, 'telegram', $2, $3, $4, $5)`,
      [user.id, String(chatId), purpose, codeHash, expiresAt]
    );

    await sendTelegramOtp({
      chatId,
      code,
      purpose,
      expiresMinutes: OTP_TTL_MINUTES,
    });

    if (req.body.telegram_chat_id && !user.telegram_chat_id) {
      await pool.query(
        "UPDATE users SET telegram_chat_id = $1 WHERE id = $2",
        [String(chatId), user.id]
      );
    }

    await writeAudit(user.id, "OTP_SENT", { channel: "telegram", purpose });
    return res.json({ message: "OTP sent via Telegram", expiresInMinutes: OTP_TTL_MINUTES });
  } catch (error) {
    console.error("sendOtp error:", error);
    return res.status(500).json({ error: "Failed to send OTP" });
  }
};

exports.verifyOtp = async (req, res) => {
  try {
    const identifier = String(req.body.email || req.body.phone || req.body.identifier || "").trim();
    const code = String(req.body.code || "").trim();
    const purpose = req.body.purpose === "reset_password" ? "reset_password" : "login";

    if (!identifier || !code) {
      return res.status(400).json({ error: "identifier and code are required" });
    }

    const { rows: users } = await pool.query(
      `SELECT id, full_name, phone, email, role, telegram_chat_id, created_at
       FROM users
       WHERE LOWER(email) = LOWER($1) OR phone = $1
       LIMIT 1`,
      [identifier]
    );

    const user = users[0];
    if (!user) {
      return res.status(401).json({ error: "Invalid OTP or user" });
    }

    const { rows: otps } = await pool.query(
      `SELECT id, code_hash, attempts, max_attempts, expires_at
       FROM otp_codes
       WHERE user_id = $1 AND purpose = $2 AND consumed_at IS NULL
       ORDER BY id DESC
       LIMIT 1`,
      [user.id, purpose]
    );

    const record = otps[0];
    if (!record) {
      return res.status(400).json({ error: "No active OTP found" });
    }

    if (new Date(record.expires_at) < new Date()) {
      return res.status(400).json({ error: "OTP has expired" });
    }

    if (record.attempts >= record.max_attempts) {
      return res.status(429).json({ error: "Too many OTP attempts" });
    }

    const incomingHash = hashOtp(code);
    const valid = crypto.timingSafeEqual(
      Buffer.from(incomingHash, "hex"),
      Buffer.from(record.code_hash, "hex")
    );

    if (!valid) {
      await pool.query(
        "UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1",
        [record.id]
      );
      await writeAudit(user.id, "OTP_FAILED", { purpose });
      return res.status(401).json({ error: "Invalid OTP code" });
    }

    await pool.query(
      "UPDATE otp_codes SET consumed_at = NOW() WHERE id = $1",
      [record.id]
    );

    await writeAudit(user.id, "OTP_VERIFIED", { channel: "telegram", purpose });

    if (!process.env.JWT_SECRET) {
      return res.status(500).json({ error: "JWT_SECRET is not configured" });
    }

    const token = jwt.sign(
      { sub: user.id, role: user.role, otpVerified: true },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || "12h" }
    );

    return res.json({ verified: true, token, user });
  } catch (error) {
    console.error("verifyOtp error:", error);
    return res.status(500).json({ error: "Failed to verify OTP" });
  }
};
