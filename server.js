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

app.post("/api/orders/food", async (req, res) => {
  try {
    const body = req.body || {};
    const deliveryFee = Number(body.delivery_fee ?? body.deliveryFee ?? 0) || 0;
    const result = await pool.query(
      "INSERT INTO orders (service_type, customer_name, customer_phone, pickup, dropoff, status, items, delivery_fee) VALUES ($1, $2, $3, $4, $5, 'pending', $6::jsonb, $7) RETURNING *",
      ["food_delivery", customerName, customerPhone, pickup, dropoff, JSON.stringify(items), deliveryFee]
    );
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
      `INSERT INTO orders (id, service_type, customer_name, customer_phone, pickup, dropoff, status)
       VALUES ($1, 'food_delivery', $2, $3, $4, $5, 'pending')
       RETURNING *`,
      [id, customerName, customerPhone, pickup, dropoff]
    );

    res.status(201).json({ order: result.rows[0], items });
  } catch (err) {
    console.error("CREATE_FOOD_ORDER_ERR:", err.message || err);
    res.status(500).json({ error: "Failed to create food order", detail: err.message });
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

