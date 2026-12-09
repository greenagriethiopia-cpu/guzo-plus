const mongoose = require('mongoose');

const driverSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    phoneNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true, // ለምሳሌ: +2519... ወይም 09...
    },
    deviceType: {
      type: String,
      enum: ['android', 'feature_phone', 'other_mobile', 'unknown'],
      default: 'unknown', // አንድሮይድ ያልሆኑ ስልኮችን ለመለየት
    },
    preferredContact: {
      type: String,
      enum: ['phone_call', 'sms', 'telegram', 'web_pwa'],
      default: 'phone_call',
    },
    telegramChatId: {
      type: String,
      default: null,
      index: true,
    },
    vehicle: {
      makeModel: { type: String, trim: true, default: '' },
      plateNumber: { type: String, trim: true, uppercase: true, default: '' },
      seatsAvailable: { type: Number, default: 4, min: 1 },
      isSharedRideEnabled: { type: Boolean, default: true }, // ለጋራ ጉዞ (Shared Ride)
    },
    currentArea: {
      type: String,
      trim: true,
      default: '', // ለምሳሌ: ጎተራ፣ ሜክሲኮ፣ ቦሌ
    },
    availabilityStatus: {
      type: String,
      enum: ['online', 'offline', 'on_trip'],
      default: 'offline',
    },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'suspended'],
      default: 'pending',
    },
    walletBalance: {
      type: Number,
      default: 0,
    },
    completedTripsCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Driver', driverSchema);
