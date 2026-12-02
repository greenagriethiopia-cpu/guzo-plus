const express = require("express");
const path = require("path");
const fs = require("fs");
const { MongoClient } = require("mongodb");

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

const MONGODB_URI = String(
  process.env.MONGODB_URI || process.env.MONGO_URL || ""
).trim();
const MONGODB_DB_NAME = String(process.env.MONGODB_DB_NAME || "guzo_plus").trim();

const publicDir = path.join(__dirname, "public");
const dataFilePath = path.join(__dirname, "guzo-data.json");

let mongoClient = null;
let dbInstance = null;
let ridesCol = null;
let driversCol = null;
const telegramSessions = new Map();

app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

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
  try {
    if (!fs.existsSync(dataFilePath)) {
      return { rides: [], drivers: [] };
    }
    const raw = fs.readFileSync(dataFilePath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      rides: Array.isArray(parsed.rides) ? parsed.rides : [],
      drivers: Array.isArray(parsed.drivers) ? parsed.drivers : [],
    };
  } catch (err) {
    console.error("Failed to read local store:", err);
    return { rides: [], drivers: [] };
  }
}

function writeLocalStore(store) {
  try {
    fs.writeFileSync(
      dataFilePath,
      JSON.stringify(
        {
          rides: Array.isArray(store.rides) ? store.rides : [],
          drivers: Array.isArray(store.drivers) ? store.drivers : [],
        },
        null,
        2
      ),
      "utf8"
    );
  } catch (err) {
    console.error("Failed to write local store:", err);
  }
}

async function initDatabase() {
  if (!MONGODB_URI) {
    console.warn("MONGODB_URI አልተገኘም፤ የአካባቢ JSON ማከማቻ (local-json) ጥቅም ላይ ይውላል።");
    return;
  }

  try {
    mongoClient = new MongoClient(MONGODB_URI, {
      serverSelectionTimeoutMS: 10000,
    });
    await mongoClient.connect();
    dbInstance = mongoClient.db(MONGODB_DB_NAME);
    ridesCol = dbInstance.collection("rides");
    driversCol = dbInstance.collection("drivers");

    await ridesCol.createIndex({ createdAt: -1 }).catch(() => {});
    await driversCol.createIndex({ createdAt: -1 }).catch(() => {});

    console.log(`MongoDB ተገናኝቷል (${MONGODB_DB_NAME})`);
  } catch (err) {
    console.error("MongoDB ማገናኘት አልተቻለም፤ ወደ local-json ይቀጥላል:", err.message);
    ridesCol = null;
    driversCol = null;
  }
}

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
    return { error: "አሽከርካሪ አልተገኘም", status: 404 };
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

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "Guzo Plus",
    storage: ridesCol ? "mongodb" : "local-json",
    telegramConfigured: Boolean(TELEGRAM_API),
    timestamp: new Date().toISOString(),
  });
});

app.get("/manifest.json", (req, res) => {
  res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
  res.json({
    name: "ጉዞ ፕላስ - Guzo Plus",
    short_name: "ጉዞ ፕላስ",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#FFFFFF",
    theme_color: "#1B5E20",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
    ],
  });
});

if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
}
app.use(express.static(__dirname));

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

app.listen(PORT, async () => {
  console.log(`Guzo Plus server listening on port ${PORT}`);
  await initDatabase();
});
