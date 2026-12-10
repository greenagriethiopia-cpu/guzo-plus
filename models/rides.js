const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();

const rideDriverSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    vehicle: { type: String, required: true, trim: true },
    available: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const RideDriver =
  mongoose.models.RideDriver || mongoose.model('RideDriver', rideDriverSchema);

// የተመዘገቡ ሹፌሮችን ማምጣት
router.get('/', async (req, res) => {
  try {
    const drivers = await RideDriver.find().sort({ createdAt: -1 }).limit(50);
    res.status(200).json({ ok: true, drivers });
  } catch (err) {
    console.error('GET /api/rides error:', err);
    res.status(500).json({ ok: false, error: 'የሹፌሮችን ዝርዝር ማምጣት አልተቻለም።' });
  }
});

// አዲስ ሹፌር መመዝገብ
router.post('/', async (req, res) => {
  try {
    const { name, phone, vehicle } = req.body || {};

    if (!name || !phone || !vehicle) {
      return res.status(400).json({
        ok: false,
        error: 'ሙሉ ስም፣ ስልክ ቁጥር እና የተሽከርካሪ መረጃ ማስገባት ግድ ነው።',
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
    res.status(500).json({ ok: false, error: 'ሹፌሩን መመዝገብ አልተቻለም።' });
  }
});

module.exports = router;
