const _db = require("../../db");
const pool = (_db && typeof _db.query === "function") ? _db : (_db && _db.pool);

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

exports.estimateOrder = async (req, res) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const ids = items
      .map((i) => Number(i.menuItemId || i.id))
      .filter((id) => Number.isInteger(id) && id > 0);

    let itemsSubtotal = 0;
    if (ids.length > 0) {
      const { rows: dbItems } = await pool.query(
        "SELECT id, name, price FROM menu_items WHERE id = ANY($1::int[]) AND is_available = TRUE",
        [ids]
      );
      const priceMap = new Map(dbItems.map((r) => [r.id, Number(r.price)]));
      for (const item of items) {
        const id = Number(item.menuItemId || item.id);
        const qty = Math.max(1, Number(item.quantity || 1));
        if (priceMap.has(id)) {
          itemsSubtotal += priceMap.get(id) * qty;
        }
      }
    }

    const baseFare = 50;
    const estimatedFare = Number((baseFare + itemsSubtotal).toFixed(2));
    return res.json({ itemsSubtotal, estimatedFare });
  } catch (error) {
    console.error("estimateOrder error:", error);
    return res.status(500).json({ error: "Failed to estimate order" });
  }
};

exports.createOrder = async (req, res) => {
  try {
    const {
      userId,
      driverId,
      orderType = "ride",
      pickupLat,
      pickupLng,
      dropoffLat,
      dropoffLng,
      items = [],
    } = req.body;
  const body = req.body || {};
  const customerName = String(body.customer_name ?? body.customerName ?? "").trim();
  const customerPhone = String(body.customer_phone ?? body.customerPhone ?? "").trim();
  const pickupAddr = String(body.pickup ?? body.pickup_address ?? body.pickupAddress ?? "").trim();
  const dropoffAddr = String(body.dropoff ?? body.dropoff_address ?? body.dropoffAddress ?? "").trim();

    const ids = Array.isArray(items)
      ? items
          .map((i) => Number(i.menuItemId || i.id))
          .filter((id) => Number.isInteger(id) && id > 0)
      : [];

    let itemsSubtotal = 0;
    if (ids.length > 0) {
      const { rows: dbMenuItems } = await pool.query(
        "SELECT id, price FROM menu_items WHERE id = ANY($1::int[]) AND is_available = TRUE",
        [ids]
      );
      const menuMap = new Map(dbMenuItems.map((m) => [m.id, Number(m.price)]));
      for (const item of items) {
        const id = Number(item.menuItemId || item.id);
        const qty = Math.max(1, Number(item.quantity || 1));
        if (menuMap.has(id)) {
          itemsSubtotal += menuMap.get(id) * qty;
        }
      }
    }

    const fare = Number((50 + itemsSubtotal).toFixed(2));
    const userIdVal = userId ? Number(userId) : null;
    const driverIdVal = driverId ? Number(driverId) : null;

    const { rows } = await pool.query(
      INSERT INTO orders (
        user_id, driver_id, order_type, status,
        pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, fare,
        customer_name, customer_phone, pickup, dropoff
      ) VALUES ($1, $2, $3, 'pending', $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *`,
      [
        userIdVal,
        null,
        orderType,
        toNum(pickupLat),
        toNum(pickupLng),
        toNum(dropoffLat),
        toNum(dropoffLng),
        fare,
        customerName,
        customerPhone,
        pickupAddr,
        dropoffAddr,
      ]
    );

    const newOrder = rows[0];

    await pool.query(
      "INSERT INTO audit_logs (actor_user_id, action, details) VALUES ($1, $2, $3::jsonb)",
      [userIdVal, "ORDER_CREATED", JSON.stringify({ orderId: newOrder.id, orderType, fare })]
    );

    return res.status(201).json({ order: newOrder });
  } catch (error) {
    console.error("createOrder error:", error);
    return res.status(500).json({ error: "Failed to create order", code: error.code, detail: error.message });
  }
};
