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
    { expiresIn: process.env.JWT_EXPIRES_IN || "12h" }
  );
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

exports.register = async (req, res) => {
  const client = await pool.connect();
  try {
    const fullName = String(req.body.fullName || req.body.full_name || "").trim();
    const phone = req.body.phone ? String(req.body.phone).trim() : null;
    const email = req.body.email ? String(req.body.email).trim().toLowerCase() : null;
    const password = String(req.body.password || "");
    const requestedRole = req.body.role === "driver" ? "driver" : "customer";
    const licenseNumber = String(req.body.license_number || req.body.licenseNumber || "").trim();
    const licenseClass = String(req.body.license_class || req.body.licenseClass || "").trim() || null;

    if (!fullName || (!phone && !email) || password.length < 8) {
      return res.status(400).json({
        error: "fullName, phone/email, and password (min 8 chars) are required",
      });
    }

    if (requestedRole === "driver" && !licenseNumber) {
      return res.status(400).json({
        error: "Driver license_number is required for driver registration",
      });
    }

    await client.query("BEGIN");
    const passwordHash = await bcrypt.hash(password, 12);

    const { rows } = await client.query(
      `INSERT INTO users (full_name, phone, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, full_name, phone, email, role, created_at`,
      [fullName, phone, email, passwordHash, requestedRole]
    );

    const user = rows[0];

    if (requestedRole === "driver") {
      await client.query(
        `INSERT INTO drivers (user_id, license_number, license_class, vehicle_info, is_available)
         VALUES ($1, $2, $3, $4, true)`,
        [
          user.id,
          licenseNumber,
          licenseClass,
          req.body.vehicle_info ? String(req.body.vehicle_info).trim() : null,
        ]
      );
    }

    await client.query("COMMIT");

    await writeAudit(user.id, "USER_REGISTERED", {
      role: user.role,
      has_license: requestedRole === "driver",
    });

    const token = signToken(user);
    return res.status(201).json({ token, user });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error.code === "23505") {
      return res.status(409).json({ error: "Phone, email, or license already exists" });
    }
    console.error("register error:", error);
    return res.status(500).json({ error: "Failed to register user" });
  } finally {
    client.release();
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
      await writeAudit(user.id, "LOGIN_FAILED", { role: user.role });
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

    await writeAudit(user.id, "LOGIN_SUCCESS", { role: user.role });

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

    if (!userId || !currentPassword || newPassword.length < 8) {
      return res.status(400).json({
        error: "currentPassword and newPassword (min 8 chars) are required",
      });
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
      await writeAudit(userId, "PASSWORD_CHANGE_FAILED", {});
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    const newHash = await bcrypt.hash(newPassword, 12);
    await pool.query(
      "UPDATE users SET password_hash = $1 WHERE id = $2",
      [newHash, userId]
    );

    await writeAudit(userId, "PASSWORD_CHANGED", {});
    return res.json({ message: "Password updated successfully" });
  } catch (error) {
    console.error("changePassword error:", error);
    return res.status(500).json({ error: "Failed to change password" });
  }
};

exports.listDriversForAdmin = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.phone, u.email, d.license_number, d.license_class, d.vehicle_info, d.is_available
       FROM drivers d
       JOIN users u ON u.id = d.user_id
       ORDER BY d.id DESC`
    );
    return res.json({ drivers: rows });
  } catch (error) {
    console.error("listDriversForAdmin error:", error);
    return res.status(500).json({ error: "Failed to load drivers" });
  }
};
