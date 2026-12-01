const express = require("express");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_API = TELEGRAM_BOT_TOKEN
  ? `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`
  : "";

const NOTIFY_CHAT_ID = String(
  process.env.TELEGRAM_CHAT_ID ||
  process.env.CHAT_ID ||
  process.env.ADMIN_CHAT_ID ||
  ""
).trim();

const publicDir = path.join(__dirname, "public");
let ridesCol = null;
let driversCol = null;
const telegramSessions = new Map();

app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
}
app.use(express.static(__dirname));

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function serializeDoc(doc) {
  if (!doc) return null;
  return {
    ...doc,
    id: doc.id || (doc._id ? String(doc._id) : makeId()),
  };
}

function buildObjectIdFilter(id) {
  return { $or: [{ id: String(id) }, { _id: String(id) }] };
}

function readLocalStore() {
  return { rides: [], drivers: [] };
}

function writeLocalStore() {}

async function initDatabase() {}

async function getAllRides() {
  if (ridesCol) {
    const docs = await ridesCol.find({}).sort({ createdAt: -1 }).toArray();
    return docs.map(serializeDoc);
  }
  const store = readLocalStore();
  return [...store.rides].sort((a, b) =>
    String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
  );
}

async function createRide(rideInput) {
  const newRide = {
    id: makeId(),
    fullName: rideInput.fullName,
    phone: rideInput.phone,
    pickup: rideInput.pickup,
    dropoff: rideInput.dropoff,
    vehicleType: rideInput.vehicleType || "ባጃጅ (Bajaj)",
    photoUrl: rideInput.photoUrl || "",
    status: "pending",
    driverId: null,
    createdAt: new Date().toISOString(),
  };

  if (ridesCol) {
    const result = await ridesCol.insertOne(newRide);
    return serializeDoc({ ...newRide, _id: result.insertedId });
  }

  const store = readLocalStore();
  store.rides.unshift(newRide);
  writeLocalStore(store);
  return newRide;
}

async function findDriverById(driverId) {
  if (!driverId) return null;
  if (driversCol) {
    const doc = await driversCol.findOne(buildObjectIdFilter(driverId));
    return serializeDoc(doc);
  }
  const store = readLocalStore();
  return (
    store.drivers.find(
      (d) => String(d.id) === String(driverId) || String(d._id) === String(driverId)
    ) || null
  );
}

async function assignDriverToRide(rideId, driverId) {
  const driver = await findDriverById(driverId);
  if (!driver) {
    return { error: "ሾፌር አልተገኘም", status: 404 };
  }

  const assignedDriverName = driver.fullName || driver.driverName || "";
  const assignedDriverPhone = driver.phone || driver.driverPhone || "";
  const assignedLicenseNumber = driver.licenseNumber || "";
  const assignedAt = new Date().toISOString();

  const updateFields = {
    driverId: String(driver.id),
    assignedDriverName,
    assignedDriverPhone,
    assignedLicenseNumber,
    status: "assigned",
    assignedAt,
  };

  if (ridesCol) {
    const res = await ridesCol.findOneAndUpdate(
      buildObjectIdFilter(rideId),
      { $set: updateFields },
      { returnDocument: "after" }
    );
    const updatedDoc = res && res.value ? res.value : res;
    if (!updatedDoc || !updatedDoc.pickup) {
      return { error: "የጉዞ ጥያቄ አልተገኘም", status: 404 };
    }
    return { ride: serializeDoc(updatedDoc), status: 200 };
  }

  const store = readLocalStore();
  const idx = store.rides.findIndex(
    (r) => String(r.id) === String(rideId) || String(r._id) === String(rideId)
  );
  if (idx === -1) {
    return { error: "የጉዞ ጥያቄ አልተገኘም", status: 404 };
  }
  store.rides[idx] = { ...store.rides[idx], ...updateFields };
  writeLocalStore(store);
  return { ride: serializeDoc(store.rides[idx]), status: 200 };
}

async function getAllDrivers() {
  if (driversCol) {
    const docs = await driversCol.find({}).sort({ createdAt: -1 }).toArray();
    return docs.map(serializeDoc);
  }
  const store = readLocalStore();
  return [...store.drivers].sort((a, b) =>
    String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
  );
}

async function createDriver(driverInput) {
  const newDriver = {
    id: makeId(),
    fullName: driverInput.fullName,
    phone: driverInput.phone,
    vehicleType: driverInput.vehicleType,
    plateNumber: driverInput.plateNumber,
    licenseNumber: driverInput.licenseNumber,
    driverPhoto: driverInput.driverPhoto,
    status: "active",
    createdAt: new Date().toISOString(),
  };

  if (driversCol) {
    const result = await driversCol.insertOne(newDriver);
    return serializeDoc({ ...newDriver, _id: result.insertedId });
  }

  const store = readLocalStore();
  store.drivers.unshift(newDriver);
  writeLocalStore(store);
  return newDriver;
}

function mainMenuMessage() {
  return (
    "እንኳን ወደ ጉዞ ፕላስ (Guzo Plus) በደህና መጡ!\n\n" +
    "እባክዎ የሚፈልጉትን ቁጥር ይላኩ፦\n" +
    "1 - ጉዞ መጠየቅ (በቴሌግራም)\n" +
    "2 - እንደ ሾፌር መመዝገብ (በቴሌግራም)\n" +
    "3 - የቅርብ ጉዞዎች ሁኔታ ማየት"
  );
}

function vehicleChoiceMessage() {
  return (
    "የተሽከርካሪ ዓይነት ይምረጡ፦\n" +
    "1 - ባጃጅ (Bajaj)\n" +
    "2 - ሴዳን / መኪና (Sedan)\n" +
    "3 - ሚኒባስ / ቫን (Minibus)"
  );
}

function mapVehicleChoice(input) {
  const clean = String(input || "").trim();
  if (clean === "1") return "ባጃጅ (Bajaj)";
  if (clean === "2") return "ሴዳን / መኪና (Sedan)";
  if (clean === "3") return "ሚኒባስ / ቫን (Minibus)";
  return clean;
}

async function sendTelegramMessage(chatId, text) {
  if (!TELEGRAM_API || !chatId) return;
  try {
    await fetch(`${TELEGRAM_API}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
      }),
    });
  } catch (err) {
    console.error("Telegram sendMessage failed:", err);
  }
}

function extractPhotoPayload(rawPhoto) {
  if (!rawPhoto) return null;
  if (Buffer.isBuffer(rawPhoto)) {
    return { kind: "buffer", buffer: rawPhoto, filename: "photo.jpg" };
  }
  const val = String(rawPhoto).trim();
  if (!val) return null;

  if (/^https?:\/\//i.test(val)) {
    return { kind: "url", url: val };
  }

  const dataUrlMatch = val.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (dataUrlMatch) {
    const ext =
      dataUrlMatch[1].toLowerCase() === "jpeg"
        ? "jpg"
        : dataUrlMatch[1].toLowerCase();
    return {
      kind: "buffer",
      buffer: Buffer.from(dataUrlMatch[2], "base64"),
      filename: `photo.${ext}`,
    };
  }

  const cleanBase64 = val.replace(/^base64,/, "").trim();
  if (/^[A-Za-z0-9+/=]+$/.test(cleanBase64) && cleanBase64.length > 100) {
    return {
      kind: "buffer",
      buffer: Buffer.from(cleanBase64, "base64"),
      filename: "photo.jpg",
    };
  }

  return null;
}

async function sendTelegramPhoto(chatId, rawPhoto, caption = "") {
  if (!TELEGRAM_API || !chatId) return false;
  const payload = extractPhotoPayload(rawPhoto);
  if (!payload) return false;

  try {
    if (payload.kind === "url") {
      const res = await fetch(`${TELEGRAM_API}/sendPhoto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          photo: payload.url,
          caption,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        console.error("Telegram sendPhoto (URL) error:", data);
        return false;
      }
      return true;
    }

    const formData = new FormData();
    formData.append("chat_id", String(chatId));
    if (caption) formData.append("caption", String(caption));
    const blob = new Blob([payload.buffer], { type: "image/jpeg" });
    formData.append("photo", blob, payload.filename);

    const res = await fetch(`${TELEGRAM_API}/sendPhoto`, {
      method: "POST",
      body: formData,
    });
    const data = await res.json();
    if (!data.ok) {
      console.error("Telegram sendPhoto (file) error:", data);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Telegram sendPhoto failed:", err);
    return false;
  }
}

app.post("/api/telegram/webhook", async (req, res) => {
  res.sendStatus(200);
  const message =
    req.body && (req.body.message || req.body.edited_message);
  if (!message || !message.chat) return;

  const chatId = message.chat.id;
  const incoming = String(message.text || "").trim();
  if (!incoming) return;

  if (incoming === "/start" || incoming.toLowerCase() === "menu") {
    telegramSessions.delete(chatId);
    await sendTelegramMessage(chatId, mainMenuMessage());
    return;
  }

  const session = telegramSessions.get(chatId);

  if (!session) {
    if (incoming === "1") {
      telegramSessions.set(chatId, { flow: "ride", step: "fullName", data: {} });
      await sendTelegramMessage(chatId, "የጉዞ ጥያቄ ለመመዝገብ እባክዎ ሙሉ ስምዎን ያስገቡ፦");
      return;
    }

    if (incoming === "2") {
      telegramSessions.set(chatId, { flow: "driver", step: "fullName", data: {} });
      await sendTelegramMessage(chatId, "እንደ ሾፌር ለመመዝገብ እባክዎ ሙሉ ስምዎን ያስገቡ፦");
      return;
    }

    if (incoming === "3") {
      try {
        const rides = await getAllRides();
        const recent = rides.slice(0, 5);
        if (!recent.length) {
          await sendTelegramMessage(
            chatId,
            "በአሁኑ ጊዜ የተመዘገበ የጉዞ ጥያቄ የለም። አዲስ ጉዞ ለመጠየቅ 1 ይላኩ ወይም /start ይበሉ።"
          );
          return;
        }
        const lines = recent.map(
          (r, idx) =>
            `${idx + 1}. ${r.fullName} (${r.phone}) - ${r.status || "pending"}`
        );
        await sendTelegramMessage(
          chatId,
          `የቅርብ ጉዞዎች፦\n\n${lines.join("\n")}\n\nወደ ዋና ምርጫ ለመመለስ /start ይላኩ።`
        );
      } catch (err) {
        await sendTelegramMessage(
          chatId,
          "የጉዞ ዝርዝር ማምጣት አልተቻለም። እባክዎ /start ብለው እንደገና ይሞክሩ።"
        );
      }
      return;
    }

    await sendTelegramMessage(chatId, mainMenuMessage());
    return;
  }

  if (session.flow === "ride") {
    if (session.step === "fullName") {
      session.data.fullName = incoming;
      session.step = "phone";
      await sendTelegramMessage(chatId, "እባክዎ ስልክ ቁጥርዎን ያስገቡ፦");
      return;
    }

    if (session.step === "phone") {
      session.data.phone = incoming;
      session.step = "vehicleType";
      await sendTelegramMessage(chatId, vehicleChoiceMessage());
      return;
    }

    if (session.step === "vehicleType") {
      session.data.vehicleType = mapVehicleChoice(incoming);
      session.step = "pickup";
      await sendTelegramMessage(chatId, "የመነሻ ቦታ (Pickup) ያስገቡ፦");
      return;
    }

    if (session.step === "pickup") {
      session.data.pickup = incoming;
      session.step = "dropoff";
      await sendTelegramMessage(chatId, "የመድረሻ ቦታ (Dropoff) ያስገቡ፦");
      return;
    }

    if (session.step === "dropoff") {
      session.data.dropoff = incoming;
      try {
        const ride = await createRide(session.data);
        telegramSessions.delete(chatId);
        await sendTelegramMessage(
          chatId,
          `የጉዞ ጥያቄ በስኬት ተመዝግቧል!\n` +
            `መለያ፦ ${ride.id}\n` +
            `ስም፦ ${ride.fullName}\n` +
            `ተሽከርካሪ፦ ${ride.vehicleType}\n` +
            `መነሻ፦ ${ride.pickup}\n` +
            `መድረሻ፦ ${ride.dropoff}\n\n` +
            `አዲስ ለመጀመር /start ይላኩ።`
        );
      } catch (err) {
        telegramSessions.delete(chatId);
        await sendTelegramMessage(
          chatId,
          "የጉዞ ጥያቄ ማስቀመጥ አልተቻለም። እባክዎ /start ብለው እንደገና ይሞክሩ።"
        );
      }
      return;
    }
  }

  if (session.flow === "driver") {
    if (session.step === "fullName") {
      session.data.fullName = incoming;
      session.step = "phone";
      await sendTelegramMessage(chatId, "እባክዎ የሾፌር ስልክ ቁጥር ያስገቡ፦");
      return;
    }

    if (session.step === "phone") {
      session.data.phone = incoming;
      session.step = "vehicleType";
      await sendTelegramMessage(chatId, vehicleChoiceMessage());
      return;
    }

    if (session.step === "vehicleType") {
      session.data.vehicleType = mapVehicleChoice(incoming);
      session.step = "plateNumber";
      await sendTelegramMessage(chatId, "የታርጋ ቁጥር ያስገቡ፦");
      return;
    }

    if (session.step === "plateNumber") {
      session.data.plateNumber = incoming;
      session.step = "licenseNumber";
      await sendTelegramMessage(chatId, "የመንጃ ፈቃድ ቁጥር ያስገቡ፦");
      return;
    }

    if (session.step === "licenseNumber") {
      session.data.licenseNumber = incoming;
      try {
        const driver = await createDriver({
          ...session.data,
          driverPhoto: "telegram-bot",
        });
        telegramSessions.delete(chatId);
        await sendTelegramMessage(
          chatId,
          `የሾፌር ምዝገባ በስኬት ተጠናቋል!\n` +
            `ስም፦ ${driver.fullName}\n` +
            `ስልክ፦ ${driver.phone}\n` +
            `ተሽከርካሪ፦ ${driver.vehicleType}\n` +
            `ታርጋ፦ ${driver.plateNumber}\n\n` +
            `አዲስ ለመጀመር /start ይላኩ።`
        );
      } catch (err) {
        telegramSessions.delete(chatId);
        await sendTelegramMessage(
          chatId,
          "የሾፌር ምዝገባ ማስቀመጥ አልተቻለም። እባክዎ /start ብለው እንደገና ይሞክሩ።"
        );
      }
      return;
    }
  }
});

async function registerTelegramWebhook() {
  const baseUrl =
    process.env.RENDER_EXTERNAL_URL || "https://guzo-plus-05wo.onrender.com";
  if (!TELEGRAM_API || !baseUrl) {
    console.log("TELEGRAM_BOT_TOKEN not set; skipping webhook registration.");
    return;
  }
  try {
    const webhookUrl = `${baseUrl.replace(/\/+$/, "")}/api/telegram/webhook`;
    await fetch(`${TELEGRAM_API}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: webhookUrl }),
    });
  } catch (err) {
    console.error("Failed to register Telegram webhook:", err);
  }
}

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "Guzo Plus",
    storage: ridesCol ? "mongodb" : "local-json",
    telegramConfigured: Boolean(TELEGRAM_API),
    timestamp: new Date().toISOString(),
  });
});

app.post("/api/admin/login", (req, res) => {
  const password = String((req.body && req.body.password) || "");
  if (password && password === ADMIN_PASSWORD) {
    return res.json({ ok: true, message: "ገብተዋል" });
  }
  return res.status(401).json({ ok: false, message: "የይለፍ ቃል የተሳሳተ ነው" });
});

app.get("/api/rides", async (req, res) => {
  try {
    const rides = await getAllRides();
    res.json({ ok: true, rides });
  } catch (err) {
    res.status(500).json({ ok: false, message: "የጉዞ ዝርዝር ማምጣት አልተቻለም" });
  }
});

app.post("/api/rides", async (req, res) => {
  try {
    const body = req.body || {};
    const fullName = String(body.fullName || "").trim();
    const phone = String(body.phone || "").trim();
    const pickup = String(body.pickup || "").trim();
    const dropoff = String(body.dropoff || "").trim();
    const vehicleType = String(body.vehicleType || "ባጃጅ (Bajaj)").trim();
    const attachedPhoto = String(
      body.photoUrl ||
        body.photo ||
        body.imageUrl ||
        body.image ||
        ""
    ).trim();

    if (!fullName || !phone || !pickup || !dropoff) {
      return res
        .status(400)
        .json({ ok: false, message: "እባክዎ ሁሉንም የጉዞ መረጃ በትክክል ይሙሉ" });
    }

    const ride = await createRide({
      fullName,
      phone,
      pickup,
      dropoff,
      vehicleType,
      photoUrl: attachedPhoto,
    });

    if (NOTIFY_CHAT_ID) {
      const alertText =
        `🚖 አዲስ የጉዞ ጥያቄ (ጉዞ ፕላስ)\n` +
        `• መለያ: ${ride.id || ride._id || "-"}\n` +
        `• ስም: ${ride.fullName}\n` +
        `• ስልክ: ${ride.phone}\n` +
        `• ተሽከርካሪ: ${ride.vehicleType}\n` +
        `• መነሻ: ${ride.pickup}\n` +
        `• መድረሻ: ${ride.dropoff}`;

      await sendTelegramMessage(NOTIFY_CHAT_ID, alertText);

      const photoToSend =
        attachedPhoto || ride.photoUrl || ride.photo || ride.imageUrl || "";
      if (photoToSend) {
        await sendTelegramPhoto(
          NOTIFY_CHAT_ID,
          photoToSend,
          `📸 ${ride.fullName} - ${ride.pickup} → ${ride.dropoff}`
        );
      }
    }

    res.status(201).json({ ok: true, message: "የጉዞ ጥያቄ ተመዝግቧል", ride });
  } catch (err) {
    res.status(500).json({ ok: false, message: "የጉዞ ጥያቄ መመዝገብ አልተቻለም" });
  }
});

app.post("/api/rides/:id/assign-driver", async (req, res) => {
  try {
    const rideId = String(req.params.id || "").trim();
    const driverId = String((req.body && req.body.driverId) || "").trim();
    if (!rideId || !driverId) {
      return res
        .status(400)
        .json({ ok: false, message: "የጉዞ መለያ እና የሾፌር መለያ ያስፈልጋሉ" });
    }
    const result = await assignDriverToRide(rideId, driverId);
    if (result.error) {
      return res.status(result.status || 400).json({ ok: false, message: result.error });
    }
    res.json({ ok: true, ride: result.ride });
  } catch (err) {
    res.status(500).json({ ok: false, message: "ሾፌር መመደብ አልተቻለም" });
  }
});

app.get("/api/drivers", async (req, res) => {
  try {
    const drivers = await getAllDrivers();
    res.json({ ok: true, drivers });
  } catch (err) {
    res.status(500).json({ ok: false, message: "የሾፌሮች ዝርዝር ማምጣት አልተቻለም" });
  }
});

app.post("/api/drivers", async (req, res) => {
  try {
    const body = req.body || {};
    const fullName = String(body.fullName || body.driverName || "").trim();
    const phone = String(body.phone || body.driverPhone || "").trim();
    const vehicleType = String(body.vehicleType || "").trim();
    const plateNumber = String(body.plateNumber || "").trim();
    const licenseNumber = String(body.licenseNumber || "").trim();
    const driverPhoto = String(body.driverPhoto || "").trim();

    if (!fullName || !phone || !vehicleType || !plateNumber || !licenseNumber) {
      return res.status(400).json({
        ok: false,
        message: "እባክዎ ሙሉ ስም፣ ስልክ፣ ተሽከርካሪ፣ ታርጋ እና ፈቃድ ቁጥር ያስገቡ",
      });
    }

    if (!driverPhoto) {
      return res.status(400).json({ ok: false, message: "እባክዎ የሾፌር ፎቶ ያስገቡ" });
    }

    const driver = await createDriver({
      fullName,
      phone,
      vehicleType,
      plateNumber,
      licenseNumber,
      driverPhoto,
    });

    if (NOTIFY_CHAT_ID && driverPhoto && driverPhoto !== "telegram-bot") {
      await sendTelegramPhoto(
        NOTIFY_CHAT_ID,
        driverPhoto,
        `🪪 አዲስ ሾፌር፦ ${driver.fullName} (${driver.plateNumber})`
      );
    }

    res.status(201).json({ ok: true, message: "አዲስ አሽከርካሪ በስኬት ተመዝግቧል", driver });
  } catch (err) {
    res.status(500).json({ ok: false, message: "የአሽከርካሪ ምዝገባ አልተቻለም" });
  }
});

app.get("/manifest.json", (req, res) => {
  const candidates = [
    path.join(publicDir, "manifest.json"),
    path.join(__dirname, "manifest.json"),
  ];
  const existing = candidates.find((p) => fs.existsSync(p));
  if (existing) return res.sendFile(existing);

  res.type("application/manifest+json").json({
    id: "/",
    name: "ጉዞ ፕላስ (Guzo Plus)",
    short_name: "ጉዞ ፕላስ",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    lang: "am",
    background_color: "#FFFFFF",
    theme_color: "#1B5E20",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
  });
});

app.get("/sw.js", (req, res) => {
  const candidates = [
    path.join(publicDir, "sw.js"),
    path.join(__dirname, "sw.js"),
  ];
  const existing = candidates.find((p) => fs.existsSync(p));
  if (existing) return res.sendFile(existing);

  res
    .type("application/javascript")
    .send(
      'self.addEventListener("install", () => self.skipWaiting());\n' +
        'self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));\n'
    );
});

app.get(["/", "/admin", "/index.html"], (req, res) => {
  const candidates = [
    path.join(publicDir, "index.html"),
    path.join(__dirname, "index.html"),
  ];
  const existing = candidates.find((p) => fs.existsSync(p));
  if (existing) {
    return res.sendFile(existing);
  }
  res.status(404).send("index.html not found");
});

app.listen(PORT, () => {
  console.log(`Guzo Plus server listening on port ${PORT}`);
  initDatabase();
  registerTelegramWebhook();
});
