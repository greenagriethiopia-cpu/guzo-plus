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

// Schemas & Models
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

// Telegram Bot Setup
let bot = null;
const userSessions = new Map();

function estimateBotFare(pickup, destination) {
  const cleanPickup = (pickup || '').trim();
  const cleanDest = (destination || '').trim();
  if (!cleanPickup || !cleanDest) return 150;
  if (cleanPickup.toLowerCase() === cleanDest.toLowerCase()) return 150;
  const routeFactor = (cleanPickup.length + cleanDest.length) * 6;
  const cappedExtra = Math.min(Math.max(routeFactor, 30), 300);
  return Math.round((150 + cappedExtra) / 10) * 10;
}

if (BOT_TOKEN) {
  bot = new Telegraf(BOT_TOKEN);

  bot.start(async (ctx) => {
    const telegramId = String(ctx.from.id);
    userSessions.delete(telegramId);
    await ctx.reply(
      '🚖 *እንኳን ወደ Guzo Plus በደህና መጡ!*\n' +
        'እባክዎ የሚፈልጉትን አማራጭ ይምረጡ፦\n' +
        '1 - 🧍‍♂️ የተሳፋሪ ጉዞ ማዘዝ\n' +
        '2 - 🚗 እንደ ሹፌር መመዝገብ / ታርጋ ማዘመን\n' +
        '3 - 🔄 የሹፌር ሁኔታ መቀያየር (Available / Busy)\n' +
        '4 - 📊 የሹፌር ገቢ እና የተጠናቀቁ ጉዞዎች',
      { parse_mode: 'Markdown' }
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

      const session = userSessions.get(telegramId);

      if (!session) {
        if (text === '1') {
          userSessions.set(telegramId, { step: 'awaiting_pickup' });
          await ctx.reply('📍 እባክዎ *መነሻ* ቦታ ያስገቡ (ለምሳሌ፡ ጎተራ):', {
            parse_mode: 'Markdown',
          });
          return;
        }

        if (text === '2') {
          userSessions.set(telegramId, { step: 'awaiting_plate', passengerName });
          await ctx.reply(
            '🚗 እባክዎ *የተሽከርካሪ ሰሌዳ ቁጥር (ታርጋ)* ያስገቡ (ለምሳሌ፡ 3-AA-12345):',
            { parse_mode: 'Markdown' }
          );
          return;
        }

        if (text === '3') {
          const existingDriver = await RideDriver.findOne({ telegramId });
          if (!existingDriver) {
            await ctx.reply(
              '⚠️ በመጀመሪያ እንደ ሹፌር ይመዝገቡ (አማራጭ *2* ይጫኑ)።',
              { parse_mode: 'Markdown' }
            );
            return;
          }
          const nextStatus = !existingDriver.available;
          const updated = await RideDriver.findOneAndUpdate(
            { telegramId },
            { $set: { available: nextStatus } },
            { new: true }
          );
          await ctx.reply(
            updated.available
              ? '🟢 አሁን *Available (ዝግጁ)* ነዎት — የጉዞ ጥሪዎች ይደርስዎታል።'
              : '🔴 አሁን *Busy (ስራ ላይ)* ነዎት።',
            { parse_mode: 'Markdown' }
          );
          return;
        }

        if (text === '4') {
          const existingDriver = await RideDriver.findOne({ telegramId });
          if (!existingDriver) {
            await ctx.reply(
              '⚠️ በመጀመሪያ እንደ ሹፌር ይመዝገቡ (አማራጭ *2* ይጫኑ)።',
              { parse_mode: 'Markdown' }
            );
            return;
          }
          const completedTrips = await Booking.find({ status: 'completed' });
          const totalEarnings = completedTrips.reduce(
            (sum, t) => sum + (Number(t.fare) || 0),
            0
          );
          await ctx.reply(
            `📊 *የGuzo Plus የሹፌር መረጃ*\n` +
              `👤 ስም፡ *${existingDriver.name}*\n` +
              `🚗 ተሽከርካሪ፡ *${existingDriver.vehicle}*\n` +
              `📌 ሁኔታ፡ *${existingDriver.available ? '🟢 Available' : '🔴 Busy'}*\n` +
              `✅ የተጠናቀቁ ጉዞዎች፡ *${completedTrips.length}*\n` +
              `💰 ጠቅላላ ገቢ፡ *${totalEarnings} ብር*`,
            { parse_mode: 'Markdown' }
          );
          return;
        }

        await ctx.reply(
          'እባክዎ *1*፣ *2*፣ *3* ወይም *4* ይምረጡ (ወይም */start* ይላኩ)።',
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (session.step === 'awaiting_pickup') {
        userSessions.set(telegramId, {
          step: 'awaiting_destination',
          pickup: text,
        });
        await ctx.reply('🏁 እባክዎ *መድረሻ* ቦታ ያስገቡ (ለምሳሌ፡ ቦሌ):', {
          parse_mode: 'Markdown',
        });
        return;
      }

      if (session.step === 'awaiting_destination') {
        const pickup = session.pickup;
        const destination = text;
        userSessions.delete(telegramId);

        const estimatedFare = estimateBotFare(pickup, destination);
        const booking = await Booking.create({
          pickup,
          dropoff: destination,
          rideType: 'shared',
          phone: `TG:${telegramId}`,
          fare: estimatedFare,
          status: 'pending',
        });

        await ctx.reply(
          `✅ *የጉዞ ትዕዛዝ ተመዝግቧል!*\n` +
            `📍 መነሻ፡ *${pickup}*\n` +
            `🏁 መድረሻ፡ *${destination}*\n` +
            `💵 ግምታዊ ዋጋ፡ *${estimatedFare} ብር*\n` +
            `🔍 ሹፌር እየተፈለገ ነው...`,
          { parse_mode: 'Markdown' }
        );

        const drivers = await RideDriver.find({
          available: true,
          telegramId: { $ne: null },
        });
        const keyboard = Markup.inlineKeyboard([
          [
            Markup.button.callback(
              '✅ ጉዞውን ተቀበል',
              `accept_booking_${booking._id}`
            ),
          ],
        ]);
        const dispatchText =
          `🚨 *አዲስ የጉዞ ትዕዛዝ!*\n` +
          `👤 ተሳፋሪ፡ *${passengerName}*\n` +
          `📍 መነሻ፡ *${pickup}*\n` +
          `🏁 መድረሻ፡ *${destination}*\n` +
          `💵 ዋጋ፡ *${estimatedFare} ብር*`;

        for (const drv of drivers) {
          try {
            await bot.telegram.sendMessage(drv.telegramId, dispatchText, {
              parse_mode: 'Markdown',
              ...keyboard,
            });
          } catch (e) {
            console.warn('Driver notify failed:', drv.telegramId, e.message);
          }
        }
        return;
      }

      if (session.step === 'awaiting_plate') {
        const plateNumber = text;
        userSessions.delete(telegramId);

        const driver = await RideDriver.findOneAndUpdate(
          { telegramId },
          {
            $set: {
              telegramId,
              name: session.passengerName || 'ሹፌር',
              vehicle: plateNumber,
              phone: `TG:${telegramId}`,
              available: true,
            },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        await ctx.reply(
          `✅ *የሹፌር ምዝገባ ተሳክቷል!*\n` +
            `👤 ስም፡ *${driver.name}*\n` +
            `🚗 ታርጋ፡ *${driver.vehicle}*\n` +
            `📌 ሁኔታ፡ *🟢 Available (ዝግጁ)*`,
          { parse_mode: 'Markdown' }
        );
      }
    } catch (err) {
      console.error('Bot text error:', err);
      try {
        await ctx.reply('⚠️ ስህተት አጋጥሟል። እባክዎ */start* ብለው እንደገና ይሞክሩ።', {
          parse_mode: 'Markdown',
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

      await ctx.answerCbQuery('✅ ጉዞውን ተቀብለዋል!');
      await ctx.editMessageText(
        `✅ *ጉዞ ተቀብለዋል!*\n` +
          `🚗 ሹፌር፡ *${driverName}*\n` +
          `📍 መነሻ፡ *${updated.pickup}*\n` +
          `🏁 መድረሻ፡ *${updated.dropoff}*\n` +
          `💵 ዋጋ፡ *${updated.fare} ብር*`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      console.error('Accept booking error:', err);
    }
  });
}

// Frontend Home (index.html) & API Status
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    service: 'guzo-poplus-api',
    botEnabled: Boolean(BOT_TOKEN),
    endpoints: ['/health', '/api/rides', '/api/bookings'],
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

// Bookings Routes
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
        error: 'Pickup, dropoff, and phone are required',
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

    if (bot) {
      const drivers = await RideDriver.find({
        available: true,
        telegramId: { $ne: null },
      });
      const alertText =
        `🌐 *አዲስ የድረ-ገጽ (Web) የጉዞ ትዕዛዝ!*\n` +
        `📍 መነሻ፡ *${pickup}*\n` +
        `🏁 መድረሻ፡ *${dropoff}*\n` +
        `📞 ስልክ፡ *${phone}*\n` +
        `💵 ዋጋ፡ *${fare} ብር*`;
      for (const drv of drivers) {
        try {
          await bot.telegram.sendMessage(drv.telegramId, alertText, {
            parse_mode: 'Markdown',
          });
        } catch (_) {}
      }
    }

    res.status(201).json({
      ok: true,
      message: 'የጉዞ ትዕዛዝ በተሳካ ሁኔታ ተመዝግቧል።',
      booking,
    });
  } catch (err) {
    console.error('POST /api/bookings error:', err);
    res.status(500).json({ ok: false, error: 'Failed to create booking' });
  }
});

// Rides (Drivers) Routes
app.get('/api/rides', async (req, res) => {
  try {
    const drivers = await RideDriver.find().sort({ createdAt: -1 }).limit(50);
    res.status(200).json({ ok: true, drivers });
  } catch (err) {
    console.error('GET /api/rides error:', err);
    res.status(500).json({ ok: false, error: 'Failed to load drivers' });
  }
});

app.post('/api/rides', async (req, res) => {
  try {
    const { name, phone, vehicle } = req.body || {};

    if (!name || !phone || !vehicle) {
      return res.status(400).json({
        ok: false,
        error: 'Name, phone, and vehicle are required',
      });
    }

    const driver = await RideDriver.create({
      name,
      phone,
      vehicle,
    });

    res.status(201).json({
      ok: true,
      message: 'ሹፌር በተሳካ ሁኔታ ተመዝግቧል።',
      driver,
    });
  } catch (err) {
    console.error('POST /api/rides error:', err);
    res.status(500).json({ ok: false, error: 'Failed to register driver' });
  }
});
app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// 404 Handler
app.use((req, res) => {
  res.status(404).json({
    ok: false,
    error: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// Start Server & Bot
connectDB().finally(() => {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });

  if (bot) {
    bot
      .launch()
      .then(() => console.log('Guzo Plus Telegram bot started'))
      .catch((err) => console.error('Telegram bot launch error:', err.message));
  } else {
    console.warn('BOT_TOKEN is not set; Telegram bot did not start');
  }
});
