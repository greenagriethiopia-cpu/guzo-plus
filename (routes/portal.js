const express = require('express');
const router = express.Router();
const Booking = require('../models/Booking');
const Driver = require('../models/Driver');

// GET /driver — የሹፌር መግቢያ እና ንቁ ጉዞዎች ገጽ
router.get('/driver', async (req, res) => {
  try {
    const bookings = await Booking.find({ status: { $in: ['pending', 'driver_assigned', 'in_progress'] } })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    const rows = bookings
      .map(
        (b) => `
        <div style="border-top:1px solid #e2e8f0;padding:10px 0;">
          <strong>${b.bookingCode || 'GZP'}</strong> — ${b.pickupLocation?.label || ''} → ${b.dropoffLocation?.label || ''}<br/>
          ተሳፋሪ፡ ${b.passenger?.name || 'ተሳፋሪ'} (${b.passenger?.phoneNumber || ''}) | ዋጋ፡ <strong>${b.estimatedFare || 200} ብር</strong> | ሁኔታ፡ <b>${b.status}</b>
        </div>`
      )
      .join('');

    res.send(`<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>የሹፌር መግቢያ — ጉዞ ፖፕለስ</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#e2e8f0;margin:0;padding:14px;color:#0f172a;}
    .box{max-width:600px;margin:0 auto;background:#fff;padding:16px;border-radius:10px;border:1px solid #cbd5e1;}
    input,select,button{width:100%;padding:10px;margin-top:8px;border-radius:7px;border:1px solid #94a3b8;font-size:0.95rem;}
    button{background:#15803d;color:#fff;border:none;font-weight:700;cursor:pointer;}
    #dMsg{margin-top:10px;font-weight:600;}
  </style>
</head>
<body>
  <div class="box">
    <h2>🚗 የሹፌር ምዝገባ እና ሁኔታ — ጉዞ ፖፕለስ</h2>
    <form id="driverForm">
      <input id="fullName" placeholder="የሹፌር ሙሉ ስም" required />
      <input id="phoneNumber" placeholder="ስልክ ቁጥር (09...)" required />
      <select id="deviceType">
        <option value="android">አንድሮይድ ስልክ</option>
        <option value="feature_phone">አንድሮይድ ያልሆነ ስልክ (Feature Phone)</option>
      </select>
      <input id="currentArea" placeholder="የአሁን ሰፈር (ለምሳሌ፡ ጎተራ፣ ቦሌ)" />
      <select id="availabilityStatus">
        <option value="online">Online (ዝግጁ ነኝ)</option>
        <option value="offline">Offline (አልሰራም)</option>
      </select>
      <button type="submit">አስቀምጥ / አዘምን</button>
    </form>
    <div id="dMsg"></div>
    <h3 style="margin-top:20px;">የሚጠበቁ እና በሂደት ላይ ያሉ ጉዞዎች</h3>
    ${rows || '<p>በአሁኑ ሰዓት ንቁ ጉዞ የለም።</p>'}
  </div>
  <script>
    const API = "https://guzo-plus-05wo.onrender.com";
    document.getElementById("driverForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const dMsg = document.getElementById("dMsg");
      dMsg.textContent = "በመላክ ላይ...";
      try {
        const res = await fetch(API + "/api/drivers/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: document.getElementById("fullName").value.trim(),
            phoneNumber: document.getElementById("phoneNumber").value.trim(),
            deviceType: document.getElementById("deviceType").value,
            preferredContact: document.getElementById("deviceType").value === "feature_phone" ? "phone_call" : "telegram",
            currentArea: document.getElementById("currentArea").value.trim(),
            availabilityStatus: document.getElementById("availabilityStatus").value,
          }),
        });
        const data = await res.json();
        dMsg.style.color = res.ok ? "#15803d" : "#dc2626";
        dMsg.textContent = data.message || (res.ok ? "ተቀምጧል" : "ስህተት ተፈጥሯል");
      } catch (err) {
        dMsg.style.color = "#dc2626";
        dMsg.textContent = err.message;
      }
    });
  </script>
</body>
</html>`);
  } catch (err) {
    res.status(500).send('የሹፌር ገጽ ማምጣት አልተቻለም');
  }
});

// POST /api/drivers/register — ሹፌር መመዝገቢያ / ማዘመኛ
router.post('/api/drivers/register', async (req, res) => {
  try {
    const { fullName, phoneNumber, deviceType, preferredContact, currentArea, availabilityStatus } = req.body;
    if (!fullName || !phoneNumber) {
      return res.status(400).json({ success: false, message: 'ስም እና ስልክ ቁጥር ያስፈልጋሉ።' });
    }

    const driver = await Driver.findOneAndUpdate(
      { phoneNumber: String(phoneNumber).trim() },
      {
        fullName: String(fullName).trim(),
        phoneNumber: String(phoneNumber).trim(),
        deviceType: deviceType || 'unknown',
        preferredContact: preferredContact || 'phone_call',
        currentArea: String(currentArea || '').trim(),
        availabilityStatus: availabilityStatus || 'online',
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return res.json({
      success: true,
      message: `${driver.fullName} በተሳካ ሁኔታ ተመዝግቧል (${driver.availabilityStatus})።`,
      driver,
    });
  } catch (err) {
    console.error('Driver register error:', err);
    return res.status(500).json({ success: false, message: 'ምዝገባ ላይ ስህተት ተፈጥሯል።' });
  }
});

// GET /admin — የአስተዳዳሪ ገጽ
router.get('/admin', async (req, res) => {
  try {
    const [drivers, bookings] = await Promise.all([
      Driver.find().sort({ createdAt: -1 }).limit(30).lean(),
      Booking.find().sort({ createdAt: -1 }).limit(30).lean(),
    ]);

    const driverHtml = drivers
      .map(
        (d) => `
        <div style="border-top:1px solid #e2e8f0;padding:8px 0;">
          <strong>${d.fullName}</strong> (${d.phoneNumber}) — ${d.deviceType} | <b>${d.approvalStatus}</b> | ${d.availabilityStatus}
        </div>`
      )
      .join('');

    const bookingHtml = bookings
      .map(
        (b) => `
        <div style="border-top:1px solid #e2e8f0;padding:8px 0;">
          <strong>${b.bookingCode || 'GZP'}</strong>: ${b.pickupLocation?.label || ''} → ${b.dropoffLocation?.label || ''} (${b.estimatedFare || 200} ብር) — <b>${b.status}</b>
        </div>`
      )
      .join('');

    res.send(`<!DOCTYPE html>
<html lang="am">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>አስተዳዳሪ — ጉዞ ፖፕለስ</title>
  <style>
    body{font-family:system-ui,sans-serif;background:#e2e8f0;margin:0;padding:14px;color:#0f172a;}
    .box{max-width:680px;margin:0 auto;background:#fff;padding:16px;border-radius:10px;border:1px solid #cbd5e1;margin-bottom:14px;}
  </style>
</head>
<body>
  <div class="box">
    <h2>🛡️ የአስተዳዳሪ መቆጣጠሪያ — ጉዞ ፖፕለስ</h2>
    <p>ጠቅላላ ሹፌሮች፡ <strong>${drivers.length}</strong> | ጠቅላላ ጉዞዎች፡ <strong>${bookings.length}</strong></p>
  </div>
  <div class="box">
    <h3>ሹፌሮች</h3>
    ${driverHtml || '<p>የተመዘገበ ሹፌር የለም።</p>'}
  </div>
  <div class="box">
    <h3>የቅርብ ጉዞዎች</h3>
    ${bookingHtml || '<p>የተመዘገበ ጉዞ የለም።</p>'}
  </div>
</body>
</html>`);
  } catch (err) {
    res.status(500).send('የአስተዳዳሪ ገጽ ማምጣት አልተቻለም');
  }
});

module.exports = router;
