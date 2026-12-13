const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const { Telegraf } = require('telegraf');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files (index.html, manifest.json, sw.js, icon, etc.)
app.use(express.static(__dirname));

// --- MongoDB Schema & Connection ---
const bookingSchema = new mongoose.Schema({
  pickup: { type: String, required: true },
  dropoff: { type: String, required: true },
  rideType: { type: String, default: 'የጋራ ጉዞ' },
  price: { type: Number, default: 150 },
  phone: { type: String, required: true },
  source: { type: String, default: 'web' },
  status: { type: String, default: 'pending' },
  createdAt: { type: Date, default: Date.now }
});

const driverSchema = new mongoose.Schema({
  name: { type: String, required: true },
  phone: { type: String, required: true },
  plateNumber: { type: String, required: true },
  licenseNumber: { type: String, required: true },
  carModel: { type: String, default: '' },
  source: { type: String, default: 'web' },
  status: { type: String, default: 'available' },
  createdAt: { type: Date, default: Date.now }
});

const adminRecipientSchema = new mongoose.Schema({
  chatId: { type: String, required: true, unique: true },
  registeredAt: { type: Date, default: Date.now }
});

const Booking = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
const Driver = mongoose.models.Driver || mongoose.model('Driver', driverSchema);
const AdminRecipient = mongoose.models.AdminRecipient || mongoose.model('AdminRecipient', adminRecipientSchema);

const MONGO_URI = (process.env.MONGO_URI || process.env.MONGODB_URI || '').trim();
let dbConnected = false;

// Fallback in-memory storage if MongoDB is temporarily disconnected
const memoryBookings = [];
const memoryDrivers = [];
const memoryAdminChats = new Set();

if (MONGO_URI) {
  mongoose.connect(MONGO_URI)
    .then(async () => {
      dbConnected = true;
      console.log('MongoDB connected');
      try {
        await mongoose.connection.db.collection('drivers').dropIndex('telegramId_1');
        console.log('Dropped old telegramId_1 index successfully');
      } catch (e) {
        console.log('dropIndex note:', e.message);
      }
    })
    .catch((err) => {
      dbConnected = false;
      console.error('MongoDB connection error:', err.message);
    });
}

// Seed env ADMIN_CHAT_ID / TELEGRAM_CHAT_ID if provided
const ENV_ADMIN_ID = (process.env.ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim();
if (ENV_ADMIN_ID) {
  memoryAdminChats.add(String(ENV_ADMIN_ID));
}

// --- Telegram Bot Setup ---
const BOT_TOKEN = (process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
let bot = null;

if (BOT_TOKEN) {
  bot = new Telegraf(BOT_TOKEN);

  async function saveAdminChat(chatId) {
    const idStr = String(chatId);
    memoryAdminChats.add(idStr);
    if (dbConnected) {
      try {
        await AdminRecipient.updateOne(
          { chatId: idStr },
          { $setOnInsert: { chatId: idStr } },
          { upsert: true }
        );
      } catch (e) {
        console.error('Failed saving admin chat to DB:', e.message);
      }
    }
  }

  bot.start((ctx) => {
    ctx.reply(
      '🚖 እንኳን ወደ ጉዞ ፖፕለስ (Guzo Poplus) በደህና መጡ!\n\n' +
      'ትዕዛዞች፡\n' +
      '• /admin — የአስተዳዳሪ ማሳወቂያ ለመቀበል ይመዝገቡ'
    );
  });

  bot.command('admin', async (ctx) => {
    await saveAdminChat(ctx.chat.id);
    ctx.reply(`✅ የአስተዳዳሪ ቴሌግራም ተመዝግቧል! (Chat ID: ${ctx.chat.id})`);
  });

  bot.launch()
    .then(() => console.log('Telegram bot launched'))
    .catch((err) => console.error('Telegram bot launch error:', err.message));

  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));
}

async function getAllAdminChatIds() {
  const ids = new Set(memoryAdminChats);
  if (ENV_ADMIN_ID) ids.add(String(ENV_ADMIN_ID));
  if (dbConnected) {
    try {
      const docs = await AdminRecipient.find({});
      docs.forEach(d => d.chatId && ids.add(String(d.chatId)));
    } catch (e) {
      console.error('Error reading admin recipients:', e.message);
    }
  }
  return Array.from(ids);
}

async function notifyAdmins(text) {
  if (!bot) return;
  const chatIds = await getAllAdminChatIds();
  for (const chatId of chatIds) {
    try {
      await bot.telegram.sendMessage(chatId, text);
    } catch (err) {
      console.error(`Failed sending Telegram message to ${chatId}:`, err.message);
    }
  }
}

// --- Health Route ---
app.get('/health', async (req, res) => {
  const adminIds = await getAllAdminChatIds();
  res.json({
    ok: true,
    service: 'guzo-poplus-api',
    dbConnected,
    botEnabled: Boolean(bot),
    adminRecipientsCount: adminIds.length
  });
});

// --- Bookings Routes ---
app.post('/api/bookings', async (req, res) => {
  try {
    const pickup = (req.body.pickup || '').trim();
    const dropoff = (req.body.dropoff || '').trim();
    const phone = (req.body.phone || req.body.passengerPhone || '').trim();
    const rideType = (req.body.rideType || 'የጋራ ጉዞ').trim();
    const price = Number(req.body.price || 150);
    const source = (req.body.source || 'web').trim();

    if (!pickup || !dropoff || !phone) {
      return res.status(400).json({
        ok: false,
        error: 'እባክዎ መነሻ ቦታ፣ መድረሻ ቦታ እና ስልክ ቁጥር በትክክል ያስገቡ።'
      });
    }

    let savedBooking;
    if (dbConnected) {
      savedBooking = await Booking.create({
        pickup,
        dropoff,
        rideType,
        price,
        phone,
        source,
        status: 'pending'
      });
    } else {
      savedBooking = {
        _id: String(Date.now()),
        pickup,
        dropoff,
        rideType,
        price,
        phone,
        source,
        status: 'pending',
        createdAt: new Date()
      };
      memoryBookings.unshift(savedBooking);
    }

    await notifyAdmins(
      `🚖 አዲስ የጉዞ ትዕዛዝ (ከድረ-ገጽ)!\n` +
      `📍 መነሻ: ${pickup}\n` +
      `🎯 መድረሻ: ${dropoff}\n` +
      `🚘 አይነት: ${rideType}\n` +
      `💰 ዋጋ: ${price} ብር\n` +
      `📞 ስልክ: ${phone}`
    );

    return res.status(201).json({ ok: true, booking: savedBooking });
  } catch (err) {
    console.error('POST /api/bookings error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'የሰርቨር ስህተት ተፈጥሯል።' });
  }
});

app.get('/api/bookings', async (req, res) => {
  try {
    if (dbConnected) {
      const list = await Booking.find({}).sort({ createdAt: -1 }).limit(50);
      return res.json({ ok: true, bookings: list });
    }
    return res.json({ ok: true, bookings: memoryBookings });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Drivers Routes ---
app.post('/api/drivers', async (req, res) => {
  try {
    const name = (req.body.name || '').trim();
    const phone = (req.body.phone || '').trim();
    const plateNumber = (req.body.plateNumber || '').trim();
    const licenseNumber = (req.body.licenseNumber || '').trim();
    const carModel = (req.body.carModel || '').trim();
    const source = (req.body.source || 'web').trim();

    if (!name || !phone || !plateNumber || !licenseNumber) {
      return res.status(400).json({
        ok: false,
        error: 'እባክዎ ስም፣ ስልክ፣ ታርጋ እና መንጃ ፈቃድ ቁጥር ያስገቡ።'
      });
    }

    let savedDriver;
    if (dbConnected) {
      savedDriver = await Driver.create({
        name,
        phone,
        plateNumber,
        licenseNumber,
        carModel,
        source,
        status: 'available'
      });
    } else {
      savedDriver = {
        _id: String(Date.now()),
        name,
        phone,
        plateNumber,
        licenseNumber,
        carModel,
        source,
        status: 'available',
        createdAt: new Date()
      };
      memoryDrivers.unshift(savedDriver);
    }

    await notifyAdmins(
      `🚗 አዲስ የሹፌር ምዝገባ (ከድረ-ገጽ)!\n` +
      `👤 ስም: ${name}\n` +
      `📞 ስልክ: ${phone}\n` +
      `🚘 ታርጋ: ${plateNumber}\n` +
      `🪪 ፈቃድ: ${licenseNumber}` +
      (carModel ? `\n🚙 መኪና: ${carModel}` : '')
    );

    return res.status(201).json({ ok: true, driver: savedDriver });
  } catch (err) {
    console.error('POST /api/drivers error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'የሰርቨር ስህተት ተፈጥሯል።' });
  }
});

app.get('/api/drivers', async (req, res) => {
  try {
    if (dbConnected) {
      const list = await Driver.find({}).sort({ createdAt: -1 }).limit(50);
      return res.json({ ok: true, drivers: list });
    }
    return res.json({ ok: true, drivers: memoryDrivers });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Fallback to index.html for frontend routes ---
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Guzo Poplus server running on port ${PORT}`);
});
