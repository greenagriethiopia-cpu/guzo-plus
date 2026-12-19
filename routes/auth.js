const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

module.exports = function authRoutes(pool) {
  const router = express.Router();
  const JWT_SECRET = process.env.JWT_SECRET;

  // POST /api/auth/register
  router.post('/register', async (req, res) => {
    try {
      const { phone, email, password, role = 'rider' } = req.body;
      if (!password || (!phone && !email)) {
        return res.status(400).json({ error: 'phone/email እና password ያስፈልጋሉ' });
      }
      const passwordHash = await bcrypt.hash(password, 10);
      const { rows } = await pool.query(
        `INSERT INTO users (phone, email, role, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, phone, email, role, created_at`,
        [phone || null, email ? email.toLowerCase() : null, role, passwordHash]
      );
      const user = rows[0];
      const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
      res.status(201).json({ user, token });
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'ይህ ስልክ ወይም ኢሜል ቀድሞ ተመዝግቧል' });
      }
      console.error(err);
      res.status(500).json({ error: 'Server error' });
    }
  });

  // POST /api/auth/login
  router.post('/login', async (req, res) => {
    try {
      const { phone, email, password } = req.body;
      if (!password || (!phone && !email)) {
        return res.status(400).json({ error: 'phone/email እና password ያስፈልጋሉ' });
      }
      const { rows } = await pool.query(
        `SELECT id, phone, email, role, password_hash FROM users
         WHERE phone = $1 OR email = $2
         LIMIT 1`,
        [phone || null, email ? email.toLowerCase() : null]
      );
      const user = rows[0];
      if (!user || !user.password_hash) {
        return res.status(401).json({ error: 'ስልክ/ኢሜል ወይም ፓስወርድ ትክክል አይደለም' });
      }
      const ok = await bcrypt.compare(password, user.password_hash);
      if (!ok) {
        return res.status(401).json({ error: 'ስልክ/ኢሜል ወይም ፓስወርድ ትክክል አይደለም' });
      }
      const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
      res.json({
        user: { id: user.id, phone: user.phone, email: user.email, role: user.role },
        token,
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: 'Server error' });
    }
  });

  return router;
};
