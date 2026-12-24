CREATE TABLE IF NOT EXISTS drivers (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  service_type TEXT NOT NULL DEFAULT 'ride',
  license_number TEXT NOT NULL UNIQUE,
  license_expiry DATE,
  status TEXT NOT NULL DEFAULT 'pending',
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  service_type TEXT NOT NULL,
  pickup_label TEXT NOT NULL,
  dropoff_label TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION,
  pickup_lng DOUBLE PRECISION,
  dropoff_lat DOUBLE PRECISION,
  dropoff_lng DOUBLE PRECISION,
  distance_km NUMERIC(8,2),
  estimated_fare_birr INTEGER,
  status TEXT NOT NULL DEFAULT 'requested',
  assigned_driver_id INTEGER REFERENCES drivers(id),
  customer_phone TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_drivers_status_online ON drivers(status, is_online);
CREATE INDEX IF NOT EXISTS idx_orders_status_type ON orders(status, service_type);
