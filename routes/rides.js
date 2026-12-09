const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();

// የጉዞ Schema (MongoDB ከተገናኘ ይጠቀማል)
const rideSchema = new mongoose.Schema(
  {
    passengerName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    deviceType: {
      type: String,
      enum: ['android', 'feature_phone', 'other_mobile', 'unknown'],
      default: 'android',
    },
    pickup: { type: String, required: true, trim: true },
    dropoff: { type: String, required: true, trim: true },
    rideType: {
      type: String,
      enum: ['shared', 'solo'],
      default: 'shared',
    },
    timeTariff: {
      type: String,
      enum: ['now', 'morning', 'evening'],
      default: 'now',
    },
    fare: { type: Number, required: true, default: 150 },
    status: {
      type: String,
      enum: ['pending', 'driver_assigned', 'in_progress', 'completed', 'cancelled'],
      default: 'pending',
    },
  },
  { timestamps: true }
);

const Ride = mongoose.models.Ride || mongoose.model('Ride', rideSchema);

// የዋጋ ማስያ (መነሻ 200 ብር | ጠዋት/ማታ +50 | Shared 25% ቅናሽ)
function calculateFare(rideType, timeTariff) {
  let base = 200;
  if (timeTariff === 'morning' || timeTariff === 'evening') {
    base += 50;
  }
  if (rideType === 'shared') {
    base = Math.round(base * 0.75);
  }
  return base;
}

// ዳታቤዝ ካልተገናኘ የሚያገለግል ጊዜያዊ ማህደረ ትውስታ
const memoryRides = [];

function isDbReady() {
  return mongoose.connection.readyState === 1;
}

// GET /api/rides — የቅርብ ጊዜ ጉዞዎችን ማምጣት
router.get('/', async (req, res) => {
  try {
    if (isDbReady()) {
      const rides = await Ride.find().sort({ createdAt: -1 }).limit(30).lean();
      return res.json(rides);
    }
    return res.json(memoryRides.slice(0, 30));
  } catch (err) {
    console.error('GET /api/rides error:', err);
    return res.status(500).json({ ok: false, error: 'የጉዞ ዝርዝር ማምጣት አልተቻለም።' });
  }
});

// POST /api/rides — አዲስ ጉዞ መመዝገብ
router.post('/', async (req, res) => {
  try {
    const {
      passengerName,
      phone,
      deviceType,
      pickup,
      dropoff,
      rideType = 'shared',
      timeTariff = 'now',
      fare,
    } = req.body || {};

    if (!passengerName || !phone || !pickup || !dropoff) {
      return res.status(400).json({
        ok: false,
        error: 'ሙሉ ስም፣ ስልክ ቁጥር፣ መነሻ እና መድረሻ ቦታ ማስገባት ግዴታ ነው።',
      });
    }

    const computedFare =
      typeof fare === 'number' && !Number.isNaN(fare) && fare > 0
        ? fare
        : calculateFare(rideType, timeTariff);

    const rideDoc = {
      passengerName: String(passengerName).trim(),
      phone: String(phone).trim(),
      deviceType: deviceType || 'android',
      pickup: String(pickup).trim(),
      dropoff: String(dropoff).trim(),
      rideType: rideType === 'solo' ? 'solo' : 'shared',
      timeTariff: ['morning', 'evening'].includes(timeTariff) ? timeTariff : 'now',
      fare: computedFare,
      status: 'pending',
    };

    if (isDbReady()) {
      const saved = await Ride.create(rideDoc);
      return res.status(201).json(saved);
    }

    const tempRide = {
      _id: String(Date.now()),
      ...rideDoc,
      createdAt: new Date().toISOString(),
    };
    memoryRides.unshift(tempRide);
    return res.status(201).json(tempRide);
  } catch (err) {
    console.error('POST /api/rides error:', err);
    return res.status(500).json({ ok: false, error: 'ትዕዛዝ ማስቀመጥ አልተቻለም።' });
  }
});

module.exports = router;
