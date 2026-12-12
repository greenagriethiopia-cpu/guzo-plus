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

const BOT_TOKEN = (process.env.BOT_TOKEN || '').trim();
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '1234').trim();
const ENV_ADMIN_CHAT_ID = (process.env.ADMIN_CHAT_ID || '').trim();
const MONGO_URI = (
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  process.env.DATABASE_URL ||
  ''
).trim();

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

const settingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: { type: String, required: true },
});

const Booking =
  mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
const RideDriver =
  mongoose.models.RideDriver || mongoose.model('RideDriver', rideDriverSchema);
const AppSetting =
  mongoose.models.AppSetting || mongoose.model('AppSetting', settingSchema);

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

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function getAdminRecipients() {
  const recipients = new Set();
  if (ENV_ADMIN_CHAT_ID) {
    recipients.add(ENV_ADMIN_CHAT_ID);
  }
  try {
    const saved = await AppSetting.findOne({ key: 'admin_chat_id' });
    if (saved && saved.value) {
      recipients.add(String(saved.value).trim());
    }
  } catch (err) {
    console.warn('Could not fetch admin_chat_id:', err.message);
  }
  return Array.from(recipients);
}

async function sendAdminTelegram(htmlMessage, extra = {}) {
  if (!bot) return false;
  const admins = await getAdminRecipients();
  if (admins.length === 0) {
    console.warn('No ADMIN_CHAT_ID configured; send /admin to the bot first');
    return false;
  }

  let sentAny = false;
  for (const chatId of admins) {
    try {
      await bot.telegram.sendMessage(chatId, htmlMessage, {
        parse_mode: 'HTML',
        ...extra,
      });
      sentAny = true;
    } catch (err) {
      console.error('Admin Telegram send failed:', chatId, err.message);
    }
  }
  return sentAny;
}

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

async function notifyBookingToTelegram(booking, passengerLabel = 'ተሳፋሪ (ድረ-ገጽ)') {
  if (!bot) return;

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback(
        '✅ ጉዞውን ተቀበል',
        `accept_booking_${booking._id}`
      ),
    ],
  ]);

  const alertHtml =
    `🚨 <b>አዲስ የጉዞ ፖፕለስ የጉዞ ጥያቄ!</b>\n` +
    `👤 ተሳፋሪ፡ <b>${escapeHtml(passengerLabel)}</b>\n` +
    `📍 መነሻ፡ <b>${escapeHtml(booking.pickup)}</b>\n` +
    `🏁 መድረሻ፡ <b>${escapeHtml(booking.dropoff)}</b>\n` +
    `🚘 አይነት፡ <b>${escapeHtml(booking.rideType)}</b>\n` +
    `📞 ስልክ፡ <b>${escapeHtml(booking.phone)}</b>\n` +
    `💵 ዋጋ፡ <b>${escapeHtml(booking.fare)} ብር</b>`;

  const sentIds = new Set();

  const drivers = await RideDriver.find({
    available: true,
    telegramId: { $nin: [null, ''] },
  });

  for (const drv of drivers) {
    const chatId = String(drv.telegramId).trim();
    if (!chatId || sentIds.has(chatId)) continue;
    try {
      await bot.telegram.sendMessage(chatId, alertHtml, {
        parse_mode: 'HTML',
        ...keyboard,
      });
      sentIds.add(chatId);
    } catch (e) {
      console.error('Driver notify failed:', chatId, e.message);
    }
  }

  const admins = await getAdminRecipients();
  for (const adminId of admins) {
    if (!adminId || sentIds.has(adminId)) continue;
    try {
      await bot.telegram.sendMessage(adminId, alertHtml, {
        parse_mode: 'HTML',
        ...keyboard,
      });
      sentIds.add(adminId);
    } catch (e) {
      console.error('Admin notify failed:', adminId, e.message);
    }
  }
}

async function startRideFlow(ctx, telegramId, rideMode) {
  userSessions.set(telegramId, { step: 'awaiting_pickup', rideMode });
  await ctx.reply('📍 እባክዎ <b>መነሻ</b> ቦታ ያስገቡ (ለምሳሌ፡ ጎተራ):', {
    parse_mode: 'HTML',
  });
}

async function startDriverFlow(ctx, telegramId, passengerName) {
  userSessions.set(telegramId, { step: 'awaiting_plate', passengerName });
  await ctx.reply(
    '🚗 እባክዎ <b>የተሽከርካሪ ሰሌዳ ቁጥር (ታርጋ)</b> ያስገቡ (ለምሳሌ፡ 3-AA-12345):',
    { parse_mode: 'HTML' }
  );
}

if (BOT_TOKEN) {
  bot = new Telegraf(BOT_TOKEN);

  bot.start(async (ctx) => {
    const telegramId = String(ctx.from.id);
    userSessions.delete(telegramId);
    await ctx.reply(
      '🚖 <b>እንኳን ወደ ጉዞ ፖፕለስ በደህና መጡ!</b>\n' +
        'እባክዎ የሚፈልጉትን አማራጭ ይምረጡ፦\n' +
        '1 - 🧍‍♂️ የተሳፋሪ ጉዞ ማዘዝ\n' +
        '2 - 🚗 እንደ ሹፌር መመዝገብ / ታርጋ እና መንጃ ፈቃድ ማዘመን\n' +
        '3 - 🔄 የሹፌር ሁኔታ መቀያየር (Available / Busy)\n' +
        '4 - 📊 የሹፌር ገቢ እና የተጠናቀቁ ጉዞዎች\n' +
        '🔐 አስተዳዳሪ ከሆኑ <b>/admin</b> ይላኩ',
      { parse_mode: 'HTML', ...mainMenuKeyboard }
    );
  });

  bot.command('admin', async (ctx) => {
    const telegramId = String(ctx.from.id);
    await AppSetting.findOneAndUpdate(
      { key: 'admin_chat_id' },
      { $set: { value: telegramId } },
      { upsert: true, new: true }
    );
    await ctx.reply(
      `✅ <b>የአስተዳዳሪ ቴሌግራም ተመዝግቧል!</b>\n` +
        `🆔 Chat ID: <code>${escapeHtml(telegramId)}</code>\n` +
        `ከአሁን በኋላ ከድረ-ገጹ የሚላኩ <b>የጉዞ ጥያቄዎች</b>፣ <b>የሹፌር ምዝገባዎች</b> እና <b>የአስተዳደር</b> መልእክቶች በቀጥታ እዚህ ይደርስዎታል።`,
      { parse_mode: 'HTML', ...mainMenuKeyboard }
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
            'ℹ️ <b>ጉዞ ፖፕለስ</b> — የከተማ የጋራ እና የግል ጉዞ አገልግሎት፣ የሹፌር ምዝገባ እና ፈጣን የትዕዛዝ ማስተናገጃ።',
            { parse_mode: 'HTML', ...mainMenuKeyboard }
          );
          return;
        }
        if (text === BUTTON_LABELS.SUPPORT) {
          await ctx.reply(
            '📞 <b>የጉዞ ፖፕለስ እርዳታ</b>\nስልክ፡ <b>0923579382</b>\nእርዳታ ለማግኘት ይደውሉ ወይም <b>/start</b> ይላኩ።',
            { parse_mode: 'HTML', ...mainMenuKeyboard }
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
              '⚠️ በመጀመሪያ እንደ ሹፌር ይመዝገቡ (አማራጭ <b>2</b> ወይም <b>🧑‍✈️ ሹፌር ይሁኑ</b> ይጫኑ)።',
              { parse_mode: 'HTML', ...mainMenuKeyboard }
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
              ? '🟢 አሁን <b>Available (ዝግጁ)</b> ነዎት — የጉዞ ጥሪዎች ይደርስዎታል።'
              : '🔴 አሁን <b>Busy (ስራ ላይ)</b> ነዎት።',
            { parse_mode: 'HTML', ...mainMenuKeyboard }
          );
          return;
        }
        if (text === '4') {
          const existingDriver = await RideDriver.findOne({ telegramId });
          if (!existingDriver) {
            await ctx.reply(
              '⚠️ በመጀመሪያ እንደ ሹፌር ይመዝገቡ (አማራጭ <b>2</b> ወይም <b>🧑‍✈️ ሹፌር ይሁኑ</b> ይጫኑ)።',
              { parse_mode: 'HTML', ...mainMenuKeyboard }
            );
            return;
          }
          const completedTrips = await Booking.find({ status: 'completed' });
          const totalEarnings = completedTrips.reduce(
            (sum, t) => sum + (Number(t.fare) || 0),
            0
          );
          await ctx.reply(
            `📊 <b>የጉዞ ፖፕለስ የሹፌር መረጃ</b>\n` +
              `👤 ስም፡ <b>${escapeHtml(existingDriver.name)}</b>\n` +
              `🚗 ተሽከርካሪ፡ <b>${escapeHtml(existingDriver.vehicle)}</b>\n` +
              `🪪 መንጃ ፈቃድ፡ <b>${escapeHtml(existingDriver.licenseNumber || 'አልተገለጸም')}</b>\n` +
              `📌 ሁኔታ፡ <b>${existingDriver.available ? '🟢 Available' : '🔴 Busy'}</b>\n` +
              `✅ የተጠናቀቁ ጉዞዎች፡ <b>${completedTrips.length}</b>\n` +
              `💰 ጠቅላላ ገቢ፡ <b>${totalEarnings} ብር</b>`,
            { parse_mode: 'HTML', ...mainMenuKeyboard }
          );
          return;
        }

        await ctx.reply(
          '🚖 <b>ጉዞ ፖፕለስ</b> — እባክዎ ከታች ያሉትን አዝራሮች ይጠቀሙ ወይም <b>1</b>፣ <b>2</b>፣ <b>3</b>፣ <b>4</b> ይምረጡ።',
          { parse_mode: 'HTML', ...mainMenuKeyboard }
        );
        return;
      }

      if (session.step === 'awaiting_pickup') {
        userSessions.set(telegramId, {
          step: 'awaiting_destination',
          pickup: text,
          rideMode: session.rideMode || 'shared',
        });
        await ctx.reply('🏁 እባክዎ <b>መድረሻ</b> ቦታ ያስገቡ (ለምሳሌ፡ ቦሌ):', {
          parse_mode: 'HTML',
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
          `✅ <b>የጉዞ ፖፕለስ ትዕዛዝ ተመዝግቧል!</b>\n` +
            `📍 መነሻ፡ <b>${escapeHtml(pickup)}</b>\n` +
            `🏁 መድረሻ፡ <b>${escapeHtml(destination)}</b>\n` +
            `💵 ግምታዊ ዋጋ፡ <b>${estimatedFare} ብር</b>\n` +
            `🔍 ሹፌር እየተፈለገ ነው...`,
          { parse_mode: 'HTML', ...mainMenuKeyboard }
        );

        await notifyBookingToTelegram(booking, passengerName);
        return;
      }

      if (session.step === 'awaiting_plate') {
        userSessions.set(telegramId, {
          step: 'awaiting_license',
          passengerName: session.passengerName,
          plateNumber: text,
        });
        await ctx.reply('🪪 እባክዎ <b>የመንጃ ፈቃድ ቁጥር</b> ያስገቡ (ለምሳሌ፡ DL-123456):', {
          parse_mode: 'HTML',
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
          `✅ <b>የጉዞ ፖፕለስ የሹፌር ምዝገባ ተሳክቷል!</b>\n` +
            `👤 ስም፡ <b>${escapeHtml(driver.name)}</b>\n` +
            `🚗 ታርጋ፡ <b>${escapeHtml(driver.vehicle)}</b>\n` +
            `🪪 መንጃ ፈቃድ፡ <b>${escapeHtml(driver.licenseNumber)}</b>\n` +
            `📌 ሁኔታ፡ <b>🟢 Available (ዝግጁ)</b>`,
          { parse_mode: 'HTML', ...mainMenuKeyboard }
        );
      }
    } catch (err) {
      console.error('Bot text error:', err);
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
        `✅ <b>ጉዞ ተቀብለዋል — ጉዞ ፖፕለስ!</b>\n` +
          `🚗 ሹፌር፡ <b>${escapeHtml(driverName)}</b>\n` +
          `📍 መነሻ፡ <b>${escapeHtml(updated.pickup)}</b>\n` +
          `🏁 መድረሻ፡ <b>${escapeHtml(updated.dropoff)}</b>\n` +
          `📞 ስልክ፡ <b>${escapeHtml(updated.phone)}</b>\n` +
          `💵 ዋጋ፡ <b>${updated.fare} ብር</b>`,
        { parse_mode: 'HTML', ...finishKeyboard }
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
        await ctx.answerCbQuery('ℹ️ ይህ ጉዞ ቀድሞ ተጠናቋል።', { show_alert: true });
        return;
      }

      await ctx.answerCbQuery('🏁 ጉዞ ተጠናቋል!');
      await ctx.editMessageText(
        `🏁 <b>ጉዞ ተጠናቋል — ጉዞ ፖፕለስ!</b>\n` +
          `📍 መነሻ፡ <b>${escapeHtml(completedBooking.pickup)}</b>\n` +
          `🏁 መድረሻ፡ <b>${escapeHtml(completedBooking.dropoff)}</b>\n` +
          `💵 የተመዘገበ ዋጋ፡ <b>${completedBooking.fare} ብር</b>\n` +
          `🟢 ሁኔታዎ ወደ <b>Available</b> ተመልሷል።`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      console.error('Complete booking error:', err);
    }
  });
}

app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/health', async (req, res) => {
  const isConnected = mongoose.connection.readyState === 1 || dbConnected;
  const admins = await getAdminRecipients();
  res.json({
    ok: true,
    service: 'guzo-poplus-api',
    dbConnected: isConnected,
    botEnabled: Boolean(BOT_TOKEN),
    adminRecipientsCount: admins.length,
  });
});

// 1. አስተዳደር መግቢያ -> ወደ ቴሌግራም ማሳወቂያ ይልካል
app.post('/api/admin/login', async (req, res) => {
  const { password } = req.body || {};
  if (!password || String(password) !== String(ADMIN_PASSWORD)) {
    return res.status(401).json({
      ok: false,
      error: 'የተሳሳተ የአስተዳደር ፓስወርድ ነው።',
    });
  }

  await sendAdminTelegram(
    `🔐 <b>የአስተዳደር ክፍል ተከፍቷል (ጉዞ ፖፕለስ)</b>\n` +
      `🕒 ሰዓት፡ <b>${escapeHtml(new Date().toLocaleString('en-US', { timeZone: 'Africa/Addis_Ababa' }))}</b>`
  );

  res.status(200).json({ ok: true, message: 'ወደ አስተዳደር ክፍል ገብተዋል።' });
});

// 2. የጉዞ ጥያቄ -> ወደ ቴሌግራም ይልካል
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

    await notifyBookingToTelegram(booking, 'ተሳፋሪ (ድረ-ገጽ)');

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

    await sendAdminTelegram(
      `🛠️ <b>የአስተዳደር ማሻሻያ — የጉዞ ሁኔታ ተቀይሯል</b>\n` +
        `📍 መነሻ፡ <b>${escapeHtml(updatedBooking.pickup)}</b>\n` +
        `🏁 መድረሻ፡ <b>${escapeHtml(updatedBooking.dropoff)}</b>\n` +
        `📌 አዲስ ሁኔታ፡ <b>${escapeHtml(status)}</b>`
    );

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

// 3. ሹፌር ምዝገባ -> ወደ ቴሌግራም ይልካል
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

    await sendAdminTelegram(
      `🧑‍✈️ <b>አዲስ ሹፌር ከድረ-ገጽ ተመዝግቧል!</b>\n` +
        `👤 ስም፡ <b>${escapeHtml(driver.name)}</b>\n` +
        `📞 ስልክ፡ <b>${escapeHtml(driver.phone)}</b>\n` +
        `🪪 መንጃ ፈቃድ፡ <b>${escapeHtml(driver.licenseNumber)}</b>\n` +
        `🚗 ታርጋ/ተሽከርካሪ፡ <b>${escapeHtml(driver.vehicle)}</b>`
    );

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
      .launch({ dropPendingUpdates: true })
      .then(() => console.log('Guzo Poplus Telegram bot started'))
      .catch((err) => console.error('Telegram bot launch error:', err.message));
  } else {
    console.warn('BOT_TOKEN is not set; Telegram bot did not start');
  }
});
