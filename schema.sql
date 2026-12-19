CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  phone VARCHAR(20) UNIQUE,
  email VARCHAR(120) UNIQUE,
  role VARCHAR(20) NOT NULL DEFAULT 'rider',
  password_hash TEXT,
  telegram_chat_id BIGINT UNIQUE,
  is_phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS driver_profiles (
  user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name VARCHAR(120) NOT NULL,
  license_number VARCHAR(60) UNIQUE NOT NULL,
  license_expiry DATE,
  license_front_url TEXT,
  license_back_url TEXT,
  verification_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id SERIAL PRIMARY KEY,
  telegram_chat_id BIGINT NOT NULL,
  purpose VARCHAR(30) NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rides (
  id SERIAL PRIMARY KEY,
  rider_id INT NOT NULL REFERENCES users(id),
  driver_id INT REFERENCES users(id),
  pickup_text TEXT NOT NULL,
  dropoff_text TEXT NOT NULL,
  fare_etb NUMERIC(12, 2) NOT NULL,
  status VARCHAR(25) NOT NULL DEFAULT 'requested',
  payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  ride_id INT REFERENCES rides(id),
  user_id INT NOT NULL REFERENCES users(id),
  provider VARCHAR(30) NOT NULL,
  amount_etb NUMERIC(12, 2) NOT NULL,
  external_ref VARCHAR(120) UNIQUE,
  status VARCHAR(20) NOT NULL DEFAULT 'initiated',
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
