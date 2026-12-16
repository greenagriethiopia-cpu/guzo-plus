const mongoose = require("mongoose");

const partnerProfileSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      unique: true,
      index: true
    },
    partnerType: {
      type: String,
      enum: ["driver", "rider"],
      required: true
    },
    isVerified: { type: Boolean, default: false },
    isOnline: { type: Boolean, default: false },
    vehiclePlate: { type: String, default: "" }
  },
  { timestamps: true }
);

module.exports = mongoose.model("PartnerProfile", partnerProfileSchema);
