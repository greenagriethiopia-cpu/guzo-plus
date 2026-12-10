const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');

try {
  require('dotenv').config();
} catch (_) {}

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
    endpoints: ['/health', '/api/rides', '/api/bookings'],
  });
});

// አማራጭ Routes (ካሉ ይጫናሉ፤ ከሌሉ ሰርቨሩን አያስቆሙም)
function tryMountRoute(mountPath, modulePath) {
  try {
    const routeModule = require(modulePath);
    app.use(mountPath, routeModule);
    console.log(`Route ተጭኗል: ${mountPath} <- ${modulePath}`);
  } catch (err) {
    console.warn(`ማሳሰቢያ: ${modulePath} አልተገኘም (${err.code || err.message})`);
  }
}

tryMountRoute('/api/bookings', './routes/bookings');
tryMountRoute('/api/rides', './routes/rides');
tryMountRoute('/', './routes/portal');

// ያልተገኘ መንገድ (404) ማስተናገጃ
app.use((req, res) => {
  res.status(404).json({
    ok: false,
    error: `መንገድ አልተገኘም: ${req.method} ${req.originalUrl}`,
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
const mongoUri = (process.env.MONGODB_URI || process.env.MONGO_URI || '').trim();

app.listen(PORT, () => {
  console.log(`Guzo Poplus ሰርቨር በፖርት ${PORT} ላይ ተጀምሯል`);

  if (!mongoUri) {
    console.warn('ማሳሰቢያ: MONGODB_URI ወይም MONGO_URI አልተዋቀረም!');
    return;
  }

  mongoose
    .connect(mongoUri)
    .then(() => {
      console.log('MongoDB Atlas በተሳካ ሁኔታ ተገናኝቷል');
    })
    .catch((err) => {
      console.error('MongoDB ግንኙነት ስህተት:', err.message);
    });
});
