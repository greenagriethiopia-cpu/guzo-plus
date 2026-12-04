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
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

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
  isAvailable: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now }
});

// --- Telegram Bot Schemas & Models ---
const botDriverSchema = new mongoose.Schema({
  telegramId: { type: String, required: true, unique: true },
  name: { type: String, default: 'ሾፌር' },
  plateNumber: { type: String, required: true },
  licenseNumber: { type: String, default: '' },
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
  licenseNumber: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'accepted', 'completed', 'cancelled'], default: 'pending' },
  createdAt: { type: Date, default: Date.now }
});

const Ride = mongoose.models.Ride || mongoose.model('Ride', rideSchema);
const WebDriver = mongoose.models.WebDriver || mongoose.model('WebDriver', webDriverSchema);
const BotDriver = mongoose.models.BotDriver || mongoose.model('BotDriver', botDriverSchema);
const BotTrip = mongoose.models.BotTrip || mongoose.model('BotTrip', botTripSchema);

// --- Optional Admin Password Check ---
function checkAdminPassword(req) {
  if (!ADMIN_PASSWORD) return true;
  const provided =
    req.headers['x-admin-password'] ||
    req.body?.adminPassword ||
    req.query?.adminPassword ||
    '';
  return provided === ADMIN_PASSWORD;
}

app.post('/api/admin/login', (req, res) => {
  if (!ADMIN_PASSWORD) {
    return res.json({ ok: true, message: 'ADMIN_PASSWORD አልተዋቀረም' });
  }
  const { password } = req.body || {};
  if (!password || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ ok: false, message: 'የአስተዳደር ፓስወርድ የተሳሳተ ነው' });
  }
  return res.json({ ok: true, message: 'በተሳካ ሁኔታ ገብተዋል' });
});

// --- REST API Routes ---
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'Guzo Plus' });
});

app.get('/api/rides', async (req, res) => {
  try {
    if (req.query?.requireAuth === '1' && !checkAdminPassword(req)) {
      return res.status(401).json({ message: 'የአስተዳደር ፓስወርድ ያስፈልጋል' });
    }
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

app.patch('/api/rides/:id', async (req, res) => {
  try {
    const { status, assignedDriverName, assignedLicenseNumber } = req.body || {};
    const updateFields = {};
    if (status) updateFields.status = status;
    if (assignedDriverName !== undefined) updateFields.assignedDriverName = assignedDriverName;
    if (assignedLicenseNumber !== undefined) updateFields.assignedLicenseNumber = assignedLicenseNumber;

    const ride = await Ride.findByIdAndUpdate(
      req.params.id,
      { $set: updateFields },
      { new: true }
    );
    if (!ride) {
      return res.status(404).json({ message: 'የጉዞ ጥያቄው አልተገኘም' });
    }
    res.json({ message: 'የጉዞ ሁኔታ ተዘምኗል', ride });
  } catch (err) {
    res.status(500).json({ message: 'የጉዞ ሁኔታ ማዘመን አልተቻለም' });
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
        '`2 -` 🚗 እንደ ሹፌር መመዝገብ / ታርጋ እና መንጃ ፈቃድ ማዘመን\n' +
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
          const updatedDriver = await BotDriver.findOneAndUpdate(
            { telegramId },
            { $set: { isAvailable: nextStatus } },
            { new: true }
          );
          await ctx.reply(
            updatedDriver.isAvailable
              ? '🟢 *አሁን ዝግጁ (Available) ነዎት!* አዲስ የጉዞ ጥያቄዎች ይደርሰዎታል።'
              : '🔴 *አሁን በጉዞ ላይ / ያልተመቸ (Busy) ነዎት!*',
            { parse_mode: 'Markdown' }
          );
          return;
        }

        if (text === '4') {
          const existingDriver = await BotDriver.findOne({ telegramId });
          if (!existingDriver) {
            await ctx.reply('⚠️ መጀመሪያ እንደ ሹፌር ይመዝገቡ (2 ይላኩ)።');
            return;
          }
          const completedTrips = await BotTrip.find({
            driverId: telegramId,
            status: 'completed'
          });
          const totalCompleted = completedTrips.length;
          const totalEarnings = completedTrips.reduce(
            (sum, trip) => sum + (Number(trip.estimatedFare) || 0),
            0
          );

          await ctx.reply(
            '📊 *የሹፌር ማጠቃለያ (Guzo Plus)*\n\n' +
            `👤 ሹፌር፡ *${existingDriver.name}*\n` +
            `🚘 ታርጋ፡ *${existingDriver.plateNumber}*\n` +
            `🪪 መንጃ ፈቃድ፡ *${existingDriver.licenseNumber || 'አልተገለጸም'}*\n` +
            `📌 የአሁን ሁኔታ፡ *${existingDriver.isAvailable ? 'Available' : 'Busy'}*\n` +
            `🏁 የተጠናቀቁ ጉዞዎች፡ *${totalCompleted}*\n` +
            `💰 ግምታዊ ጠቅላላ ገቢ፡ *${totalEarnings} ብር*`,
            { parse_mode: 'Markdown' }
          );
          return;
        }

        await ctx.reply(
          'እባክዎ *1* (ተሳፋሪ)፣ *2* (ሹፌር)፣ *3* (ሁኔታ መቀያየር)፣ ወይም *4* (ሪፖርት) ይላኩ፤ ወይም /start ይጫኑ።',
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (session.step === 'awaiting_pickup') {
        if (!text) {
          await ctx.reply('⚠️ እባክዎ የመነሻ ቦታ ያስገቡ።');
          return;
        }
        userSessions.set(telegramId, { step: 'awaiting_destination', pickup: text });
        await ctx.reply('🏁 *የመድረሻ ቦታዎን ያስገቡ (ለምሳሌ፡ ፒያሳ)*', { parse_mode: 'Markdown' });
        return;
      }

      if (session.step === 'awaiting_destination') {
        if (!text) {
          await ctx.reply('⚠️ እባክዎ የመድረሻ ቦታ ያስገቡ።');
          return;
        }

        const pickup = session.pickup;
        const destination = text;
        const estimatedFare = estimateFare(pickup, destination);
        userSessions.delete(telegramId);

        const trip = await BotTrip.create({
          passengerId: telegramId,
          passengerName,
          pickup,
          destination,
          estimatedFare,
          status: 'pending'
        });

        await ctx.reply(
          '✅ *የጉዞ ጥያቄዎ ተመዝግቧል!*\n\n' +
          `📍 መነሻ፡ *${pickup}*\n` +
          `🏁 መድረሻ፡ *${destination}*\n` +
          `💰 ግምታዊ ዋጋ፡ *${estimatedFare} ብር*\n` +
          '🔍 አቅራቢያ ያሉ ሹፌሮችን እየፈለግን ነው... ሹፌር ሲቀበል ወዲያውኑ እናሳውቅዎታለን።',
          { parse_mode: 'Markdown' }
        );

        const drivers = await BotDriver.find({ isAvailable: true });
        const keyboard = Markup.inlineKeyboard([
          [Markup.button.callback('✅ ጉዞውን ተቀበል', `accept_trip_${trip._id}`)]
        ]);

        const dispatchText =
          '🚨 *አዲስ የጉዞ ጥያቄ ደርሷል!*\n\n' +
          `🧍 ተሳፋሪ፡ *${passengerName}*\n` +
          `📍 መነሻ፡ *${pickup}*\n` +
          `🏁 መድረሻ፡ *${destination}*\n` +
          `💰 ግምታዊ ዋጋ፡ *${estimatedFare} ብር*`;

        for (const drv of drivers) {
          try {
            await bot.telegram.sendMessage(drv.telegramId, dispatchText, {
              parse_mode: 'Markdown',
              ...keyboard
            });
          } catch (err) {
            console.error(`⚠️ Failed to notify driver ${drv.telegramId}:`, err.message);
          }
        }

        if (ADMIN_CHAT_ID) {
          try {
            await bot.telegram.sendMessage(
              ADMIN_CHAT_ID,
              `📢 *የአስተዳደር ማሳወቂያ (Guzo Plus)*\n\n` +
              `🧍 ተሳፋሪ፡ *${passengerName}* (\`${telegramId}\`)\n` +
              `📍 መነሻ፡ *${pickup}*\n` +
              `🏁 መድረሻ፡ *${destination}*\n` +
              `💰 ግምታዊ ዋጋ፡ *${estimatedFare} ብር*\n` +
              `🚗 ዝግጁ ሹፌሮች ብዛት፡ *${drivers.length}*`,
              { parse_mode: 'Markdown' }
            );
          } catch (err) {
            console.error('⚠️ Failed to notify admin:', err.message);
          }
        }
        return;
      }

      if (session.step === 'awaiting_plate') {
        if (!text) {
          await ctx.reply('⚠️ እባክዎ ትክክለኛ የመኪና ታርጋ ያስገቡ።');
          return;
        }

        userSessions.set(telegramId, {
          step: 'awaiting_license',
          name: session.name || passengerName,
          plateNumber: text
        });
        await ctx.reply('🪪 *አሁን ደግሞ የሾፌር መንጃ ፈቃድ ቁጥርዎን ያስገቡ*', { parse_mode: 'Markdown' });
        return;
      }

      if (session.step === 'awaiting_license') {
        if (!text) {
          await ctx.reply('⚠️ እባክዎ የሾፌር መንጃ ፈቃድ ቁጥር ያስገቡ።');
          return;
        }

        const driverName = session.name || passengerName;
        const plateNumber = session.plateNumber;
        const licenseNumber = text;
        userSessions.delete(telegramId);

        const driver = await BotDriver.findOneAndUpdate(
          { telegramId },
          {
            $set: {
              telegramId,
              name: driverName,
              plateNumber,
              licenseNumber,
              isAvailable: true
            }
          },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        await ctx.reply(
          '✅ *እንደ ሹፌር በተሳካ ሁኔታ ተመዝግበዋል!*\n\n' +
          `👤 ስም፡ *${driver.name}*\n` +
          `🚘 ታርጋ፡ *${driver.plateNumber}*\n` +
          `🪪 መንጃ ፈቃድ፡ *${driver.licenseNumber}*\n` +
          '🟢 ሁኔታ፡ *ዝግጁ (Available)*\n' +
          'አዲስ የጉዞ ጥያቄዎች ሲመጡ ወዲያውኑ ይደርሰዎታል።',
          { parse_mode: 'Markdown' }
        );

        if (ADMIN_CHAT_ID) {
          try {
            await bot.telegram.sendMessage(
              ADMIN_CHAT_ID,
              '🆕 *አዲስ ሹፌር ተመዝግቧል (Guzo Plus)*\n\n' +
              `👤 ስም፡ *${driver.name}*\n` +
              `🚘 ታርጋ፡ *${driver.plateNumber}*\n` +
              `🪪 መንጃ ፈቃድ፡ *${driver.licenseNumber}*\n` +
              `🆔 Telegram ID፡ \`${driver.telegramId}\``,
              { parse_mode: 'Markdown' }
            );
          } catch (err) {
            console.error('⚠️ Failed to notify admin about driver:', err.message);
          }
        }
      }
    } catch (err) {
      console.error('❌ Error handling message:', err.message);
      try {
        await ctx.reply('⚠️ ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ።');
      } catch (_) {}
    }
  });

  bot.action(/^accept_trip_(.+)$/, async (ctx) => {
    try {
      const tripId = ctx.match[1];
      const driverTelegramId = String(ctx.from.id);
      const driverName =
        [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') ||
        ctx.from.username ||
        'ሹፌር';

      const driver = await BotDriver.findOne({ telegramId: driverTelegramId });
      if (!driver) {
        await ctx.answerCbQuery('⚠️ ጉዞ ለመቀበል መጀመሪያ እንደ ሹፌር ይመዝገቡ።', { show_alert: true });
        return;
      }

      const claimedTrip = await BotTrip.findOneAndUpdate(
        { _id: tripId, status: 'pending' },
        {
          $set: {
            status: 'accepted',
            driverId: driverTelegramId,
            driverName: driver.name || driverName,
            plateNumber: driver.plateNumber,
            licenseNumber: driver.licenseNumber || ''
          }
        },
        { new: true }
      );

      if (!claimedTrip) {
        await ctx.answerCbQuery('⚠️ ይህ ጉዞ አስቀድሞ በሌላ ሹፌር ተቀባይነት አግኝቷል።', { show_alert: true });
        return;
      }

      await BotDriver.findOneAndUpdate(
        { telegramId: driverTelegramId },
        { $set: { isAvailable: false } }
      );

      await ctx.answerCbQuery('✅ ጉዞውን ተቀብለዋል!');
      await ctx.editMessageText(
        '✅ *ጉዞው ተቀባይነት አግኝቷል!*\n\n' +
        `🧍 ተሳፋሪ፡ *${claimedTrip.passengerName}*\n` +
        `📍 መነሻ፡ *${claimedTrip.pickup}*\n` +
        `🏁 መድረሻ፡ *${claimedTrip.destination}*\n` +
        `💰 ግምታዊ ዋጋ፡ *${claimedTrip.estimatedFare} ብር*\n` +
        `🚘 የመኪና ታርጋ፡ *${claimedTrip.plateNumber || 'አልተገለጸም'}*\n` +
        `🪪 መንጃ ፈቃድ፡ *${claimedTrip.licenseNumber || 'አልተገለጸም'}*\n` +
        '🔴 የሹፌር ሁኔታ፡ *Busy (በጉዞ ላይ)*\n\n' +
        'ጉዞውን ሲጨርሱ ወይም ሲሰርዙ ከታች ያሉትን ቁልፎች ይጠቀሙ፡-',
        {
          parse_mode: 'Markdown',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('🏁 ጉዞውን ጨርስ', `complete_trip_${claimedTrip._id}`),
              Markup.button.callback('❌ ጉዞውን ስርዝ', `cancel_trip_${claimedTrip._id}`)
            ]
          ])
        }
      );

      await bot.telegram.sendMessage(
        claimedTrip.passengerId,
        '🎉 *ሹፌር ተገኝቷል! ጉዞዎ ተቀባይነት አግኝቷል።*\n\n' +
        `👤 ሹፌር፡ *${claimedTrip.driverName}*\n` +
        `🚘 የመኪና ታርጋ፡ *${claimedTrip.plateNumber}*\n` +
        `🪪 መንጃ ፈቃድ፡ *${claimedTrip.licenseNumber || 'አልተገለጸም'}*\n` +
        `📍 መነሻ፡ *${claimedTrip.pickup}*\n` +
        `🏁 መድረሻ፡ *${claimedTrip.destination}*\n` +
        `💰 ግምታዊ ዋጋ፡ *${claimedTrip.estimatedFare} ብር*`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('❌ Error accepting trip:', err.message);
      try {
        await ctx.answerCbQuery('⚠️ ጉዞውን መቀበል አልተቻለም።');
      } catch (_) {}
    }
  });

  bot.action(/^complete_trip_(.+)$/, async (ctx) => {
    try {
      const tripId = ctx.match[1];
      const driverTelegramId = String(ctx.from.id);

      const updatedTrip = await BotTrip.findOneAndUpdate(
        { _id: tripId, driverId: driverTelegramId, status: 'accepted' },
        { $set: { status: 'completed' } },
        { new: true }
      );
const bot = BOT_TOKEN ? new Telegraf(BOT_TOKEN) : null;

async function notifyTelegram(chatId, text, extra = {}) {
  if (!bot || !chatId) return;
  try {
    await bot.telegram.sendMessage(chatId, text, {
      parse_mode: 'Markdown',
      ...extra
    });
  } catch (err) {
    console.error(`⚠️ Telegram notify error (${chatId}):`, err.message);
  }
}

// 1. በ POST /api/rides ውስጥ ride ከተፈጠረ በኋላ ይህን ያክሉ፡-
const availableDrivers = await BotDriver.find({ isAvailable: true });
const rideMsg =
  '🌐 *አዲስ የድረ-ገጽ የጉዞ ጥያቄ ደርሷል!*\n\n' +
  `🧍 ተሳፋሪ፡ *${ride.fullName}*\n` +
  `📞 ስልክ፡ *${ride.phone}*\n` +
  `📍 መነሻ፡ *${ride.pickup}*\n` +
  `🏁 መድረሻ፡ *${ride.dropoff}*`;

if (ADMIN_CHAT_ID) {
  await notifyTelegram(ADMIN_CHAT_ID, rideMsg);
}
for (const drv of availableDrivers) {
  await notifyTelegram(drv.telegramId, rideMsg);
}

// 2. በ POST /api/rides/:id/assign ውስጥ ride ከተዘመነ በኋላ ይህን ያክሉ፡-
const assignMsg =
  '✅ *የአሽከርካሪ ምደባ ተከናውኗል (Guzo Plus)*\n\n' +
  `🧍 ተሳፋሪ፡ *${ride.fullName}* (${ride.phone})\n` +
  `📍 መነሻ፡ *${ride.pickup}* → 🏁 መድረሻ፡ *${ride.dropoff}*\n` +
  `👤 የተመደበ ሹፌር፡ *${driver.fullName}*\n` +
  `🚘 ታርጋ፡ *${driver.plateNumber}* | 🪪 መንጃ ፈቃድ፡ *${driver.licenseNumber || 'አልተገለጸም'}*`;

if (ADMIN_CHAT_ID) {
  await notifyTelegram(ADMIN_CHAT_ID, assignMsg);
}
if (driver.telegramId) {
  await notifyTelegram(driver.telegramId, assignMsg);
}

      if (!updatedTrip) {
        await ctx.answerCbQuery('⚠️ ይህ ጉዞ አልተገኘም ወይም ተጠናቋል።', { show_alert: true });
        return;
      }

      await BotDriver.findOneAndUpdate(
        { telegramId: driverTelegramId },
        { $set: { isAvailable: true } }
      );

      await ctx.answerCbQuery('🏁 ጉዞው ተጠናቋል!');
      await ctx.editMessageText(
        '🏁 *ጉዞው ተጠናቋል!*\n\n' +
        `🧍 ተሳፋሪ፡ *${updatedTrip.passengerName}*\n` +
        `📍 መነሻ፡ *${updatedTrip.pickup}*\n` +
        `🏁 መድረሻ፡ *${updatedTrip.destination}*\n` +
        `💰 ክፍያ፡ *${updatedTrip.estimatedFare} ብር*\n` +
        '📌 ሁኔታ፡ *completed*\n' +
        '🟢 የሹፌር ሁኔታ፡ *Available (ዝግጁ)*',
        { parse_mode: 'Markdown' }
      );

      await bot.telegram.sendMessage(
        updatedTrip.passengerId,
        '🏁 *ጉዞዎ በሰላም ተጠናቋል!*\n\n' +
        `📍 መነሻ፡ *${updatedTrip.pickup}*\n` +
        `🏁 መድረሻ፡ *${updatedTrip.destination}*\n` +
        `💰 ክፍያ፡ *${updatedTrip.estimatedFare} ብር*\n` +
        'ስለተጠቀሙን እናመሰግናለን! ጉዞ ፕላስ።',
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('❌ Error completing trip:', err.message);
      try {
        await ctx.answerCbQuery('⚠️ ጉዞውን መጨረስ አልተቻለም።');
      } catch (_) {}
    }
  });

  bot.action(/^cancel_trip_(.+)$/, async (ctx) => {
    try {
      const tripId = ctx.match[1];
      const driverTelegramId = String(ctx.from.id);

      const cancelledTrip = await BotTrip.findOneAndUpdate(
        { _id: tripId, driverId: driverTelegramId, status: 'accepted' },
        { $set: { status: 'cancelled' } },
        { new: true }
      );

      if (!cancelledTrip) {
        await ctx.answerCbQuery('⚠️ ይህ ጉዞ አልተገኘም ወይም ተሰርዟል።', { show_alert: true });
        return;
      }

      await BotDriver.findOneAndUpdate(
        { telegramId: driverTelegramId },
        { $set: { isAvailable: true } }
      );

      await ctx.answerCbQuery('❌ ጉዞው ተሰርዟል።');
      await ctx.editMessageText(
        '❌ *ጉዞው ተሰርዟል!*\n\n' +
        `🧍 ተሳፋሪ፡ *${cancelledTrip.passengerName}*\n` +
        `📍 መነሻ፡ *${cancelledTrip.pickup}*\n` +
        `🏁 መድረሻ፡ *${cancelledTrip.destination}*\n` +
        '📌 ሁኔታ፡ *cancelled*\n' +
        '🟢 የሹፌር ሁኔታ፡ *Available (ዝግጁ)*',
        { parse_mode: 'Markdown' }
      );

      await bot.telegram.sendMessage(
        cancelledTrip.passengerId,
        '❌ *ይቅርታ! የተቀበለው ጉዞ ተሰርዟል።*\n\n' +
        `📍 መነሻ፡ *${cancelledTrip.pickup}*\n` +
        `🏁 መድረሻ፡ *${cancelledTrip.destination}*\n` +
        'እንደገና ለመጠየቅ /start ይላኩ።',
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('❌ Error cancelling trip:', err.message);
      try {
        await ctx.answerCbQuery('⚠️ ጉዞውን መስረዝ አልተቻለም።');
      } catch (_) {}
    }
  });
}

async function startBot() {
  try {
    if (!BOT_TOKEN) {
      console.log('⚠️ BOT_TOKEN ባለመኖሩ ቦቱ አልተጀመረም።');
      return;
    }

    const bot = new Telegraf(BOT_TOKEN);
    registerBotHandlers(bot);

    await bot.launch();
    console.log('🤖 ጉዞ ፕላስ (Guzo Plus) Telegram ቦት ተጀምሯል!');

    process.once('SIGINT', () => bot.stop('SIGINT'));
    process.once('SIGTERM', () => bot.stop('SIGTERM'));
  } catch (err) {
    console.error('❌ Failed to start Telegram bot:', err.message);
  }
}

// --- Start Database, Server & Bot ---
async function startServer() {
  try {
    if (MONGO_URI) {
      await mongoose.connect(MONGO_URI);
      console.log('MongoDB ተገናኝቷል (guzo_plus)');
    } else {
      console.log('⚠️ MONGO_URI አልተገኘም');
    }

    app.listen(PORT, () => {
      console.log(`Guzo Plus server listening on port ${PORT}`);
      startBot();
    });
  } catch (err) {
    console.error('❌ Server startup error:', err.message);
    process.exit(1);
  }
}

startServer();
