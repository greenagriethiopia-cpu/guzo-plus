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

    if (bot) {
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
        `🌐 *አዲስ የጉዞ ፖፕለስ የጉዞ ትዕዛዝ!*\n` +
        `📍 መነሻ፡ *${pickup}*\n` +
        `🏁 መድረሻ፡ *${dropoff}*\n` +
        `📞 ስልክ፡ *${phone}*\n` +
        `💵 ዋጋ፡ *${fare} ብር*`;

      for (const drv of drivers) {
        try {
          await bot.telegram.sendMessage(String(drv.telegramId).trim(), alertText, {
            parse_mode: 'Markdown',
            ...keyboard,
          });
        } catch (e) {
          console.error('Web booking Telegram notify failed:', drv.telegramId, e.message);
        }
      }

      if (process.env.ADMIN_CHAT_ID) {
        try {
          await bot.telegram.sendMessage(
            String(process.env.ADMIN_CHAT_ID).trim(),
            alertText,
            { parse_mode: 'Markdown' }
          );
        } catch (e) {
          console.error('Admin chat notify failed:', e.message);
        }
      }
    }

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
