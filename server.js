const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { Telegraf, Markup } = require('telegraf');

const app = express();
const PORT = process.env.PORT || 10000;
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || '';
const BOT_TOKEN = process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '';

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const publicDir = path.join(__dirname, 'public');
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
} else {
  app.use(express.static(__dirname));
}

// --- Web Schemas & Models ---
const rideSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  phone: { type: String, required: true },
  pickup: { type: String, required: true },
  dropoff: { type: String, required: true },
  driverId: { type: String, default: null },
  assignedDriverName: { type: String, default: null },
  assignedLicenseNumber: { type: String, default: null },
  status: { type: String, default: 'pending' },
  createdAt: { type: Date, default: Date.now }
});

const webDriverSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  phone: { type: String, required: true },
  vehicleType: { type: String, default: 'ባጃጅ' },
  plateNumber: { type: String, required: true },
  licenseNumber: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now }
});

// --- Telegram Bot Schemas & Models ---
const botDriverSchema = new mongoose.Schema({
  telegramId: { type: String, required: true, unique: true },
  name: { type: String, default: 'ሾፌር' },
  plateNumber: { type: String, required: true },
  isAvailable: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now }
});

const botTripSchema = new mongoose.Schema({
  passengerId: { type: String, required: true },
  passengerName: { type: String, default: 'ተሳፋሪ' },
  pickup: { type: String, required: true },
  destination: { type: String, required: true },
  estimatedFare: { type: Number, required: true },
  driverId: { type: String, default: null },
  driverName: { type: String, default: null },
  plateNumber: { type: String, default: null },
  status: { type: String, enum: ['pending', 'accepted', 'completed', 'cancelled'], default: 'pending' },
  createdAt: { type: Date, default: Date.now }
});

const Ride = mongoose.models.Ride || mongoose.model('Ride', rideSchema);
const WebDriver = mongoose.models.WebDriver || mongoose.model('WebDriver', webDriverSchema);
const BotDriver = mongoose.models.BotDriver || mongoose.model('BotDriver', botDriverSchema);
const BotTrip = mongoose.models.BotTrip || mongoose.model('BotTrip', botTripSchema);

// --- REST API Routes ---
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'Guzo Plus' });
});

app.get('/api/rides', async (req, res) => {
  try {
    const rides = await Ride.find().sort({ createdAt: -1 });
    res.json({ rides });
  } catch (err) {
    res.status(500).json({ message: 'የጉዞ ጥያቄዎችን ማምጣት አልተቻለም' });
  }
});

app.post('/api/rides', async (req, res) => {
  try {
    const { fullName, phone, pickup, dropoff } = req.body;
    if (!fullName || !phone || !pickup || !dropoff) {
      return res.status(400).json({ message: 'እባክዎ ሁሉንም መስኮች ይሙሉ' });
    }
    const ride = await Ride.create({ fullName, phone, pickup, dropoff });
    res.status(201).json({ message: 'የጉዞ ጥያቄዎ በተሳካ ሁኔታ ተልኳል!', ride });
  } catch (err) {
    res.status(500).json({ message: 'የጉዞ ጥያቄ መመዝገብ አልተቻለም' });
  }
});

app.get('/api/drivers', async (req, res) => {
  try {
    const drivers = await WebDriver.find().sort({ createdAt: -1 });
    res.json({ drivers });
  } catch (err) {
    res.status(500).json({ message: 'የአሽከርካሪዎችን ዝርዝር ማምጣት አልተቻለም' });
  }
});

app.post('/api/drivers', async (req, res) => {
  try {
    const { fullName, phone, vehicleType, plateNumber, licenseNumber } = req.body;
    if (!fullName || !phone || !plateNumber) {
      return res.status(400).json({ message: 'እባክዎ ስም፣ ስልክ እና ታርጋ ያስገቡ' });
    }
    const driver = await WebDriver.create({
      fullName,
      phone,
      vehicleType: vehicleType || 'ባጃጅ',
      plateNumber,
      licenseNumber: licenseNumber || ''
    });
    res.status(201).json({ message: 'አሽከርካሪ በተሳካ ሁኔታ ተመዝግቧል!', driver });
  } catch (err) {
    res.status(500).json({ message: 'የአሽከርካሪ ምዝገባ አልተሳካም' });
  }
});

app.post('/api/rides/:id/assign', async (req, res) => {
  try {
    const { driverId } = req.body;
    const driver = await WebDriver.findById(driverId);
    if (!driver) {
      return res.status(404).json({ message: 'አሽከርካሪው አልተገኘም' });
    }
    const ride = await Ride.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          driverId: String(driver._id),
          assignedDriverName: driver.fullName,
          assignedLicenseNumber: driver.licenseNumber || driver.plateNumber,
          status: 'assigned'
        }
      },
      { new: true }
    );
    if (!ride) {
      return res.status(404).json({ message: 'የጉዞ ጥያቄው አልተገኘም' });
    }
    res.json({ message: 'አሽከርካሪው በስኬት ተመድቧል', ride });
  } catch (err) {
    res.status(500).json({ message: 'አሽከርካሪ መመደብ አልተቻለም' });
  }
});

// --- Telegram Bot Logic ---
const userSessions = new Map();

function estimateFare(pickup, destination) {
  const cleanPickup = (pickup || '').trim();
  const cleanDestination = (destination || '').trim();

  if (!cleanPickup || !cleanDestination) return 150;
  if (cleanPickup.toLowerCase() === cleanDestination.toLowerCase()) return 150;

  const baseFare = 150;
  const routeFactor = (cleanPickup.length + cleanDestination.length) * 5;
  const cappedExtra = Math.min(Math.max(routeFactor, 20), 250);
  const rawFare = baseFare + cappedExtra;

  return Math.round(rawFare / 10) * 10;
}

function registerBotHandlers(bot) {
  bot.start(async (ctx) => {
    try {
      const telegramId = String(ctx.from.id);
      userSessions.delete(telegramId);

      await ctx.reply(
        '🚖 *እንኳን ወደ ጉዞ ፕላስ (Guzo Plus) በደህና መጡ!*\n\n' +
        'እባክዎ የሚፈልጉትን አማራጭ ይምረጡ፡-\n' +
        '`1 -` 🧍 የተሳፋሪ ጉዞ ማዘዝ\n' +
        '`2 -` 🚗 እንደ ሹፌር መመዝገብ / ታርጋ ማዘመን\n' +
        '`3 -` 🔄 የሹፌር ሁኔታ መቀያየር (Available / Busy)\n' +
        '`4 -` 📊 የሹፌር ገቢ እና የተጠናቀቁ ጉዞዎች',
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('❌ Error in /start:', err.message);
    }
  });

  bot.on('text', async (ctx) => {
    try {
      const telegramId = String(ctx.from.id);
      const text = (ctx.message.text || '').trim();
      const passengerName =
        [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') ||
        ctx.from.username ||
        'ተሳፋሪ';

      const session = userSessions.get(telegramId);

      if (!session) {
        if (text === '1') {
          userSessions.set(telegramId, { step: 'awaiting_pickup' });
          await ctx.reply('📍 *የመነሻ ቦታዎን ያስገቡ (ለምሳሌ፡ ቦሌ)*', { parse_mode: 'Markdown' });
          return;
        }

        if (text === '2') {
          userSessions.set(telegramId, { step: 'awaiting_plate', name: passengerName });
          await ctx.reply('🪪 *እባክዎ የሚከርሱትን የመኪና ታርጋ ቁጥር ያስገቡ*', { parse_mode: 'Markdown' });
          return;
        }

        if (text === '3') {
          const existingDriver = await BotDriver.findOne({ telegramId });
          if (!existingDriver) {
            await ctx.reply('⚠️ መጀመሪያ እንደ ሹፌር ይመዝገቡ (2 ይላኩ)።');
            return;
          }
          const nextStatus = !existingDriver.isAvailable;
          const updatedDriver = await Bot
