require("dotenv").config();
const http = require("http");
const fs = require("fs");
const express = require("express");
const cors = require("cors");
const { Server } = require("socket.io");
const path = require("path");

const orderRoutes = require("./src/routes/orderRoutes");
const authRoutes = require("./src/routes/authRoutes");

const { Pool } = require("pg");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false,
});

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
      sendTelegramAlert("🚕 አዲስ የጉዞ ጥያቄ (" + (payload?.requestId || "") + ") - " + (payload?.user || "") + " : " + (payload?.pickup || payload?.location || "") + " -> " + (payload?.dropoff || "")).catch((e) => console.error("TG_RIDE_ERR:", e));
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


app.get("/api/restaurants", async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, name, phone, address, is_active FROM restaurants WHERE is_active = TRUE ORDER BY id DESC"
    );
    res.json({ restaurants: rows });
  } catch (err) {
    console.error("GET_RESTAURANTS_ERR:", err.message || err);
    res.status(500).json({ error: "Failed to fetch restaurants", detail: err.message });
  }
});


async function sendTelegramAlert(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.ADMIN_TELEGRAM_CHAT_ID || process.env.ADMIN_TELE_CHAT_ID;
  if (!token || !chatId) {
    console.error("TG_MISSING_ENV:", { hasToken: Boolean(token), hasChatId: Boolean(chatId) });
    return;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (!res.ok) {
      const errBody = await res.text();
      console.error("TG_API_ERROR:", res.status, errBody);
    }
  } catch (err) {
    console.error("Telegram alert failed:", err.message);
  }
}

app.post("/api/orders/food", async (req, res) => {
  try {
    const body = req.body || {};
    const id = "ord_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    const customerName = String(body.customerName || body.customer_name || "").trim();
    const customerPhone = String(body.customerPhone || body.customer_phone || "").trim();
    const pickup = String(body.pickup || body.restaurant_name || "Restaurant").trim();
    const dropoff = String(body.dropoff || body.delivery_address || "").trim();
    const items = Array.isArray(body.items) ? body.items : [];
    if (!dropoff || items.length === 0) {
      return res.status(400).json({ error: "dropoff/delivery_address and items are required" });
    }
    const result = await pool.query(
      `INSERT INTO orders (service_type, order_type, customer_name, customer_phone, pickup, dropoff, status, items, delivery_fee)
       VALUES ('food_delivery', 'food_delivery', $1, $2, $3, $4, 'pending', $5::jsonb, $6)
       RETURNING *`,
      [
        customerName,
        customerPhone,
        pickup,
        dropoff,
        JSON.stringify(Array.isArray(items) ? items : []),
        Number(body.delivery_fee ?? body.deliveryFee ?? 0) || 0
      ]
    );
    res.status(201).json({ order: result.rows[0] });
  } catch (err) {
    console.error("CREATE_ORDER_ERR:", err.message || err);
    res.status(500).json({ error: "Failed to create order", detail: err.message });
  }
});


app.get("/api/health", (req, res) => res.json({ ok: true, service: "guzo-plus" }));

app.get("/api/orders", async (req, res) => {
  try {
    const status = req.query.status;
    const q = status
      ? await pool.query("SELECT * FROM orders WHERE status = $1 ORDER BY id DESC", [status])
      : await pool.query("SELECT * FROM orders ORDER BY id DESC");
  await sendTelegramAlert(`አዲስ የምግብ ትዕዛዝ: ${customer_name || ""} (${customer_phone || ""}) - ${pickup || ""} -> ${dropoff || ""}`);
    res.json({ orders: q.rows });
  } catch (err) {
    console.error("GET_ORDERS_ERR:", err.message || err);
    res.status(500).json({ error: "Failed to fetch orders", detail: err.message });
  }
});

app.patch("/api/orders/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const body = req.body || {};
    const nextStatus = String(body.status || "").toLowerCase().trim();
    const driverId = body.driverId || body.driver_id || null;
    const cancelReason = body.cancelReason || body.cancel_reason || null;

    const currentRes = await pool.query("SELECT * FROM orders WHERE id = $1", [id]);
    if (currentRes.rowCount === 0) {
      return res.status(404).json({ error: "Order not found" });
    }

    const order = currentRes.rows[0];
    const currentStatus = String(order.status || "pending").toLowerCase();
app.get("/api/restaurants", async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, name, phone, address, is_active FROM restaurants WHERE is_active = TRUE ORDER BY id DESC"
    );
    res.json({ restaurants: rows });
  } catch (err) {
    console.error("GET_RESTAURANTS_ERR:", err.message || err);
    res.status(500).json({ error: "Failed to fetch restaurants" });
  }
});

app.post("/api/rides", async (req, res) => {
  try {
    const body = req.body || {};
    const requestId = body.requestId || "req_" + Date.now();
    const user = body.user || body.customer_name || "";
    const serviceType = body.serviceType || "ride";
    const pickup = body.pickup || body.location || "";
    const dropoff = body.dropoff || "";

    await sendTelegramAlert(
      "🚕 አዲስ የጉዞ ጥያቄ (" + requestId + ")\nተሳፋሪ: " + user + "\nአገልግሎት: " + serviceType + "\nመነሻ: " + pickup + " -> መድረሻ: " + dropoff
    );

    return res.status(200).json({
      status: "received",
      data: { requestId, user, serviceType, pickup, location: pickup, dropoff },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Ride alert error:", err);
    return res.status(500).json({ status: "error", message: "Failed to process ride request" });
  }
});

app.post("/api/orders/food", async (req, res) => {
  try {
    const body = req.body || {};
    const id = "ord_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    const customerName = String(body.customerName || body.customer_name || "").trim();
    const customerPhone = String(body.customerPhone || body.customer_phone || "").trim();
    const pickup = String(body.pickup || body.restaurant_name || "Restaurant").trim();
    const dropoff = String(body.dropoff || body.delivery_address || "").trim();
    const items = Array.isArray(body.items) ? body.items : [];

    if (!dropoff || items.length === 0) {
      return res.status(400).json({ error: "dropoff/delivery_address and items are required" });
    }

      const result = await pool.query(
      `INSERT INTO orders (service_type, order_type, customer_name, customer_phone, pickup, dropoff, items, delivery_fee, status)
       VALUES ('food_delivery', 'food_delivery', $1, $2, $3, $4, $5, $6, 'pending')
       RETURNING *`,
      [customerName, customerPhone, pickup, dropoff, JSON.stringify(items), deliveryFee]
    );

    await sendTelegramAlert(
      `🍔 አዲስ የምግብ ትዕዛዝ (${id}) - ${customerName} : ${pickup} -> ${dropoff}`
    );

    return res.status(201).json({ order: result.rows[0], items });
  } catch (err) {
    console.error("CREATE_FOOD_ORDER_ERR:", err.message || err);
    return res.status(500).json({ error: "Failed to create food order", detail: err.message });
  }
});


    if (!canTransitionOrder(currentStatus, nextStatus)) {
      return res.status(400).json({
        error: "Invalid order status transition",
        from: currentStatus,
        to: nextStatus,
        allowed: ORDER_TRANSITIONS[currentStatus] || [],
      });
    }

    if (nextStatus === "assigned" || nextStatus === "accepted") {
      const effectiveDriverId = driverId || order.driver_id;
      if (!effectiveDriverId) {
        return res.status(400).json({ error: "driverId is required for assignment/acceptance" });
      }
      const drvRes = await pool.query(
        "SELECT id, status FROM drivers WHERE id = $1",
        [effectiveDriverId]
      );
      if (drvRes.rowCount === 0) {
        return res.status(404).json({ error: "Driver not found" });
      }
      if (drvRes.rows[0].status !== "approved") {
        return res.status(409).json({ error: "Driver is not approved", driverStatus: drvRes.rows[0].status });
      }
    }

    const updated = await pool.query(
      `UPDATE orders
       SET status = $1,
           driver_id = COALESCE($2, driver_id),
           cancel_reason = COALESCE($3, cancel_reason),
           updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [nextStatus, driverId, cancelReason, id]
    );

    res.json({ order: updated.rows[0] });
  } catch (err) {
    console.error("ORDER_STATUS_ERR:", err.message || err);
    res.status(500).json({ error: "Failed to update order status", detail: err.message });
  }
});
app.post("/webhook", express.json(), async (req, res) => {
  try {
    const update = req.body || {};
    const msg = update.message || update.callback_query?.message;
    const chatId = msg?.chat?.id;
    const text = update.callback_query?.data || update.message?.text || "";
    const token = process.env.TELEGRAM_BOT_TOKEN;

    if (chatId && token) {
      let reply = "እንኳን ወደ ጉዞ ፖፕለስ በደህና መጡ። ከድረ-ገጹ ትዕዛዝ ይላኩ ወይም አማራጭ ይምረጡ።";

      if (text.includes("Request Ride") || text.includes("ጉዞ ይጠይቁ")) {
        reply = "ጉዞ ለመጠየቅ https://guzo-poplus.onrender.com ላይ Pickup እና Dropoff ያስገቡ።";
      } else if (text.includes("Shared Ride") || text.includes("ጉዞ ያጋሩ")) {
        reply = "የጋራ ጉዞ አማራጭን በ https://guzo-poplus.onrender.com ላይ ይሞክሩ።";
      } else if (text.includes("Become a Driver") || text.includes("ሹፌር ይሁኑ")) {
        reply = "ሹፌር ለመሆን መረጃዎን በድረ-ገጹ ላይ ያስገቡ ወይም ድጋፍን ያነጋግሩ።";
      } else if (text.includes("About") || text.includes("ስለ አገልግሎቱ")) {
        reply = "ጉዞ ፖፕለስ የጉዞ እና የምግብ ዴሊቬሪ አገልግሎት ነው።";
      } else if (text.includes("Support") || text.includes("እርዳታ")) {
        reply = "ለእርዳታ የአስተዳዳሪውን መልዕክት ይጠብቁ ወይም በድረ-ገጹ ያግኙን።";
      }

      const isDriver =
  text.includes("Become a Driver") || text.includes("ሹፌር ይሁኑ");

const telegramPayload = {
  chat_id: chatId,
  text: reply,
  ...(isDriver && {
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: "📝 የሹፌር ምዝገባ ገጽ ክፈት",
            url: "https://guzo-poplus.onrender.com/driver",
          },
        ],
      ],
    },
  }),
};

await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(telegramPayload),
});


    if (update.callback_query?.id && token) {
      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callback_query_id: update.callback_query.id }),
      });
    }}

    return res.sendStatus(200);
  } catch (err) {
    console.error("WEBHOOK_ERROR:", err);
    return res.sendStatus(200);
  }
});

app.post("/api/estimate", (req, res) => {
  const { distanceKm, serviceType = "ride" } = req.body || {};
  const km = Number(distanceKm);

  if (!Number.isFinite(km) || km <= 0) {
    return res.status(400).json({ error: "distanceKm must be a positive number" });
  }

  const isFood = serviceType === "food_delivery";
  const baseFare = isFood ? 60 : 80;
  const perKm = isFood ? 20 : 25;
  const estimatedFare = Math.round(baseFare + km * perKm);

  return res.json({
    serviceType,
    distanceKm: km,
    baseFare,
    perKm,
    estimatedFare,
    currency: "ETB",
  });
});
app.post("/api/drivers/apply", async (req, res) => {
  try {
    const body = req.body || {};
    const name = String(body.name || body.fullName || "").trim();
    const phone = String(body.phone || "").trim();
    const serviceType = String(body.serviceType || "ride").trim();
    const licenseNumber = String(body.licenseNumber || "").trim();
    const licenseExpiry = String(body.licenseExpiry || "").trim();

    if (!name || !phone || !licenseNumber) {
      return res.status(400).json({ error: "ስም፣ ስልክ ቁጥር እና የመንጃ ፈቃድ ቁጥር ያስፈልጋሉ።" });
    }

    const driverId = "drv_" + Date.now();
    let savedDriver = {
      id: driverId,
      name,
      phone,
      serviceType,
      licenseNumber,
      licenseExpiry,
      status: "pending"
    };

    try {
      const q = await pool.query(
        `INSERT INTO drivers (id, full_name, phone, service_type, license_number, license_expiry, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending')
         RETURNING *`,
        [driverId, name, phone, serviceType, licenseNumber, licenseExpiry || null]
      );
      if (q.rows[0]) savedDriver = q.rows[0];
    } catch (dbErr) {
      console.error("DRIVER_DB_WARN:", dbErr.message);
    }

    await sendTelegramAlert(
      `🪪 አዲስ የሾፌር ምዝገባ (${driverId})\nስም: ${name}\nስልክ: ${phone}\nአገልግሎት: ${serviceType}\nፈቃድ: ${licenseNumber}`
    );

    return res.status(201).json({ driver: savedDriver });
  } catch (err) {
    console.error("DRIVER_APPLY_ERR:", err);
    return res.status(500).json({ error: "የሾፌር ምዝገባ ማስገባት አልተቻለም።" });
  }
});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
