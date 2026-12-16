const mongoose = require("mongoose");

const orderItemSchema = new mongoose.Schema(
  {
    menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: "MenuItem", required: true },
    name: { type: String, required: true },
    qty: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 }
  },
  { _id: false }
);

const locationSchema = new mongoose.Schema(
  {
    address: { type: String, default: "" },
    lat: { type: Number },
    lng: { type: Number }
  },
  { _id: false }
);

const fareSchema = new mongoose.Schema(
  {
    baseFare: { type: Number, default: 0 },
    distanceKm: { type: Number, default: 0 },
    durationMin: { type: Number, default: 0 },
    itemsSubtotal: { type: Number, default: 0 },
    deliveryFee: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "ETB" }
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderType: {
      type: String,
      enum: ["ride", "food_delivery"],
      required: true
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true
    },
    assignedPartnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PartnerProfile",
      default: null,
      index: true
    },
    merchantId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true
    },
    status: {
      type: String,
      required: true,
      default: "pending",
      index: true
    },
    pickup: { type: locationSchema, required: true },
    dropoff: { type: locationSchema, required: true },
    items: { type: [orderItemSchema], default: [] },
    fare: { type: fareSchema, required: true },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "paid", "refunded"],
      default: "unpaid"
    },
    acceptedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancellationReason: { type: String, default: "" },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model("Order", orderSchema);
