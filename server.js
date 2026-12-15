
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const { Telegraf, Markup } = require('telegraf');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PIN = (process.env.ADMIN_PIN || '1234').trim();

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files (index.html, manifest.json, sw.js, icon, etc.)
app.use(express.static(__dirname));

// --- Menu Labels ---
const MENU_LABELS = {
  REQUEST_RIDE: '🚖 ጉዞ ይጠይቁ / Request Ride',
  SHARED_RIDE: '🤝 ጉዞ ያጋሩ / Shared Ride',
  BECOME_DRIVER: '🕵️‍♂️ ሹፌር ይሁኑ / Become a Driver',
  ABOUT: 'ℹ️ ስለ አገልግሎቱ / About',
  SUPPORT: '📞 እርዳታ / Support'
};

const ALL_MENU_TEXTS = new Set(Object.values(MENU_LABELS));

function mainKeyboard() {
  return Markup.keyboard([
    [MENU_LABELS.REQUEST_RIDE, MENU_LABELS.SHARED_RIDE],
    [MENU_LABELS.BECOME_DRIVER],
    [MENU_LABELS.ABOUT, MENU_LABELS.SUPPORT]
  ]).resize();
}

// --- MongoDB Schema & Connection ---
const bookingSchema = new mongoose.Schema({
  pickup: { type: String, required: true },
  dropoff: { type: String, required: true },
  rideType: { type: String, default: 'የጋራ ጉዞ' },
  price: { type: Number, default: 150 },
  phone: { type: String, required: true },
  source: { type: String, default: 'web' },
  status: { type: String, default: 'pending' },
  assignedDriver: { type: String, default: '' },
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
    '🚖🍔 እንኳን ወደ ጉዞ ፖፕለስ (Guzo Poplus) በደህና መጡ!\n\n' +
    'የጋራ ጉዞ፣ የግል ጉዞ፣ የቤተሰብ ቫን እና የምግብ ድሊቬሪ በቀላሉ ያዝዙ። እንዲሁም በበተን ስልክ በSMS (ጉዞ ... / ምግብ ...) ማዘዝ ይችላሉ።',
    mainKeyboard()
  );
});

bot.command('admin', async (ctx) => {
  await saveAdminChat(ctx.chat.id);
  ctx.reply(`✅ የአስተዳዳሪ ማሳወቂያ ተመዝግቧል (Chat ID: ${ctx.chat.id})`, mainKeyboard());
});

bot.hears(MENU_LABELS.ABOUT, (ctx) => {
  ctx.reply(
    'ℹ️ ስለ ጉዞ ፖፕለስ (Guzo Poplus)\n\n' +
    '• የጋራ ጉዞ (Shared Ride)፡ ተመሳሳይ መስመር ከሚጓዙ ጋር ወጪ በመጋራት በዝቅተኛ ዋጋ ይጓዙ።\n' +
    '• የግል ጉዞ እና የቤተሰብ ቫን፡ በምቾት እና በፍጥነት ይጓዙ።\n' +
    '• የምግብ ድሊቬሪ፡ ከምግብ ቤት ወደ ቤትዎ ወይም ቢሮዎ ፈጣን ማድረስ።\n' +
    '• በተን ስልክ (SMS)፡ ስማርት ስልክ ባይኖርዎትም በSMS ትዕዛዝ መላክ ይችላሉ።',
    mainKeyboard()
  );
});

bot.hears(MENU_LABELS.SUPPORT, (ctx) => {
  ctx.reply(
    '📞 ድጋፍ / Support\n\n' +
    'ለማንኛውም ጥያቄ ወይም ድጋፍ፦\n' +
    '• ስልክ፡ 251923579382\n' +
    '• ኢሜል፡ guzopoplus@gmail.com\n' +
    '• ድረ-ገጽ፡ https://guzo-plus-05wo.onrender.com',
    mainKeyboard()
  );
});

bot.hears(MENU_LABELS.REQUEST_RIDE, (ctx) => {
  ctx.reply(
    '🚖 ጉዞ ወይም ምግብ ድሊቬሪ ያዝዙ\n\n' +
    'ለጉዞ ወይም ለምግብ ድሊቬሪ ትዕዛዝ በድረ-ገጹ ይግቡ፦\n' +
    'https://guzo-plus-05wo.onrender.com\n\n' +
    'ወይም በSMS፡ "ጉዞ [መነሻ] [መድረሻ]" ወይም "ምግብ [ምግብ ቤት] [መድረሻ] [ዝርዝር]" ይላኩ።',
    mainKeyboard()
  );
});

bot.hears(MENU_LABELS.SHARED_RIDE, (ctx) => {
  ctx.reply(
    '👥 የጋራ ጉዞ (Shared Ride)\n\n' +
    'ተመሳሳይ መስመር ከሚጓዙ ጋር ወጪ በመጋራት (መነሻ 150 ብር) በተመጣጣኝ ዋጋ ይጓዙ፦\n' +
    'https://guzo-plus-05wo.onrender.com',
    mainKeyboard()
  );
});

bot.hears(MENU_LABELS.BECOME_DRIVER, (ctx) => {
  ctx.reply(
    '🚗 ሹፌር / ድሊቬሪ ይሁኑ\n\n' +
    'የራስዎ መኪና ወይም ሞተር/ድሊቬሪ ካለዎት በቀላሉ ተመዝግበው ገቢ ያግኙ፦\n' +
    'https://guzo-plus-05wo.onrender.com',
    mainKeyboard()
  );
});

bot.on('text', (ctx) => {
  const txt = (ctx.message.text || '').trim();
  if (txt.startsWith('/') || ALL_MENU_TEXTS.has(txt)) {
    return;
  }
  ctx.reply(
    '👇 ከታች ካሉት አዝራሮች ይምረጡ ወይም በድረ-ገጹ ይግቡ፡ https://guzo-plus-05wo.onrender.com',
    mainKeyboard()
  );
});


  bot.launch()
    .then(() => console.log('Telegram bot launched'))
    .catch((err) => console.error('Telegram bot launch error:', err.message));

  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));
}

// --- Health & Admin Auth Routes ---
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

app.post('/api/admin/verify', (req, res) => {
  const pin = String((req.body && req.body.pin) || '').trim();
  if (pin && pin === ADMIN_PIN) {
    return res.json({ ok: true });
  }
  return res.status(401).json({ ok: false, error: 'የተሳሳተ PIN ቁጥር ነው።' });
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

    if (ALL_MENU_TEXTS.has(pickup) || ALL_MENU_TEXTS.has(dropoff)) {
      return res.status(400).json({
        ok: false,
        error: 'የሜኑ ምርጫ ጽሑፍ እንደ ጉዞ መነሻ/መድረሻ አይመዘገብም።'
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
      `🚖 አዲስ የጉዞ ትዕዛዝ (${source})!\n` +
      `📍 መነሻ: ${pickup}\n` +
      `🎯 መድረሻ: ${dropoff}\n` +
      `🚘 አይነት: ${rideType}\n` +
      `💰 ዋጋ: ${price} ብር\n` +
      `📞 ስልክ: ${phone}\n` +
      `📌 ሁኔታ: pending`
    );

    return res.status(201).json({ ok: true, booking: savedBooking });
  } catch (err) {
    console.error('POST /api/bookings error:', err);
    return res.status(500).json({ ok: false, error: err.message || 'የሰርቨር ስህተት ተፈጥሯል።' });
  }
});
// --- በተን ስልክ (SMS) የጉዞ እና የምግብ ድሊቬሪ ትዕዛዝ መቀበያ ---
app.post('/api/sms-booking', async (req, res) => {
  try {
    const senderPhone = String(req.body.from || req.body.phone || '').trim();
    const rawText = String(req.body.text || req.body.message || '').trim();

    if (!senderPhone || !rawText) {
      return res.status(400).json({ ok: false, error: 'ስልክ ቁጥር እና መልዕክት ያስፈልጋል።' });
    }

    const isFoodSms = /^(ምግብ|food)\s+/i.test(rawText);
    const cleaned = rawText.replace(/^(ጉዞ|guzo|ምግብ|food)\s+/i, '').trim();
    const parts = cleaned.split(/\s+/);

    if (parts.length < 2) {
      return res.status(400).json({
        ok: false,
        error: 'ትክክለኛ ቅርጸት፡ ጉዞ [መነሻ] [መድረሻ] ወይም ምግብ [ምግብ ቤት] [መድረሻ] [ዝርዝር]'
      });
    }

    const pickup = parts[0];
    const dropoff = parts[1];
    const extraNote = parts.slice(2).join(' ');
    const rideType = isFoodSms
      ? `የምግብ ድሊቬሪ (SMS)${extraNote ? ' — ' + extraNote : ''}`
      : 'የጋራ ጉዞ (SMS)';
    const price = isFoodSms ? 120 : 150;
    const source = isFoodSms ? 'sms-food-delivery' : 'sms-feature-phone';

    let savedBooking;
    if (dbConnected) {
      savedBooking = await Booking.create({
        pickup,
        dropoff,
        rideType,
        price,
        phone: senderPhone,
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
        phone: senderPhone,
        source,
        status: 'pending',
        createdAt: new Date()
      };
      memoryBookings.unshift(savedBooking);
    }

    const headerEmoji = isFoodSms ? '🍔 አዲስ የምግብ ድሊቬሪ (SMS)!' : '📟 አዲስ የበተን ስልክ (SMS) ጉዞ!';
    await notifyAdmins(
      `${headerEmoji}\n` +
      `📍 መነሻ: ${pickup}\n` +
      `🎯 መድረሻ: ${dropoff}\n` +
      (extraNote ? `📝 ዝርዝር: ${extraNote}\n` : '') +
      `📞 ስልክ: ${senderPhone}\n` +
      `💰 መነሻ ዋጋ: ${price} ብር`
    );

    return res.status(201).json({
      ok: true,
      replySms: `ጉዞ ፖፕለስ: የ${isFoodSms ? 'ምግብ ድሊቬሪ' : 'ጉዞ'} ትዕዛዝዎ (${pickup} -> ${dropoff}) ተመዝግቧል። በቅርቡ እንደውልልዎታለን።`,
      booking: savedBooking
    });
  } catch (err) {
    console.error('POST /api/sms-booking error:', err);
    return res.status(500).json({ ok: false, error: err.message });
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

app.patch('/api/bookings/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const status = (req.body.status || '').trim();
    const assignedDriver = (req.body.assignedDriver || '').trim();

    if (!status) {
      return res.status(400).json({ ok: false, error: 'አዲስ ሁኔታ (status) ያስፈልጋል።' });
    }

    let updated = null;
    if (dbConnected && mongoose.Types.ObjectId.isValid(id)) {
      const updateFields = { status };
      if (assignedDriver) updateFields.assignedDriver = assignedDriver;
      updated = await Booking.findByIdAndUpdate(id, updateFields, { new: true });
    } else {
      const item = memoryBookings.find(b => String(b._id) === String(id));
      if (item) {
        item.status = status;
        if (assignedDriver) item.assignedDriver = assignedDriver;
        updated = item;
      }
    }

    if (!updated) {
      return res.status(404).json({ ok: false, error: 'ጉዞው አልተገኘም።' });
    }

    await notifyAdmins(
      `🔄 የጉዞ ሁኔታ ተቀይሯል!\n` +
      `📍 መስመር: ${updated.pickup} ➝ ${updated.dropoff}\n` +
      `📞 ስልክ: ${updated.phone}\n` +
      `📌 አዲስ ሁኔታ: ${updated.status}` +
      (updated.assignedDriver ? `\n🚗 ሹፌር: ${updated.assignedDriver}` : '')
    );

    return res.json({ ok: true, booking: updated });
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
      `🚗 አዲስ የሹፌር ምዝገባ (${source})!\n` +
      `👤 ስም: ${name}\n` +
      `📞 ስልክ: ${phone}\n` +
      `🚘 ታርጋ: ${plateNumber}\n` +
      `🪪 ፈቃድ: ${licenseNumber}` +
      (carModel ? `\n🚙 መኪና: ${carModel}` : '') +
      `\n📌 ሁኔታ: available`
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

app.patch('/api/drivers/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const status = (req.body.status || '').trim();
    if (!status) {
      return res.status(400).json({ ok: false, error: 'አዲስ ሁኔታ (status) ያስፈልጋል።' });
    }

    let updated = null;
    if (dbConnected && mongoose.Types.ObjectId.isValid(id)) {
      updated = await Driver.findByIdAndUpdate(id, { status }, { new: true });
    } else {
      const item = memoryDrivers.find(d => String(d._id) === String(id));
      if (item) {
        item.status = status;
        updated = item;
      }
    }

    if (!updated) {
      return res.status(404).json({ ok: false, error: 'ሹፌሩ አልተገኘም።' });
    }

    await notifyAdmins(
      `🚖 የሹፌር ሁኔታ ተቀይሯል!\n` +
      `👤 ስም: ${updated.name}\n` +
      `🚘 ታርጋ: ${updated.plateNumber}\n` +
      `📌 አዲስ ሁኔታ: ${updated.status}`
    );

    return res.json({ ok: true, driver: updated });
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
