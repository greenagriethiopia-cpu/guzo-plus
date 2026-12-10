const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 10000;

app.use(cors());
app.use(express.json());

// MongoDB Connection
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

// Schemas & Models (በአንድ ቦታ ብቻ)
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
    available: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const Booking = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
const RideDriver =
  mongoose.models.RideDriver || mongoose.model('RideDriver', rideDriverSchema);

const FARE_RATES = {
  shared: 150,
  private: 350,
  delivery: 220,
};

// Root & Health
app.get('/', (req, res) => {
  res.json({
    ok: true,
    service: 'guzo-poplus-api',
    message: 'Guzo Poplus API እየሰራ ነው',
    endpoints: ['/health', '/api/rides', '/api/bookings'],
  });
});

app.get('/health', (req, res) => {
  const isConnected = mongoose.connection.readyState === 1 || dbConnected;
  res.json({
    ok: true,
    service: 'guzo-poplus-api',
    dbConnected: isConnected,
  });
});

// Bookings Routes (አንድ ጊዜ ብቻ)
app.get('/api/bookings', async (req, res) => {
  try {
    const bookings = await Booking.find().sort({ createdAt: -1 }).limit(50);
    res.status(200).json({ ok: true, bookings });
  } catch (err) {
    console.error('GET /api/bookings error:', err);
    res.status(500).json({ ok: false, error: 'የጉዞ ትዕዛዞችን ማምጣት አልተቻለም።' });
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

// Rides (Drivers) Routes (አንድ ጊዜ ብቻ)
app.get('/api/rides', async (req, res) => {
  try {
    const drivers = await RideDriver.find().sort({ createdAt: -1 }).limit(50);
    res.status(200).json({ ok: true, drivers });
  } catch (err) {
    console.error('GET /api/rides error:', err);
    res.status(500).json({ ok: false, error: 'የሹፌሮችን ዝርዝር ማምጣት አልተቻለም።' });
  }
});

app.post('/api/rides', async (req, res) => {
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

// 404 Handler
app.use((req, res) => {
  res.status(404).json({
    ok: false,
    error: `መንገድ አልተገኘም: ${req.method} ${req.originalUrl}`,
  });
});

// Start Server
connectDB().finally(() => {
  app.listen(PORT, () => {
    console.log(`Guzo Poplus ሰርቨር በፖርት ${PORT} ላይ ተጀምሯል`);
  });
});
