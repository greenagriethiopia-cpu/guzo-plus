require('dotenv').config();
const bcrypt = require('bcrypt');
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

async function main() {
  const email = process.env.SEED_EMAIL || 'hello@guzopoplus.com';
  const fullName = process.env.SEED_FULL_NAME || 'Guzo Admin@';
  const password = process.env.SEED_PASSWORD;
  if (!password) {
    throw new Error('SEED_PASSWORD environment variable ያስፈልጋል');
  }
  const hash = await bcrypt.hash(password, 10);
  await pool.query(
    `INSERT INTO users (email, full_name, role, password_hash, is_phone_verified)
     VALUES ($1, $2, 'admin', $3, TRUE)
     ON CONFLICT (email) DO UPDATE
       SET full_name = COALESCE(users.full_name, EXCLUDED.full_name),
           password_hash = EXCLUDED.password_hash`,
    [email.toLowerCase(), fullName, hash]
  );
  console.log('Seed completed for:', email);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
