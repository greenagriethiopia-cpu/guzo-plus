const Order = require("../models/Order");
const MenuItem = require("../models/MenuItem");
const { calculateRideFare, calculateDeliveryFare } = require("../services/fareService");

exports.estimateOrder = async (req, res) => {
  try {
    const { orderType, distanceKm, durationMin, isShared, items } = req.body;

    if (!["ride", "food_delivery"].includes(orderType)) {
      return res.status(400).json({ message: "orderType 'ride' ወይም 'food_delivery' መሆን አለበት።" });
    }

    if (orderType === "ride") {
      const fare = calculateRideFare({ distanceKm, durationMin, isShared });
      return res.json({ orderType, fare });
    }

    let itemsSubtotal = 0;
    if (Array.isArray(items) && items.length > 0) {
      const ids = items.map((i) => i.menuItemId);
      const dbItems = await MenuItem.find({ _id: { $in: ids }, isAvailable: true });
      const priceMap = new Map(dbItems.map((d) => [String(d._id), d.price]));

      for (const item of items) {
        const unitPrice = priceMap.get(String(item.menuItemId));
        const qty = Math.max(1, Number(item.qty) || 1);
        if (unitPrice !== undefined) {
          itemsSubtotal += unitPrice * qty;
        }
      }
    }

    const fare = calculateDeliveryFare({ itemsSubtotal, distanceKm });
    return res.json({ orderType, fare });
  } catch (error) {
    console.error("estimateOrder error:", error);
    return res.status(500).json({ message: "የዋጋ ግምት ማስላት አልተቻለም።" });
  }
};

exports.createOrder = async (req, res) => {
  try {
    const customerId = req.user?._id || req.body.customerId;
    const {
      orderType,
      pickup,
      dropoff,
      distanceKm = 0,
      durationMin = 0,
      isShared = false,
      merchantId,
      items = []
    } = req.body;

    if (!customerId) {
      return res.status(400).json({ message: "የደንበኛ መለያ (customerId) ያስፈልጋል።" });
    }

    if (!["ride", "food_delivery"].includes(orderType)) {
      return res.status(400).json({ message: "ትክክለኛ orderType ('ride' ወይም 'food_delivery') ያስገቡ።" });
    }

    if (!pickup || !dropoff) {
      return res.status(400).json({ message: "የመነሻ (pickup) እና የመድረሻ (dropoff) መረጃ ያስፈልጋል።" });
    }

    let fare;
    let verifiedItems = [];

    if (orderType === "ride") {
      fare = calculateRideFare({ distanceKm, durationMin, isShared });
    } else {
      if (!merchantId || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({
          message: "ለፉድ ዴሊቨሪ merchantId እና ቢያንስ አንድ ምግብ (items) ያስፈልጋል።"
        });
      }

      const menuIds = items.map((i) => i.menuItemId);
      const dbMenuItems = await MenuItem.find({
        _id: { $in: menuIds },
        merchantId,
        isAvailable: true
      });

      const menuMap = new Map(dbMenuItems.map((m) => [String(m._id), m]));
      let itemsSubtotal = 0;

      for (const reqItem of items) {
        const dbItem = menuMap.get(String(reqItem.menuItemId));
        if (!dbItem) {
          return res.status(400).json({
            message: `ምግቡ አልተገኘም ወይም በአሁኑ ሰዓት አይገኝም: ${reqItem.menuItemId}`
          });
        }
        const qty = Math.max(1, Number(reqItem.qty) || 1);
        itemsSubtotal += dbItem.price * qty;

        verifiedItems.push({
          menuItemId: dbItem._id,
          name: dbItem.name,
          qty,
          unitPrice: dbItem.price
        });
      }

      fare = calculateDeliveryFare({ itemsSubtotal, distanceKm });
    }

    const newOrder = await Order.create({
      orderType,
      customerId,
      assignedPartnerId: null,
      merchantId: orderType === "food_delivery" ? merchantId : null,
      status: "pending",
      pickup,
      dropoff,
      items: verifiedItems,
      fare,
      paymentStatus: "unpaid"
    });

    return res.status(201).json({
      message: "ትዕዛዝ በተሳካ ሁኔታ ተፈጥሯል።",
      order: newOrder
    });
  } catch (error) {
    console.error("createOrder error:", error);
    return res.status(500).json({ message: "ትዕዛዝ መፍጠር አልተቻለም።" });
  }
};
