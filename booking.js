const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema(
  {
    bookingCode: {
      type: String,
      unique: true,
      trim: true, // ለምሳሌ: GZP-1042
    },
    passenger: {
      name: { type: String, trim: true, default: 'Passenger' },
      phoneNumber: { type: String, required: true, trim: true },
      deviceType: {
        type: String,
        enum: ['android', 'feature_phone', 'other_mobile', 'unknown'],
        default: 'unknown',
      },
    },
    bookingChannel: {
      type: String,
      enum: ['web_pwa', 'phone_call', 'sms', 'telegram_bot', 'admin_dispatch'],
      default: 'web_pwa',
    },
    rideType: {
      type: String,
      enum: ['private', 'shared'],
      default: 'private',
    },
    pickupLocation: {
      label: { type: String, required: true, trim: true },
      area: { type: String, trim: true, default: '' },
      coordinates: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
      },
    },
    dropoffLocation: {
      label: { type: String, required: true, trim: true },
      area: { type: String, trim: true, default: '' },
      coordinates: {
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
      },
    },
    estimatedDistanceKm: {
      type: Number,
      default: 0,
    },
    estimatedFare: {
      type: Number,
      required: true,
      min: 0,
    },
    finalFare: {
      type: Number,
      default: null,
    },
    assignedDriver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Driver',
      default: null,
    },
    status: {
      type: String,
      enum: [
        'pending',          // ትዕዛዝ ተይዟል፣ ሹፌር እየተፈለገ ነው
        'driver_assigned',  // ሹፌር ተመድቧል
        'driver_arriving',  // ሹፌር ወደ መነሻ እየመጣ ነው
        'in_progress',      // ጉዞ ተጀምሯል
        'completed',        // ጉዞ በሰላም ተጠናቋል
        'cancelled',        // ተሰርዟል
      ],
      default: 'pending',
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Booking', bookingSchema);
