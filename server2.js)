require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');

const bookingRoutes = require('./routes/bookings');
const rideRoutes = require('./routes/rides');
const portalRoutes = require('./routes/portal');

const app = express();

app.use(cors());
app.use(express.json());

// የሰርቨር ጤና ማረጋገጫ
app.get('/health', (req, res) => {
  res.status(200).json({
    ok: true,
    service: 'guzo-poplus-api',
    dbConnected: mongoose.connection.readyState === 1,
  });
});

// መነሻ ገጽ መልዕክት
app.get('/', (req, res) => {
  res.status(200).json({
    ok: true,
    message: 'ጉዞ ፖፕለስ API እየሰራ ነው',
    endpoints: ['/health', '/api/rides', '/api/bookings', '/driver', '/admin'],
  });
});

// ዋና API እና የድረ-ገጽ መንገዶች
app.use('/api/bookings', bookingRoutes);
app.use('/api/rides', rideRoutes);
app.use('/', portalRoutes);

// ያልተገኘ መንገድ (404) ማስተናገጃ
app.use((req, res) => {
  res.status(404).json({
    ok: false,
    error: `መንገዱ አልተገኘም: ${req.method} ${req.originalUrl}`,
  });
});

// አጠቃላይ የሰርቨር ስህተት ማስተናገጃ
app.use((err, req, res, next) => {
  console.error('Unhandled Server Error:', err);
  res.status(500).json({
    ok: false,
    error: 'የሰርቨር ውስጣዊ ስህተት ተፈጥሯል።',
  });
});

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;

// ሰርቨሩን ማስነሳት (MongoDB ቢዘገይ ወይም ባይኖር እንኳ API ዝግጁ እንዲሆን)
app.listen(PORT, () => {
  console.log(`Guzo Poplus ሰርቨር በፖርት ${PORT} ላይ ተጀምሯል`);
});

if (MONGO_URI) {
  mongoose
    .connect(MONGO_URI)
    .then(() => {
      console.log('MongoDB Atlas በተሳካ ሁኔታ ተገናኝቷል');
    })
    .catch((err) => {
      console.error('MongoDB ግንኙነት ስህተት:', err.message);
    });
} else {
  console.warn('ማሳሰቢያ፡ MONGO_URI አልተዋቀረም፤ ዳታቤዝ የሚጠይቁ routes ስህተት ሊመልሱ ይችላሉ።');
}
