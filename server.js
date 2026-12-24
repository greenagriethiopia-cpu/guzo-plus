require("dotenv").config();
const http = require("http");
const fs = require("fs");
const express = require("express");
const cors = require("cors");
const { Server } = require("socket.io");
const path = require("path");

const orderRoutes = require("./src/routes/orderRoutes");
const authRoutes = require("./src/routes/authRoutes");

const app = express();

app.use(cors());
app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "ride-backend" });
});

app.use("/api/orders", orderRoutes);
app.use("/api/auth", authRoutes);

// Static files & SPA/Admin fallback
const candidateDirs = [
  path.join(__dirname, "public"),
  path.join(__dirname, "dist"),
  path.join(__dirname, "client", "dist"),
  path.join(__dirname, "frontend", "dist"),
];

const staticDir = candidateDirs.find((dir) =>
  fs.existsSync(path.join(dir, "index.html"))
);

if (staticDir) {
  app.use(express.static(staticDir));

  app.get("/driver", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "driver.html"));
});

app.get("/admin", (req, res) => {
    const adminHtml = path.join(staticDir, "admin.html");
    if (fs.existsSync(adminHtml)) {
      return res.sendFile(adminHtml);
    }
    return res.sendFile(path.join(staticDir, "index.html"));
  });

  app.get(/^\/(?!api|health).*/, (req, res) => {
    return res.sendFile(path.join(staticDir, "index.html"));
  });
} else {
  app.get("/admin", (req, res) => {
    res.status(404).json({
      error: "Frontend build not found on server.",
      hint: "Ensure public/index.html or dist/index.html exists in the repo.",
    });
  });
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
});

app.set("io", io);

io.on("connection", (socket) => {
  console.log("Client connected:", socket.id);

  socket.on("rideRequest", (payload) => {
    console.log("rideRequest received:", payload);
    io.emit("rideRequestUpdate", {
      status: "received",
      data: payload,
      timestamp: new Date().toISOString(),
    });
  });

  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
  });
});

const PORT = process.env.PORT || 5000;

function start() {
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

start();

// === GUZO ADMIN & DRIVER API ===
const crypto = require("crypto");

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_SECRET = process.env.ADMIN_SECRET || crypto.randomBytes(32).toString("hex");

const drivers = [
  {
    id: "drv_1",
    name: "ዳዊት በቀለ",
    phone: "+251911000000",
    serviceType: "ride",
    licenseNumber: "AA-482910",
    licenseExpiry: "2028-05-15",
    status: "pending",
  },
];

function signToken(email) {
  const exp = Date.now() + 12 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ email, exp })).toString("base64url");
  const sig = crypto.createHmac("sha256", ADMIN_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function requireAdmin(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return res.status(401).json({ error: "Unauthorized" });

  const expected = crypto.createHmac("sha256", ADMIN_SECRET).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return res.status(401).json({ error: "Invalid token" });
  }
  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (!data.exp || Date.now() > data.exp) return res.status(401).json({ error: "Token expired" });
  req.admin = data;
  next();
}

app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

app.post("/api/admin/login", (req, res) => {
  const { email, password } = req.body || {};
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    return res.status(500).json({ error: "Admin credentials are not configured on server" });
  }
  if (email !== ADMIN_EMAIL || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: "ኢሜይል ወይም ፓስወርድ የተሳሳተ ነው።" });
  }
  return res.json({ token: signToken(email), email });
});

app.post("/api/drivers/apply", async (req, res) => {
  try {
    const body = req.body || {};
    const fullName = String(body.name || body.fullName || body.full_name || "").trim();
    const phone = String(body.phone || "").trim();
    const serviceType = String(body.serviceType || body.service_type || "ride").trim();
    const licenseNumber = String(body.licenseNumber || body.license_number || "").trim();
    const licenseExpiryRaw = String(body.licenseExpiry || body.license_expiry || "").trim();
    const licenseExpiry = licenseExpiryRaw ? licenseExpiryRaw : null;

    if (!fullName || !phone || !licenseNumber) {
      return res.status(400).json({
        error: "ሙሉ ስም፣ ስልክ ቁጥር እና የመንጃ ፈቃድ ቁጥር ያስፈልጋሉ።",
      });
    }

    let driver;
    if (pool) {
      const q = `
        INSERT INTO drivers (full_name, phone, service_type, license_number, license_expiry, status, is_online)
        VALUES ($1, $2, $3, $4, $5, 'pending', FALSE)
        ON CONFLICT (license_number) DO UPDATE
          SET full_name = EXCLUDED.full_name,
              phone = EXCLUDED.phone,
              service_type = EXCLUDED.service_type,
              license_expiry = COALESCE(EXCLUDED.license_expiry, drivers.license_expiry)
        RETURNING *
      `;
      const { rows } = await pool.query(q, [
        fullName,
        phone,
        serviceType,
        licenseNumber,
        licenseExpiry,
      ]);
      const r = rows[0];
      driver = {
        id: r.id,
        name: r.full_name,
        phone: r.phone,
        serviceType: r.service_type,
        licenseNumber: r.license_number,
        licenseExpiry: r.license_expiry,
        status: r.status,
        isOnline: r.is_online,
        createdAt: r.created_at,
      };
    } else {
      driver = {
        id: Date.now(),
        name: fullName,
        phone,
        serviceType,
        licenseNumber,
        licenseExpiry,
        status: "pending",
        isOnline: false,
      };
    }

    if (typeof notifyAdminTelegram === "function") {
      await notifyAdminTelegram(
        `🪪 አዲስ የሾፌር ማመልከቻ (#${driver.id})
` +
        `ስም: ${driver.name}
` +
        `ስልክ: ${driver.phone}
` +
        `አገልግሎት: ${driver.serviceType}
` +
        `ፈቃድ ቁጥር: ${driver.licenseNumber}
` +
        `ሁኔታ: ${driver.status}`
      );
    }

    return res.status(201).json({ driver });
  } catch (err) {
    console.error("Driver apply error:", err);
    return res.status(500).json({
      error: "የሾፌር ማመልከቻውን ማስቀመጥ አልተቻለም::",
      detail: err && err.message ? err.message : String(err),
      code: err && err.code ? err.code : null,
    });
  }});
  }
});

app.get("/api/admin/drivers", requireAdmin, (req, res) => {
  return res.json({ drivers });
});

app.post("/api/admin/drivers/:id/verify", requireAdmin, (req, res) => {
  const { status } = req.body || {};
  if (!["approved", "rejected", "pending"].includes(status)) {
    return res.status(400).json({ error: "Invalid status" });
  }
  const drv = drivers.find((d) => d.id === req.params.id);
  if (!drv) return res.status(404).json({ error: "Driver not found" });
  drv.status = status;
  return res.json({ driver: drv });
});

// === GUZO FARE ESTIMATOR ===
const ADDIS_HUBS = {
  "ሜክሲኮ": { lat: 9.0108, lng: 38.7503 },
  "አራብሳ": { lat: 9.0195, lng: 38.8785 },
  "ቦሌ": { lat: 8.9958, lng: 38.7890 },
  "ፒያሳ": { lat: 9.0365, lng: 38.7525 },
  "መገናኛ": { lat: 9.0205, lng: 38.8025 },
  "ላፍቶ": { lat: 8.9600, lng: 38.7450 },
  "አዲስ አበባ": { lat: 9.0300, lng: 38.7400 },
};

function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function resolvePoint(label, lat, lng) {
  if (typeof lat === "number" && typeof lng === "number") return { lat, lng };
  const key = String(label || "").trim();
  if (ADDIS_HUBS[key]) return ADDIS_HUBS[key];
  for (const [k, v] of Object.entries(ADDIS_HUBS)) {
    if (key.includes(k)) return v;
  }
  return null;
}

app.post("/api/fare/estimate", (req, res) => {
  const { pickup, dropoff, pickupLat, pickupLng, dropoffLat, dropoffLng, serviceType } = req.body || {};
  const p1 = resolvePoint(pickup, pickupLat, pickupLng);
  const p2 = resolvePoint(dropoff, dropoffLat, dropoffLng);

  if (!p1 || !p2) {
    return res.status(400).json({
      error: "መነሻ ወይም መድረሻ መጋጠሚያ አልተገኘም (GPS ወይም የሚታወቅ የአዲስ አበባ ቦታ ያስገቡ)።",
    });
  }

  const straightKm = haversineKm(p1, p2);
  const roadKm = Number((straightKm * 1.25).toFixed(2));
  const isDelivery = serviceType === "food_delivery";
  const baseFare = isDelivery ? 60 : 80;
  const perKm = isDelivery ? 20 : 25;
  const estimatedFareBirr = Math.round(baseFare + roadKm * perKm);

  return res.json({
    pickup,
    dropoff,
    serviceType: serviceType || "ride",
    distanceKm: roadKm,
    estimatedFareBirr,
    currency: "ETB",
  });
});

// === GUZO TELEGRAM ADMIN NOTIFY ===
async function notifyAdminTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.ADMIN_TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
  } catch (err) {
    console.error("Telegram admin notify failed:", err.message);
  }
}
