const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const { Telegraf, Markup } = require('telegraf');

const app = express();
const PORT = process.env.PORT || 10000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '1234';
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || '';
const MONGO_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  process.env.DATABASE_URL ||
  '';

let dbConnected = false;

async function connectDB() {
  if (!MONGO_URI) {
    console.warn('MONGODB_URI / MONGO_URI is not set');
    return;
  }
  try {
    await mongoose.connect(MONGO_URI);
    dbConnected = true;
    console.log('MongoDB Atlas connected');
  } catch (err) {
    dbConnected = false;
    console.error('MongoDB connection failed:', err.message);
  }
}

mongoose.connection.on('connected', () => {
  dbConnected = true;
});

mongoose.connection.on('disconnected', () => {
  dbConnected = false;
});

const bookingSchema = new mongoose.Schema(
  {
    pickup: { type: String, required: true, trim: true },
    dropoff: { type: String, required: true, trim: true },
    rideType: {
      type: String,
      enum: ['shared', 'private', 'delivery'],
      default: 'shared',
    },
    phone: { type: String, required: true, trim: true },
    fare: { type: Number, required: true, default: 150 },
    status: {
      type: String,
      enum: ['pending', 'assigned', 'completed', 'cancelled'],
      default: 'pending',
    },
  },
  { timestamps: true }
);

const rideDriverSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    licenseNumber: { type: String, required: true, trim: true },
    vehicle: { type: String, required: true, trim: true },
    telegramId: { type: String, default: null },
    available: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const Booking =
  mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
const RideDriver =
  mongoose.models.RideDriver || mongoose.model('RideDriver', rideDriverSchema);

const FARE_RATES = {
  shared: 150,
  private: 350,
  delivery: 220,
};

const BUTTON_LABELS = {
  REQUEST_RIDE: '🚖 ጉዞ ይጠይቁ / Request Ride',
  SHARED_RIDE: '🤝 ጉዞ ያጋሩ / Shared Ride',
  BECOME_DRIVER: '🧑‍✈️ ሹፌር ይሁኑ / Become a Driver',
  ABOUT: 'ℹ️ ስለ አገልግሎቱ / About',
  SUPPORT: '📞 እርዳታ / Support',
};

const ALL_BUTTON_VALUES = new Set(Object.values(BUTTON_LABELS));

const mainMenuKeyboard = Markup.keyboard([
  [BUTTON_LABELS.REQUEST_RIDE, BUTTON_LABELS.SHARED_RIDE],
  [BUTTON_LABELS.BECOME_DRIVER],
  [BUTTON_LABELS.ABOUT, BUTTON_LABELS.SUPPORT],
]).resize();

let bot = null;
const userSessions = new Map();

function estimateBotFare(pickup, destination, rideMode = 'shared') {
  const cleanPickup = (pickup || '').trim();
  const cleanDest = (destination || '').trim();
  let fare = 150;

  if (
    cleanPickup &&
    cleanDest &&
    cleanPickup.toLowerCase() !== cleanDest.toLowerCase()
  ) {
    const routeFactor = (cleanPickup.length + cleanDest.length) * 6;
    const cappedExtra = Math.min(Math.max(routeFactor, 30), 300);
    fare = Math.round((150 + cappedExtra) / 10) * 10;
  }

  return rideMode === 'private' ? fare + 150 : fare;
}

async function notifyDriversAndAdmin(booking, passengerLabel = 'ተሳፋሪ (ድረ-ገጽ)') {
  if (!bot) return;

  const drivers = await RideDriver.find({
    available: true,
    telegramId: { $nin: [null, ''] },
  });

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback(
        '✅ ጉዞውን ተቀበል',
        `accept_booking_${booking._id}`
      ),
    ],
  ]);

  const alertText =
    `🚨 *አዲስ የጉዞ ፖፕለስ የጉዞ ትዕዛዝ!*\n` +
    `👤 ተሳፋሪ፡ *${passengerLabel}*\n` +
    `📍 መነሻ፡ *${booking.pickup}*\n` +
    `🏁 መድረሻ፡ *${booking.dropoff}*\n` +
    `📞 ስልክ፡ *${booking.phone}*\n` +
    `💵 ዋጋ፡ *${booking.fare} ብር*`;

  for (const drv of drivers) {
    try {
      await bot.telegram.sendMessage(String(drv.telegramId).trim(), alertText, {
        parse_mode: 'Markdown',
        ...keyboard,
      });
    } catch (e) {
      console.error('Driver notify failed:', drv.telegramId, e.message);
    }
  }

  if (ADMIN_CHAT_ID) {
    try {
      await bot.telegram.sendMessage(String(ADMIN_CHAT_ID).trim(), alertText, {
        parse_mode: 'Markdown',
        ...keyboard,
      });
    } catch (e) {
      console.error('Admin chat notify failed:', e.message);
    }
  }
}

async function startRideFlow(ctx, telegramId, rideMode) {
  userSessions.set(telegramId, { step: 'awaiting_pickup', rideMode });
  await ctx.reply('📍 እባክዎ *መነሻ* ቦታ ያስገቡ (ለምሳሌ፡ ጎተራ):', {
    parse_mode: 'Markdown',
  });
}

async function startDriverFlow(ctx, telegramId, passengerName) {
  userSessions.set(telegramId, { step: 'awaiting_plate', passengerName });
  await ctx.reply(
    '🚗 እባክዎ *የተሽከርካሪ ሰሌዳ ቁጥር (ታርጋ)* ያስገቡ (ለምሳሌ፡ 3-AA-12345):',
    { parse_mode: 'Markdown' }
  );
}

if (BOT_TOKEN) {
  bot = new Telegraf(BOT_TOKEN);

  bot.start(async (ctx) => {
    const telegramId = String(ctx.from.id);
    userSessions.delete(telegramId);
    await ctx.reply(
      '🚖 *እንኳን ወደ ጉዞ ፖፕለስ በደህና መጡ!*\n' +
        'እባክዎ የሚፈልጉትን አማራጭ ይምረጡ፦\n' +
        '1 - 🧍‍♂️ የተሳፋሪ ጉዞ ማዘዝ\n' +
        '2 - 🚗 እንደ ሹፌር መመዝገብ / ታርጋ እና መንጃ ፈቃድ ማዘመን\n' +
        '3 - 🔄 የሹፌር ሁኔታ መቀያየር (Available / Busy)\n' +
        '4 - 📊 የሹፌር ገቢ እና የተጠናቀቁ ጉዞዎች',
      { parse_mode: 'Markdown', ...mainMenuKeyboard }
    );
  });

  bot.on('text', async (ctx) => {
    try {
      const telegramId = String(ctx.from.id);
      const text = (ctx.message.text || '').trim();
      const passengerName =
        [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') ||
        ctx.from.username ||
        'ተሳፋሪ';

      if (ALL_BUTTON_VALUES.has(text)) {
        userSessions.delete(telegramId);

        if (text === BUTTON_LABELS.REQUEST_RIDE) {
          await startRideFlow(ctx, telegramId, 'private');
          return;
        }

        if (text === BUTTON_LABELS.SHARED_RIDE) {
          await startRideFlow(ctx, telegramId, 'shared');
          return;
        }

        if (text === BUTTON_LABELS.BECOME_DRIVER) {
          await startDriverFlow(ctx, telegramId, passengerName);
          return;
        }

        if (text === BUTTON_LABELS.ABOUT) {
          await ctx.reply(
            'ℹ️ *ጉዞ ፖፕለስ* — የከተማ የጋራ እና የግል ጉዞ አገልግሎት፣ የሹፌር ምዝገባ እና ፈጣን የትዕዛዝ ማስተናገጃ።',
            { parse_mode: 'Markdown', ...mainMenuKeyboard }
          );
          return;
        }

        if (text === BUTTON_LABELS.SUPPORT) {
          await ctx.reply(
            '📞 *የጉዞ ፖፕለስ እርዳታ*\nስልክ፡ *0923579382*\nእርዳታ ለማግኘት ይደውሉ ወይም */start* ይላኩ።',
            { parse_mode: 'Markdown', ...mainMenuKeyboard }
          );
          return;
        }
      }

      const session = userSessions.get(telegramId);

      if (!session) {
        if (text === '1') {
          await startRideFlow(ctx, telegramId, 'shared');
          return;
        }

        if (text === '2') {
          await startDriverFlow(ctx, telegramId, passengerName);
          return;
        }

        if (text === '3') {
          const existingDriver = await RideDriver.findOne({ telegramId });
          if (!existingDriver) {
            await ctx.reply(
              '⚠️ በመጀመሪያ እንደ ሹፌር ይመዝገቡ (አማራጭ *2* ወይም *🧑‍✈️ ሹፌር ይሁኑ* ይጫኑ)።',
              { parse_mode: 'Markdown', ...mainMenuKeyboard }
            );
            return;
          }

          const updated = await RideDriver.findOneAndUpdate(
            { telegramId },
            { $set: { available: !existingDriver.available } },
            { new: true }
          );

          await ctx.reply(
            updated.available
              ? '🟢 አሁን *Available (ዝግጁ)* ነዎት — የጉዞ ጥሪዎች ይደርስዎታል።'
              : '🔴 አሁን *Busy (ስራ ላይ)* ነዎት።',
            { parse_mode: 'Markdown', ...mainMenuKeyboard }
          );
          return;
        }

        if (text === '4') {
          const existingDriver = await RideDriver.findOne({ telegramId });
          if (!existingDriver) {
            await ctx.reply(
              '⚠️ በመጀመሪያ እንደ ሹፌር ይመዝገቡ (አማራጭ *2* ወይም *🧑‍✈️ ሹፌር ይሁኑ* ይጫኑ)።',
              { parse_mode: 'Markdown', ...mainMenuKeyboard }
            );
            return;
          }

          const completedTrips = await Booking.find({ status: 'completed' });
          const totalEarnings = completedTrips.reduce(
            (sum, t) => sum + (Number(t.fare) || 0),
            0
          );

          await ctx.reply(
            `📊 *የጉዞ ፖፕለስ የሹፌር መረጃ*\n` +
              `👤 ስም፡ *${existingDriver.name}*\n` +
              `🚗 ተሽከርካሪ፡ *${existingDriver.vehicle}*\n` +
              `🪪 መንጃ ፈቃድ፡ *${existingDriver.licenseNumber || 'አልተገለጸም'}*\n` +
              `📌 ሁኔታ፡ *${existingDriver.available ? '🟢 Available' : '🔴 Busy'}*\n` +
              `✅ የተጠናቀቁ ጉዞዎች፡ *${completedTrips.length}*\n` +
              `💰 ጠቅላላ ገቢ፡ *${totalEarnings} ብር*`,
            { parse_mode: 'Markdown', ...mainMenuKeyboard }
          );
          return;
        }

        await ctx.reply(
          '🚖 *ጉዞ ፖፕለስ* — እባክዎ ከታች ያሉትን አዝራሮች ይጠቀሙ ወይም *1*፣ *2*፣ *3*፣ *4* ይምረጡ።',
          { parse_mode: 'Markdown', ...mainMenuKeyboard }
        );
        return;
      }

      if (session.step === 'awaiting_pickup') {
        userSessions.set(telegramId, {
          step: 'awaiting_destination',
          pickup: text,
          rideMode: session.rideMode || 'shared',
        });
        await ctx.reply('🏁 እባክዎ *መድረሻ* ቦታ ያስገቡ (ለምሳሌ፡ ቦሌ):', {
          parse_mode: 'Markdown',
        });
        return;
      }

      if (session.step === 'awaiting_destination') {
        const pickup = session.pickup;
        const destination = text;
        const rideMode = session.rideMode || 'shared';
        userSessions.delete(telegramId);

        const estimatedFare = estimateBotFare(pickup, destination, rideMode);
        const booking = await Booking.create({
          pickup,
          dropoff: destination,
          rideType: rideMode,
          phone: `TG:${telegramId}`,
          fare: estimatedFare,
          status: 'pending',
        });

        await ctx.reply(
          `✅ *የጉዞ ፖፕለስ ትዕዛዝ ተመዝግቧል!*\n` +
            `📍 መነሻ፡ *${pickup}*\n` +
            `🏁 መድረሻ፡ *${destination}*\n` +
            `💵 ግምታዊ ዋጋ፡ *${estimatedFare} ብር*\n` +
            `🔍 ሹፌር እየተፈለገ ነው...`,
          { parse_mode: 'Markdown', ...mainMenuKeyboard }
        );

        await notifyDriversAndAdmin(booking, passengerName);
        return;
      }

      if (session.step === 'awaiting_plate') {
        userSessions.set(telegramId, {
          step: 'awaiting_license',
          passengerName: session.passengerName,
          plateNumber: text,
        });
        await ctx.reply('🪪 እባክዎ *የመንጃ ፈቃድ ቁጥር* ያስገቡ (ለምሳሌ፡ DL-123456):', {
          parse_mode: 'Markdown',
        });
        return;
      }

      if (session.step === 'awaiting_license') {
        const licenseNumber = text;
        const plateNumber = session.plateNumber;
        userSessions.delete(telegramId);

        const driver = await RideDriver.findOneAndUpdate(
          { telegramId },
          {
            $set: {
              telegramId,
              name: session.passengerName || 'ሹፌር',
              vehicle: plateNumber,
              licenseNumber,
              phone: `TG:${telegramId}`,
              available: true,
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        await ctx.reply(
          `✅ *የጉዞ ፖፕለስ የሹፌር ምዝገባ ተሳክቷል!*\n` +
            `👤 ስም፡ *${driver.name}*\n` +
            `🚗 ታርጋ፡ *${driver.vehicle}*\n` +
            `🪪 መንጃ ፈቃድ፡ *${driver.licenseNumber}*\n` +
            `📌 ሁኔታ፡ *🟢 Available (ዝግጁ)*`,
          { parse_mode: 'Markdown', ...mainMenuKeyboard }
        );
      }
    } catch (err) {
      console.error('Bot text error:', err);
      try {
        await ctx.reply('⚠️ ስህተት አጋጥሟል። እባክዎ */start* ብለው እንደገና ይሞክሩ።', {
          parse_mode: 'Markdown',
          ...mainMenuKeyboard,
        });
      } catch (_) {}
    }
  });

  bot.action(/^accept_booking_(.+)$/, async (ctx) => {
    try {
      const bookingId = ctx.match[1];
      const driverTelegramId = String(ctx.from.id);
      const driver = await RideDriver.findOne({ telegramId: driverTelegramId });
      const driverName =
        (driver && driver.name) ||
        [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') ||
        'ሹፌር';

      const updated = await Booking.findOneAndUpdate(
        { _id: bookingId, status: 'pending' },
        { $set: { status: 'assigned' } },
        { new: true }
      );

      if (!updated) {
        await ctx.answerCbQuery('⚠️ ይህ ጉዞ ቀድሞ ተይዟል ወይም ተሰርዟል።', {
          show_alert: true,
        });
        return;
      }

      await RideDriver.findOneAndUpdate(
        { telegramId: driverTelegramId },
        { $set: { available: false } }
      );

      const finishKeyboard = Markup.inlineKeyboard([
        [
          Markup.button.callback(
            '🏁 ጉዞውን ጨርሻለሁ (Complete)',
            `complete_booking_${bookingId}`
          ),
        ],
      ]);

      await ctx.answerCbQuery('✅ ጉዞውን ተቀብለዋል!');
      await ctx.editMessageText(
        `✅ *ጉዞ ተቀብለዋል — ጉዞ ፖፕለስ!*\n` +
          `🚗 ሹፌር፡ *${driverName}*\n` +
          `📍 መነሻ፡ *${updated.pickup}*\n` +
          `🏁 መድረሻ፡ *${updated.dropoff}*\n` +
          `💵 ዋጋ፡ *${updated.fare} ብር*`,
        { parse_mode: 'Markdown', ...finishKeyboard }
      );
    } catch (err) {
      console.error('Accept booking error:', err);
    }
  });

  bot.action(/^complete_booking_(.+)$/, async (ctx) => {
    try {
      const bookingId = ctx.match[1];
      const driverTelegramId = String(ctx.from.id);

      const completedBooking = await Booking.findOneAndUpdate(
        { _id: bookingId, status: { $in: ['pending', 'assigned'] } },
        { $set: { status: 'completed' } },
        { new: true }
      );

      await RideDriver.findOneAndUpdate(
        { telegramId: driverTelegramId },
        { $set: { available: true } }
      );

      if (!completedBooking) {
        await ctx.answerCbQuery('ℹ️ ይህ ጉዞ ቀድሞ ተጠናቋል።', {
          show_alert: true,
        });
        return;
      }

      await ctx.answerCbQuery('🏁 ጉዞ ተጠናቋል! እንደገና Available ሆነዋል።');
      await ctx.editMessageText(
        `🏁 *ጉዞ ተጠናቋል — ጉዞ ፖፕለስ!*\n` +
          `📍 መነሻ፡ *${completedBooking.pickup}*\n` +
          `🏁 መድረሻ፡ *${completedBooking.dropoff}*\n` +
          `💵 የተመዘገበ ዋጋ፡ *${completedBooking.fare} ብር*\n` +
          `🟢 ሁኔታዎ ወደ *Available* ተመልሷል።`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('Complete booking error:', err);
    }
  });
}

app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    service: 'guzo-poplus-api',
    botEnabled: Boolean(BOT_TOKEN),
    endpoints: [
      '/health',
      '/api/rides',
      '/api/bookings',
      '/api/bookings/:id/status',
      '/api/admin/login',
    ],
  });
});

app.get('/health', (req, res) => {
  const isConnected = mongoose.connection.readyState === 1 || dbConnected;
  res.json({
    ok: true,
    service: 'guzo-poplus-api',
    dbConnected: isConnected,
    botEnabled: Boolean(BOT_TOKEN),
  });
});

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body || {};
  if (!password || String(password) !== String(ADMIN_PASSWORD)) {
    return res.status(401).json({
      ok: false,
      error: 'የተሳሳተ የአስተዳደር ፓስወርድ ነው።',
    });
  }
  res.status(200).json({ ok: true, message: 'ወደ አስተዳደር ክፍል ገብተዋል።' });
});

app.get('/api/bookings', async (req, res) => {
  try {
    const bookings = await Booking.find().sort({ createdAt: -1 }).limit(50);
    res.status(200).json({ ok: true, bookings });
  } catch (err) {
    console.error('GET /api/bookings error:', err);
    res.status(500).json({ ok: false, error: 'Failed to load bookings' });
  }
});

app.post('/api/bookings', async (req, res) => {
  try {
    const { pickup, dropoff, rideType = 'shared', phone } = req.body || {};

    if (!pickup || !dropoff || !phone) {
      return res.status(400).json({
        ok: false,
        error: 'መነሻ፣ መድረሻ እና ስልክ ቁጥር ማስገባት ግድ ነው።',
      });
    }

    const normalizedType = FARE_RATES[rideType] ? rideType : 'shared';
    const fare = FARE_RATES[normalizedType];

    const booking = await Booking.create({
      pickup,
      dropoff,
      rideType: normalizedType,
      phone,
      fare,
    });

    await notifyDriversAndAdmin(booking, 'ተሳፋሪ (ድረ-ገጽ)');

    res.status(201).json({
      ok: true,
      message: 'የጉዞ ትዕዛዝ በተሳካ ሁኔታ ተመዝግቧል።',
      booking,
    });
  } catch (err) {
    console.error('POST /api/bookings error:', err);
    res.status(500).json({ ok: false, error: 'የጉዞ ትዕዛዙን ማስቀመጥ አልተቻለም።' });
  }
});

app.patch('/api/bookings/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, password } = req.body || {};
    const allowedStatuses = ['pending', 'assigned', 'completed', 'cancelled'];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        ok: false,
        error: 'የተሳሳተ የጉዞ ሁኔታ ነው።',
      });
    }

    const headerPass = req.headers['x-admin-password'] || password;
    if (String(headerPass || '') !== String(ADMIN_PASSWORD)) {
      return res.status(401).json({
        ok: false,
        error: 'የአስተዳደር ፓስወርድ ያስፈልጋል።',
      });
    }

    const updatedBooking = await Booking.findByIdAndUpdate(
      id,
      { $set: { status } },
      { new: true }
    );

    if (!updatedBooking) {
      return res.status(404).json({
        ok: false,
        error: 'የጉዞ ትዕዛዙ አልተገኘም።',
      });
    }

    res.status(200).json({
      ok: true,
      message: `የጉዞ ሁኔታ ወደ ${status} ተቀይሯል።`,
      booking: updatedBooking,
    });
  } catch (err) {
    console.error('PATCH /api/bookings/:id/status error:', err);
    res.status(500).json({ ok: false, error: 'የጉዞ ሁኔታን ማዘመን አልተቻለም።' });
  }
});

app.get('/api/rides', async (req, res) => {
  try {
    const pass = req.query.password || req.headers['x-admin-password'];
    if (String(pass || '') !== String(ADMIN_PASSWORD)) {
      return res.status(401).json({
        ok: false,
        error: 'የአስተዳደር ፓስወርድ ያስፈልጋል።',
      });
    }
    const drivers = await RideDriver.find().sort({ createdAt: -1 }).limit(50);
    res.status(200).json({ ok: true, drivers });
  } catch (err) {
    console.error('GET /api/rides error:', err);
    res.status(500).json({ ok: false, error: 'Failed to load drivers' });
  }
});

app.post('/api/rides', async (req, res) => {
  try {
    const { name, phone, licenseNumber, vehicle } = req.body || {};

    if (!name || !phone || !licenseNumber || !vehicle) {
      return res.status(400).json({
        ok: false,
        error: 'ሙሉ ስም፣ ስልክ ቁጥር፣ የመንጃ ፈቃድ እና ተሽከርካሪ ማስገባት ግድ ነው።',
      });
    }

    const driver = await RideDriver.create({
      name,
      phone,
      licenseNumber,
      vehicle,
    });

    res.status(201).json({
      ok: true,
      message: 'ሹፌር በተሳካ ሁኔታ ተመዝግቧል።',
      driver,
    });
  } catch (err) {
    console.error('POST /api/rides error:', err);
    res.status(500).json({ ok: false, error: 'ሹፌሩን መመዝገብ አልተቻለም።' });
  }
});

app.use((req, res) => {
  res.status(404).json({
    ok: false,
    error: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

connectDB().finally(() => {
  app.listen(PORT, () => {
    console.log(`Guzo Poplus server running on port ${PORT}`);
  });

  if (bot) {
    bot
      .launch()
      .then(() => console.log('Guzo Poplus Telegram bot started'))
      .catch((err) => console.error('Telegram bot launch error:', err.message));
  } else {
    console.warn('BOT_TOKEN is not set; Telegram bot did not start');
  }
});
