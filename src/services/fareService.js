const RIDE_CONFIG = {
  baseFare: 60,
  perKm: 18,
  perMin: 2,
  minFare: 80,
  sharedDiscount: 0.20
};

const DELIVERY_CONFIG = {
  baseDeliveryFee: 50,
  perKm: 15,
  minDeliveryFee: 60
};

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

function calculateRideFare({ distanceKm = 0, durationMin = 0, isShared = false }) {
  const dist = Math.max(0, Number(distanceKm) || 0);
  const dur = Math.max(0, Number(durationMin) || 0);

  const rawFare = RIDE_CONFIG.baseFare + dist * RIDE_CONFIG.perKm + dur * RIDE_CONFIG.perMin;
  const beforeDiscount = Math.max(RIDE_CONFIG.minFare, rawFare);
  const discount = isShared ? beforeDiscount * RIDE_CONFIG.sharedDiscount : 0;
  const totalAmount = Math.max(RIDE_CONFIG.minFare, beforeDiscount - discount);

  return {
    baseFare: roundMoney(RIDE_CONFIG.baseFare),
    distanceKm: roundMoney(dist),
    durationMin: roundMoney(dur),
    deliveryFee: 0,
    subtotal: roundMoney(beforeDiscount),
    discount: roundMoney(discount),
    totalAmount: roundMoney(totalAmount),
    currency: "ETB"
  };
}

function calculateDeliveryFare({ itemsSubtotal = 0, distanceKm = 0, discount = 0 }) {
  const foodTotal = Math.max(0, Number(itemsSubtotal) || 0);
  const dist = Math.max(0, Number(distanceKm) || 0);
  const disc = Math.max(0, Number(discount) || 0);

  const rawDelivery = DELIVERY_CONFIG.baseDeliveryFee + dist * DELIVERY_CONFIG.perKm;
  const deliveryFee = Math.max(DELIVERY_CONFIG.minDeliveryFee, rawDelivery);
  const totalAmount = Math.max(0, foodTotal + deliveryFee - disc);

  return {
    baseFare: 0,
    distanceKm: roundMoney(dist),
    durationMin: 0,
    itemsSubtotal: roundMoney(foodTotal),
    deliveryFee: roundMoney(deliveryFee),
    discount: roundMoney(disc),
    totalAmount: roundMoney(totalAmount),
    currency: "ETB"
  };
}

module.exports = {
  calculateRideFare,
  calculateDeliveryFare
};
