const { Telegraf, Markup } = require('telegraf');
const mongoose = require('mongoose');

const BOT_TOKEN = process.env.BOT_TOKEN;
const MONGO_URI = process.env.MONGO_URI;

if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN environment variable is missing!');
}

const bot = new Telegraf(BOT_TOKEN || 'MISSING_TOKEN');

const driverSchema = new mongoose.Schema({
  telegramId: { type: String, required: true, unique: true },
  name: { type: String, default: 'ሹፌር' },
  plateNumber: { type: String, required: true },
  licenseNumber: { type: String, default: '' },
  isAvailable: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now }
});

const tripSchema = new mongoose.Schema({
  passengerId: { type: String, required: true },
  passengerName: { type: String, default: 'ተሳፋሪ' },
  pickup: { type: String, required: true },
  destination: { type: String, required: true },
  estimatedFare: { type: Number, required: true },
  driverId: { type: String, default: null },
  driverName: { type: String, default: null },
  plateNumber: { type: String, default: null },
  status: {
    type: String,
    enum: ['pending', 'accepted', 'completed', 'cancelled'],
    default: 'pending'
  },
  createdAt: { type: Date, default: Date.now }
});

const Driver = mongoose.models.Driver || mongoose.model('Driver', driverSchema);
const Trip = mongoose.models.Trip || mongoose.model('Trip', tripSchema);

const userSessions = new Map();

function estimateFare(pickup, destination) {
  const cleanPickup = (pickup || '').trim();
  const cleanDestination = (destination || '').trim();

  if (!cleanPickup || !cleanDestination) {
    return 150;
  }

  if (cleanPickup.toLowerCase() === cleanDestination.toLowerCase()) {
    return 150;
  }

  const baseFare = 150;
  const routeFactor = (cleanPickup.length + cleanDestination.length) * 4;
  const cappedExtra = Math.min(Math.max(routeFactor, 30), 300);
  const rawFare = baseFare + cappedExtra;

  return Math.round(rawFare / 10) * 10;
}

async function connectDB() {
  if (!MONGO_URI) {
    console.log('⚠️ MONGO_URI አልተገኘም - ዳታቤዝ ሳይገናኝ ቀጥሏል');
    return;
  }
  await mongoose.connect(MONGO_URI);
  console.log('✅ MongoDB Atlas በተሳካ ሁኔታ ተገናኝቷል!');
}

bot.start(async (ctx) => {
  const telegramId = String(ctx.from.id);
  userSessions.delete(telegramId);

  await ctx.reply(
    '🚗 *እንኳን ወደ ጉዞ ፕላስ (Guzo Plus) በሰላም መጡ!*\n' +
      'እባክዎ የሚፈልጉትን አማራጭ ይምረጡ፦\n' +
      '1️⃣ *🚕 ጉዞ ይጠይቁ*\n' +
      '2️⃣ *👨‍✈️ ሹፌር ይሁኑ / ያድሱ*\n' +
      '3️⃣ *🔄 የሹፌር ሁኔታ ቀይር (Available / Busy)*\n' +
      '4️⃣ *📊 የሹፌር መረጃ እና ገቢ ይመልከቱ*',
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
        await ctx.reply(
          '📍 *እባክዎ መነሻ ቦታ ያስገቡ (ለምሳሌ፡ ጎተራ 47):*',
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (text === '2') {
        userSessions.set(telegramId, { step: 'awaiting_plate' });
        await ctx.reply(
          '🚗 *እባክዎ የመኪና ሰሌዳ ቁጥር ያስገቡ (ለምሳሌ፡ 3-AA-12345):*',
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (text === '3') {
        const existingDriver = await Driver.findOne({ telegramId });
        if (!existingDriver) {
          await ctx.reply(
            '⚠️ *እርስዎ እንደ ሹፌር አልተመዘገቡም (ለመመዝገብ "2" ይላኩ)።*',
            { parse_mode: 'Markdown' }
          );
          return;
        }

        const nextStatus = !existingDriver.isAvailable;
        const updatedDriver = await Driver.findOneAndUpdate(
          { telegramId },
          { $set: { isAvailable: nextStatus } },
          { new: true }
        );

        await ctx.reply(
          updatedDriver.isAvailable
            ? '🟢 *አሁን ዝግጁ (Available) ነዎት! አዳዲስ ትዕዛዞች ይደርስዎታል።*'
            : '🔴 *አሁን ስራ ላይ (Busy) ነዎት። አዳዲስ ትዕዛዞች አይላኩልዎትም።*',
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (text === '4') {
        const existingDriver = await Driver.findOne({ telegramId });
        if (!existingDriver) {
          await ctx.reply(
            '⚠️ *እርስዎ እንደ ሹፌር አልተመዘገቡም (ለመመዝገብ "2" ይላኩ)።*',
            { parse_mode: 'Markdown' }
          );
          return;
        }

        const completedTrips = await Trip.find({
          driverId: telegramId,
          status: 'completed'
        });

        const totalCompleted = completedTrips.length;
        const totalEarnings = completedTrips.reduce(
          (sum, trip) => sum + (Number(trip.estimatedFare) || 0),
          0
        );

        await ctx.reply(
          '📊 *የሹፌር መረጃ (Guzo Plus)*\n' +
            `👤 *ስም:* ${existingDriver.name}\n` +
            `🚗 *ሰሌዳ:* ${existingDriver.plateNumber}\n` +
            `🪪 *መንጃ ፈቃድ:* ${existingDriver.licenseNumber || 'አልተመዘገበም'}\n` +
            `🚦 *ሁኔታ:* ${existingDriver.isAvailable ? '🟢 Available (ዝግጁ)' : '🔴 Busy (ስራ ላይ)'}\n` +
            `✅ *የተጠናቀቁ ጉዞዎች:* ${totalCompleted}\n` +
            `💰 *ጠቅላላ ግምታዊ ገቢ:* ${totalEarnings} ብር`,
          { parse_mode: 'Markdown' }
        );
        return;
      }

      await ctx.reply(
        'ለመጀመር *1* (ጉዞ)፣ *2* (ሹፌር)፣ *3* (ሁኔታ መቀየር) ወይም *4* (የሹፌር መረጃ) ይላኩ ወይም /start ይበሉ።',
        { parse_mode: 'Markdown' }
      );
      return;
    }

    if (session.step === 'awaiting_pickup') {
      if (!text) {
        await ctx.reply('⚠️ እባክዎ መነሻ ቦታ ያስገቡ።');
        return;
      }

      userSessions.set(telegramId, { step: 'awaiting_destination', pickup: text });
      await ctx.reply(
        '🏁 *እባክዎ መድረሻ ቦታ ያስገቡ (ለምሳሌ፡ ቦሌ):*',
        { parse_mode: 'Markdown' }
      );
      return;
    }

    if (session.step === 'awaiting_destination') {
      if (!text) {
        await ctx.reply('⚠️ እባክዎ መድረሻ ቦታ ያስገቡ።');
        return;
      }

      const pickup = session.pickup;
      const destination = text;
      const estimatedFare = estimateFare(pickup, destination);
      userSessions.delete(telegramId);

      const trip = await Trip.create({
        passengerId: telegramId,
        passengerName,
        pickup,
        destination,
        estimatedFare,
        status: 'pending'
      });

      await ctx.reply(
        '✅ *የጉዞ ትዕዛዝ ተመዝግቧል!*\n' +
          `📍 *መነሻ:* ${pickup}\n` +
          `🏁 *መድረሻ:* ${destination}\n` +
          `💰 *ግምታዊ ዋጋ:* ${estimatedFare} ብር\n` +
          '🔍 *ሹፌር እየተፈለገ ነው... እባክዎ በአጭሩ ይጠብቁ።*',
        { parse_mode: 'Markdown' }
      );

      const drivers = await Driver.find({ isAvailable: true });
      const keyboard = Markup.inlineKeyboard([
        [Markup.button.callback('✅ ትዕዛዝ ተቀበል', `accept_trip_${trip._id}`)]
      ]);

      const dispatchText =
        '🚨 *አዲስ የጉዞ ጥያቄ!*\n\n' +
        `👤 *ተሳፋሪ:* ${passengerName}\n` +
        `📍 *መነሻ:* ${pickup}\n` +
        `🏁 *መድረሻ:* ${destination}\n` +
        `💰 *ግምታዊ ዋጋ:* ${estimatedFare} ብር`;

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
      return;
    }

    if (session.step === 'awaiting_plate') {
      if (!text) {
        await ctx.reply('⚠️ እባክዎ የመኪና ሰሌዳ ቁጥር ያስገቡ።');
        return;
      }

      userSessions.set(telegramId, {
        step: 'awaiting_license',
        plateNumber: text
      });

      await ctx.reply(
        '🪪 *እባክዎ የመንጃ ፈቃድ ቁጥርዎን ያስገቡ (ለምሳሌ፡ AA-012345):*',
        { parse_mode: 'Markdown' }
      );
      return;
    }

    if (session.step === 'awaiting_license') {
      if (!text) {
        await ctx.reply('⚠️ እባክዎ የመንጃ ፈቃድ ቁጥር ያስገቡ።');
        return;
      }

      const plateNumber = session.plateNumber;
      const licenseNumber = text;
      userSessions.delete(telegramId);

      const driver = await Driver.findOneAndUpdate(
        { telegramId },
        {
          $set: {
            telegramId,
            name: passengerName,
            plateNumber,
            licenseNumber,
            isAvailable: true
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      await ctx.reply(
        '✅ *የሹፌር ምዝገባ በተሳካ ሁኔታ ተጠናቋል!*\n' +
          `👤 *ስም:* ${driver.name}\n` +
          `🚗 *ሰሌዳ:* ${driver.plateNumber}\n` +
          `🪪 *መንጃ ፈቃድ:* ${driver.licenseNumber}\n` +
          '🟢 *ሁኔታ:* Available (ዝግጁ)',
        { parse_mode: 'Markdown' }
      );
      return;
    }
  } catch (err) {
    console.error('❌ Error in text handler:', err.message);
    await ctx.reply('⚠️ ይቅርታ፣ ችግር አጋጥሟል። እባክዎ እንደገና ይሞክሩ።');
  }
});

bot.action(/^accept_trip_(.+)$/, async (ctx) => {
  try {
    const tripId = ctx.match[1];
    const driverTelegramId = String(ctx.from.id);

    const driver = await Driver.findOne({ telegramId: driverTelegramId });
    if (!driver) {
      await ctx.answerCbQuery('⚠️ ይህንን ትዕዛዝ ለመቀበል እንደ ሹፌር ይመዝገቡ ("2" ይላኩ)።', {
        show_alert: true
      });
      return;
    }

    const claimedTrip = await Trip.findOneAndUpdate(
      { _id: tripId, status: 'pending' },
      {
        $set: {
          status: 'accepted',
          driverId: driverTelegramId,
          driverName: driver.name,
          plateNumber: driver.plateNumber
        }
      },
      { new: true }
    );

    if (!claimedTrip) {
      await ctx.answerCbQuery('⚠️ ይህ ትዕዛዝ በሌላ ሹፌር ተወስዷል ወይም ተሰርዟል።', {
        show_alert: true
      });
      return;
    }

    await Driver.findOneAndUpdate(
      { telegramId: driverTelegramId },
      { $set: { isAvailable: false } }
    );

    await ctx.answerCbQuery('✅ ትዕዛዝ ተቀብለዋል! (አሁን Busy ነዎት)');
    await ctx.editMessageText(
      '✅ *ትዕዛዝ ተቀብለዋል!*\n' +
        `👤 *ተሳፋሪ:* ${claimedTrip.passengerName}\n` +
        `📍 *መነሻ:* ${claimedTrip.pickup}\n` +
        `🏁 *መድረሻ:* ${claimedTrip.destination}\n` +
        `💰 *ግምታዊ ዋጋ:* ${claimedTrip.estimatedFare} ብር\n` +
        `🚗 *ሰሌዳ:* ${claimedTrip.plateNumber || 'አልተመዘገበም'}\n` +
        '🔴 *ሁኔታ:* Busy (ስራ ላይ)\n\n' +
        'ጉዞውን ሲያጠናቅቁ ወይም ሲሰርዙ ከታች ያሉትን አዝራሮች ይጠቀሙ፦',
      {
        parse_mode: 'Markdown',
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback('✅ ጉዞ ጨርስ', `complete_trip_${claimedTrip._id}`),
            Markup.button.callback('❌ ጉዞ ሰርዝ', `cancel_trip_${claimedTrip._id}`)
          ]
        ])
      }
    );

    await bot.telegram.sendMessage(
      claimedTrip.passengerId,
      '🎉 *ሹፌር ተገኝቷል! ጉዞዎ ተቀባይነት አግኝቷል።*\n' +
        `👨‍✈️ *ሹፌር:* ${claimedTrip.driverName}\n` +
        `🚗 *ሰሌዳ ቁጥር:* ${claimedTrip.plateNumber}\n` +
        `📍 *መነሻ:* ${claimedTrip.pickup}\n` +
        `🏁 *መድረሻ:* ${claimedTrip.destination}\n` +
        `💰 *ግምታዊ ዋጋ:* ${claimedTrip.estimatedFare} ብር`,
      { parse_mode: 'Markdown' }
    );
  } catch (err) {
    console.error('❌ Error accepting trip:', err.message);
    try {
      await ctx.answerCbQuery('⚠️ ትዕዛዝ መቀበል አልተቻለም።', { show_alert: true });
    } catch (_) {}
  }
});

bot.action(/^complete_trip_(.+)$/, async (ctx) => {
  try {
    const tripId = ctx.match[1];
    const driverTelegramId = String(ctx.from.id);

    const updatedTrip = await Trip.findOneAndUpdate(
      { _id: tripId, driverId: driverTelegramId, status: 'accepted' },
      { $set: { status: 'completed' } },
      { new: true }
    );

    if (!updatedTrip) {
      await ctx.answerCbQuery('⚠️ ይህ ትዕዛዝ አስቀድሞ ተጠናቋል ወይም ተሰርዟል።', {
        show_alert: true
      });
      return;
    }

    await Driver.findOneAndUpdate(
      { telegramId: driverTelegramId },
      { $set: { isAvailable: true } }
    );

    await ctx.answerCbQuery('🎉 ጉዞ ተጠናቋል! (ድጋሚ Available ሆነዋል)');
    await ctx.editMessageText(
      '🏁 *ጉዞ ተጠናቋል!*\n' +
        `👤 *ተሳፋሪ:* ${updatedTrip.passengerName}\n` +
        `📍 *መነሻ:* ${updatedTrip.pickup}\n` +
        `🏁 *መድረሻ:* ${updatedTrip.destination}\n` +
        `💰 *ግምታዊ ዋጋ:* ${updatedTrip.estimatedFare} ብር\n` +
        '📌 *ሁኔታ:* completed\n' +
        '🟢 *ሁኔታ:* Available (ዝግጁ)',
      { parse_mode: 'Markdown' }
    );

    await bot.telegram.sendMessage(
      updatedTrip.passengerId,
      '✅ *ጉዞዎ በሰላም ተጠናቋል! እናመሰግናለን!*\n' +
        `📍 *መነሻ:* ${updatedTrip.pickup}\n` +
        `🏁 *መድረሻ:* ${updatedTrip.destination}\n` +
        `💰 *ግምታዊ ዋጋ:* ${updatedTrip.estimatedFare} ብር\n` +
        'አዲስ ጉዞ ለማዘዝ /start ይላኩ።',
      { parse_mode: 'Markdown' }
    );
  } catch (err) {
    console.error('❌ Error completing trip:', err.message);
    try {
      await ctx.answerCbQuery('⚠️ ጉዞ ማጠናቀቅ አልተቻለም።', { show_alert: true });
    } catch (_) {}
  }
});

bot.action(/^cancel_trip_(.+)$/, async (ctx) => {
  try {
    const tripId = ctx.match[1];
    const driverTelegramId = String(ctx.from.id);

    const cancelledTrip = await Trip.findOneAndUpdate(
      { _id: tripId, driverId: driverTelegramId, status: 'accepted' },
      { $set: { status: 'cancelled' } },
      { new: true }
    );

    if (!cancelledTrip) {
      await ctx.answerCbQuery('⚠️ ይህ ጉዞ አስቀድሞ ተጠናቋል ወይም ተሰርዟል።', {
        show_alert: true
      });
      return;
    }

    await Driver.findOneAndUpdate(
      { telegramId: driverTelegramId },
      { $set: { isAvailable: true } }
    );

    await ctx.answerCbQuery('❌ ጉዞ ተሰርዟል! (ድጋሚ Available ሆነዋል)');
    await ctx.editMessageText(
      '❌ *ጉዞ ተሰርዟል!*\n' +
        `👤 *ተሳፋሪ:* ${cancelledTrip.passengerName}\n` +
        `📍 *መነሻ:* ${cancelledTrip.pickup}\n` +
        `🏁 *መድረሻ:* ${cancelledTrip.destination}\n` +
        '📌 *ሁኔታ:* cancelled\n' +
        '🟢 *ሁኔታ:* Available (ዝግጁ)',
      { parse_mode: 'Markdown' }
    );

    await bot.telegram.sendMessage(
      cancelledTrip.passengerId,
      '❌ *ይቅርታ፣ ጉዞዎ ተሰርዟል።*\n' +
        `📍 *መነሻ:* ${cancelledTrip.pickup}\n` +
        `🏁 *መድረሻ:* ${cancelledTrip.destination}\n` +
        'እንደገና ለማዘዝ /start ይላኩ።',
      { parse_mode: 'Markdown' }
    );
  } catch (err) {
    console.error('❌ Error cancelling trip:', err.message);
    try {
      await ctx.answerCbQuery('⚠️ ጉዞ መሰረዝ አልተቻለም።', { show_alert: true });
    } catch (_) {}
  }
});

async function startBot() {
  await connectDB();
  if (!BOT_TOKEN) {
    console.log('⚠️ BOT_TOKEN ስለሌለ ቦቱ አልተጀመረም።');
    return;
  }
  await bot.launch();
  console.log('🚀 ጉዞ ፕላስ (Guzo Plus) Telegram ቦት ተጀምሯል!');
}

module.exports = { startBot };
