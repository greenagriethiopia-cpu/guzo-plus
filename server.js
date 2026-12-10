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
    console.warn('⚠️ MONGODB_URI / MONGO_URI አልተቀመጠም');
    return;
  }
  try {
    await mongoose.connect(MONGO_URI);
    dbConnected = true;
    console.log('MongoDB Atlas በተሳካ ሁኔታ ተገናኝቷል');
  } catch (err) {
    dbConnected = false;
    console.error('MongoDB ግንኙነት አልተሳካም:', err.message);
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
            
