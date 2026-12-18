const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const pool = require("../../db");

function signToken(user) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not configured");
  }
  return jwt.sign(
    { sub: user.id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

exports.register = async (req, res) => {
  try {
    const fullName = String(req.body.fullName || req.body.full_name || "").trim();
    const phone = req.body.phone ? String(req.body.phone).trim() : null;
    const email = req.body.email ? String(req.body.email).trim().toLowerCase() : null;
    const password = String(req.body.password || "");

    if (!fullName || (!phone && !email) || password.length < 6) {
      return res.status(400).json({ error: "fullName, phone/email, and password (min 6 chars) are required" });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const { rows } = await pool.query(
      `INSERT INTO users (full_name, phone, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'customer')
       RETURNING id, full_name, phone, email, role, created_at`,
      [fullName, phone, email, passwordHash]
    );

    const user = rows[0];
    await pool.query(
      "INSERT INTO audit_logs (actor_user_id, action, details) VALUES ($1, $2, $3::jsonb)",
      [user.id, "USER_REGISTERED", JSON.stringify({ role: user.role })]
    );

    const token = signToken(user);
    return res.status(201).json({ token, user });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Phone or email already exists" });
    }
    console.error("register error:", error);
    return res.status(500).json({ error: "Failed to register user" });
  }
};

exports.login = async (req, res) => {
  try {
    const identifier = String(req.body.email || req.body.phone || req.body.identifier || "").trim();
    const password = String(req.body.password || "");

    if (!identifier || !password) {
      return res.status(400).json({ error: "Email/phone and password are required" });
    }

    const { rows } = await pool.query(
      `SELECT id, full_name, phone, email, password_hash, role, created_at
       FROM users
       WHERE LOWER(email) = LOWER($1) OR phone = $1
       LIMIT 1`,
      [identifier]
    );

    const user = rows[0];
    if (!user) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      await pool.query(
        "INSERT INTO audit_logs (actor_user_id, action, details) VALUES ($1, $2, $3::jsonb)",
        [user.id, "LOGIN_FAILED", JSON.stringify({ identifier })]
      );
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const safeUser = {
      id: user.id,
      full_name: user.full_name,
      phone: user.phone,
      email: user.email,
      role: user.role,
      created_at: user.created_at,
    };

    await pool.query(
      "INSERT INTO audit_logs (actor_user_id, action, details) VALUES ($1, $2, $3::jsonb)",
      [user.id, "LOGIN_SUCCESS", JSON.stringify({ role: user.role })]
    );

    const token = signToken(safeUser);
    return res.json({ token, user: safeUser });
  } catch (error) {
    console.error("login error:", error);
    return res.status(500).json({ error: "Failed to login" });
  }
};

exports.changePassword = async (req, res) => {
  try {
    const userId = req.user && req.user.id;
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");

    if (!userId || !currentPassword || newPassword.length < 6) {
      return res.status(400).json({ error: "currentPassword and newPassword (min 6 chars) are required" });
    }

    const { rows } = await pool.query(
      "SELECT id, password_hash FROM users WHERE id = $1",
      [userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: "User not found" });
    }

    const valid = await bcrypt.compare(currentPassword, rows[0].password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await pool.query(
      "UPDATE users SET password_hash = $1 WHERE id = $2",
      [newHash, userId]
    );

    await pool.query(
      "INSERT INTO audit_logs (actor_user_id, action, details) VALUES ($1, $2, $3::jsonb)",
      [userId, "PASSWORD_CHANGED", JSON.stringify({})]
    );

    return res.json({ message: "Password updated successfully" });
  } catch (error) {
    console.error("changePassword error:", error);
    return res.status(500).json({ error: "Failed to change password" });
  }
};
