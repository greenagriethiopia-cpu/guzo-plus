const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const { startBot } = require("./bot");
const app = express();
const PORT = process.env.PORT || 10000;

// ከ Render Environment Variables ብቻ ይነበባል
const TELEGRAM_BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = (process.env.TELEGRAM_CHAT_ID || "").trim();
const MONGODB_URI = (process.env.MONGODB_URI || "").trim();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static PWA / Frontend ፋይሎች
const publicDir = path.join(__dirname, "public");
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
} else {
  app.use(express.static(__dirname));
}

// --- Schemas & Models ---
let useMongo = false;
let Ride = null;
let Driver = null;

const rideSchema = new mongoose.Schema(
  {
    passengerName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    pickup: { type: String, required: true, trim: true },
    dropoff: { type: String, required: true, trim: true },
    vehicleType: { type: String, default: "Bajaj" },
    tripType: { type: String, default: "Shared" },
    status: { type: String, default: "pending" },
  },
  { timestamps: true }
);

const driverSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    vehicleType: { type: String, default: "Bajaj" },
    plateNumber: { type: String, default: "" },
    status: { type: String, default: "active" },
  },
  { timestamps: true }
);

// Local JSON fallback (MongoDB ካልተገናኘ ብቻ)
const localDataFile = path.join(__dirname, "guzo_plus_data.json");
function readLocalData() {
  if (!fs.existsSync(localDataFile)) {
    return { rides: [], drivers: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(localDataFile, "utf8"));
  } catch {
    return { rides: [], drivers: [] };
  }
}
function writeLocalData(data) {
  fs.writeFileSync(localDataFile, JSON.stringify(data, null, 2));
}

// --- Telegram Helper ---
async function sendTelegramMessage(text) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.warn("TELEGRAM_BOT_TOKEN ወይም TELEGRAM_CHAT_ID በ Environment አልተዋቀረም።");
    return;
  }
  try {
    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text,
      }),
    });
    const data = await response.json();
    if (!data.ok) {
      console.error("Telegram መላክ አልተቻለም:", data.description);
    }
  } catch (err) {
    console.error("Telegram ስህተት:", err.message);
  }
}

// --- Health Check ---
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "Guzo Plus",
    storage: useMongo ? "mongodb" : "local-json",
    telegramConfigured: Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID),
    timestamp: new Date().toISOString(),
  });
});

// --- Create Ride Request ---
app.post("/api/rides", async (req, res) => {
  try {
    const body = req.body || {};
    const passengerName = (
      body.passengerName ||
      body.name ||
      body.fullName ||
      ""
    )
      .toString()
      .trim();
    const phone = (body.phone || body.phoneNumber || "").toString().trim();
    const pickup = (body.pickup || body.origin || body.from || "")
      .toString()
      .trim();
    const dropoff = (
      body.dropoff ||
      body.destination ||
      body.to ||
      ""
    )
      .toString()
      .trim();
    const vehicleType = (body.vehicleType || body.vehicle || "Bajaj")
      .toString()
      .trim();
    const tripType = (body.tripType || "Shared").toString().trim();

    if (!passengerName || !phone || !pickup || !dropoff) {
      return res.status(400).json({
        ok: false,
        error: "እባክዎ ስም፣ ስልክ፣ መነሻ እና መድረሻ በትክክል ይሙሉ።",
      });
    }

    let savedRide;
    if (useMongo && Ride) {
      savedRide = await Ride.create({
        passengerName,
        phone,
        pickup,
        dropoff,
        vehicleType,
        tripType,
      });
    } else {
      const data = readLocalData();
      savedRide = {
        _id: `ride_${Date.now()}`,
        passengerName,
        phone,
        pickup,
        dropoff,
        vehicleType,
        tripType,
        status: "pending",
        createdAt: new Date().toISOString(),
      };
      data.rides.push(savedRide);
      writeLocalData(data);
    }

    const tgText = [
      "🚕 አዲስ የጉዞ ጥያቄ (ጉዞ ፕላስ)",
      `• መለያ: ${savedRide._id}`,
      `• ስም: ${passengerName}`,
      `• ስልክ: ${phone}`,
      `• ተሽከርካሪ: ${vehicleType} (${tripType})`,
      `• መነሻ: ${pickup}`,
      `• መድረሻ: ${dropoff}`,
    ].join("\n");

    await sendTelegramMessage(tgText);

    return res.status(201).json({
      ok: true,
      message: "የጉዞ ጥያቄዎ በተሳካ ሁኔታ ተመዝግቧል።",
      ride: savedRide,
    });
  } catch (err) {
    console.error("POST /api/rides ስህተት:", err);
    return res.status(500).json({
      ok: false,
      error: "የጉዞ ጥያቄ ማስገባት አልተቻለም።",
    });
  }
});

// --- List Rides ---
app.get("/api/rides", async (req, res) => {
  try {
    if (useMongo && Ride) {
      const rides = await Ride.find().sort({ createdAt: -1 }).limit(100);
      return res.json({ ok: true, rides });
    }
    const data = readLocalData();
    return res.json({ ok: true, rides: data.rides.slice(-100).reverse() });
  } catch (err) {
    console.error("GET /api/rides ስህተት:", err);
    return res.status(500).json({ ok: false, error: "መረጃ ማምጣት አልተቻለም።" });
  }
});

// --- Register Driver ---
app.post("/api/drivers", async (req, res) => {
  try {
    const body = req.body || {};
    const fullName = (body.fullName || body.name || "").toString().trim();
    const phone = (body.phone || body.phoneNumber || "").toString().trim();
    const vehicleType = (body.vehicleType || body.vehicle || "Bajaj")
      .toString()
      .trim();
    const plateNumber = (body.plateNumber || body.plate || "")
      .toString()
      .trim();

    if (!fullName || !phone) {
      return res.status(400).json({
        ok: false,
        error: "እባክዎ የአሽከርካሪ ስም እና ስልክ ቁጥር ያስገቡ።",
      });
    }

    let savedDriver;
    if (useMongo && Driver) {
      savedDriver = await Driver.create({
        fullName,
        phone,
        vehicleType,
        plateNumber,
      });
    } else {
      const data = readLocalData();
      savedDriver = {
        _id: `drv_${Date.now()}`,
        fullName,
        phone,
        vehicleType,
        plateNumber,
        status: "active",
        createdAt: new Date().toISOString(),
      };
      data.drivers.push(savedDriver);
      writeLocalData(data);
    }

    await sendTelegramMessage(
      `🚗 አዲስ አሽከርካሪ ተመዝግቧል\n• ስም: ${fullName}\n• ስልክ: ${phone}\n• ተሽከርካሪ: ${vehicleType}\n• ታርጋ: ${plateNumber || "-"}`
    );

    return res.status(201).json({
      ok: true,
      message: "አሽከርካሪ በተሳካ ሁኔታ ተመዝግቧል።",
      driver: savedDriver,
    });
  } catch (err) {
    console.error("POST /api/drivers ስህተት:", err);
    return res.status(500).json({
      ok: false,
      error: "አሽከርካሪ መመዝገብ አልተቻለም።",
    });
  }
});

// --- Telegram Webhook Endpoint ---
app.post("/api/telegram/webhook", async (req, res) => {
  try {
    const msg = req.body && req.body.message;
    if (msg && msg.chat && msg.text && TELEGRAM_BOT_TOKEN) {
      const chatId = msg.chat.id;
      const text = msg.text.trim();
      let reply =
        "ወደ ጉዞ ፕላስ (Guzo Plus) እንኳን ደህና መጡ! ለመጀመር /start ይላኩ ወይም ድረ-ገጹን ይጠቀሙ።";

      if (text === "/start") {
        reply =
          "🚕 ጉዞ ፕላስ (Guzo Plus) ቦት ዝግጁ ነው!\n• አዲስ የጉዞ ጥያቄዎች እና ምዝገባዎች እዚህ ይደርሳሉ።\n• ድረ-ገጽ: https://guzo-plus-05wo.onrender.com";
      }

      await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: reply }),
      });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error("Webhook ስህተት:", err);
    res.json({ ok: true });
  }
});

// --- SPA / Frontend Fallback ---
app.get("*", (req, res) => {
  const indexInPublic = path.join(publicDir, "index.html");
  const indexInRoot = path.join(__dirname, "index.html");
  if (fs.existsSync(indexInPublic)) {const path = require("path");
const express = require("express");
const app = express();

// 1. manifest.json, sw.js እና /icons ያሉበትን አቃፊ static አድርገው ያስተናግዱ
// ፋይሎቹ በፕሮጀክቱ root ውስጥ ካሉ (__dirname):
app.use(express.static(__dirname));

// ማሳሰቢያ፡ ፋይሎቹ በ public/ ውስጥ ከሆኑ በምትኩ ይህን ይጠቀሙ፦
// app.use(express.static(path.join(__dirname, "public")));

// 2. የ API routes እዚህ ይቀመጣሉ (/api/rides, /api/drivers, /api/telegram/webhook ወዘተ.)

// 3. Catch-all / SPA fallback ሁልጊዜ ከ static እና ከ /api routes በኋላ ይሁን
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

    return res.sendFile(indexInPublic);
  }
  if (fs.existsSync(indexInRoot)) {
    return res.sendFile(indexInRoot);
  }
  return res.status(404).send("Frontend index.html አልተገኘም።");
});

// --- Start Server & Connect MongoDB ---
async function start() {
  app.listen(PORT, () => {
    console.log(`Guzo Plus server listening on port ${PORT}`);
  });

  if (!MONGODB_URI) {
    console.warn("MONGODB_URI አልተገኘም፤ ወደ local-json ይቀጥላል።");
    return;
  }

  try {
    await mongoose.connect(MONGODB_URI, {
      dbName: "guzo_plus",
    });
    Ride = mongoose.models.Ride || mongoose.model("Ride", rideSchema);
    Driver = mongoose.models.Driver || mongoose.model("Driver", driverSchema);
    useMongo = true;
    console.log("MongoDB ተገናኝቷል (guzo_plus)");
  } catch (err) {
    useMongo = false;
    console.error("MongoDB ማገናኘት አልተቻለም፤ ወደ local-json ይቀጥላል:", err.message);
  }
}

start();
