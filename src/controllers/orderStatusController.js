const _db = require("../../db");
const pool = (_db && typeof _db.query === "function") ? _db : (_db && _db.pool);

function toInt(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

exports.acceptOrder = async (req, res) => {
  try {
    const orderId = toInt(req.params.id);
    const rawDriverId = req.body.driverId || req.body.assignedPartnerId;
    const driverId = typeof rawDriverId === "string" ? rawDriverId.trim() : (rawDriverId ?? null);
    const rawActor = req.body?.userId ?? req.body?.actorUserId;
      const actorUserId = rawActor === undefined || rawActor === null || String(rawActor).trim() === "" ? null : String(rawActor).trim();

    if (!orderId) {
      return res.status(400).json({ error: "Invalid order id" });
    }

    const { rows } = await pool.query(
      `UPDATE orders
       SET status = 'accepted',
           driver_id = COALESCE($1, driver_id)
       WHERE id = $2 AND status = 'pending'
       RETURNING *`,
      [driverId, orderId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: "Order not found or already accepted" });
    }

    const updatedOrder = rows[0];

    await pool.query(
      "INSERT INTO audit_logs (actor_user_id, action, details) VALUES ($1, $2, $3::jsonb)",
      [
        actorUserId,
        "ORDER_ACCEPTED",
        JSON.stringify({ orderId: updatedOrder.id, driverId: updatedOrder.driver_id }),
      ]
    );

    return res.json({ order: updatedOrder });
  } catch (error) {
    console.error("acceptOrder error:", error);
    return res.status(500).json({ error: "Failed to accept order" });
  }
};

exports.updateOrderStatus = async (req, res) => {
  try {
    const orderId = toInt(req.params.id);
    const { status } = req.body;
    const rawDriverId = req.body.driverId || req.body.assignedPartnerId;
    const driverId = typeof rawDriverId === "string" ? rawDriverId.trim() : (rawDriverId ?? null);
    const rawActor = req.body?.userId ?? req.body?.actorUserId;
      const actorUserId = rawActor === undefined || rawActor === null || String(rawActor).trim() === "" ? null : String(rawActor).trim();

    if (!orderId || !status) {
      return res.status(400).json({ error: "Valid order id and status are required" });
    }

    const { rows: existingRows } = await pool.query(
      "SELECT id, status, driver_id, order_type FROM orders WHERE id = $1",
      [orderId]
    );

    if (existingRows.length === 0) {
      return res.status(404).json({ error: "Order not found" });
    }

    const existing = existingRows[0];
    const ALLOWED_TRANSITIONS = {
      pending: ["assigned", "cancelled"],
      assigned: ["accepted", "cancelled", "failed"],
      accepted: ["picked_up", "cancelled", "failed"],
      picked_up: ["in_transit", "cancelled", "failed"],
      in_transit: ["delivered", "cancelled", "failed"],
      delivered: [],
      cancelled: [],
      failed: [],
    };
    const allowedNext = ALLOWED_TRANSITIONS[existing.status] || [];
    if (status !== existing.status && !allowedNext.includes(status)) {
      return res.status(400).json({
        error: `Invalid transition from ${existing.status} to ${status}`,
      });
    }
    if (status === "assigned" && !driverId) {
      return res.status(400).json({ error: "Approved driverId is required for assigned status" });
    }


    const { rows } = await pool.query(
      `UPDATE orders
       SET status = $1,
           driver_id = COALESCE($2, driver_id)
       WHERE id = $3
       RETURNING *`,
      [status, driverId, orderId]
    );

    const updatedOrder = rows[0];

    await pool.query(
      "INSERT INTO audit_logs (actor_user_id, action, details) VALUES ($1, $2, $3::jsonb)",
      [
        actorUserId,
        "ORDER_STATUS_UPDATED",
        JSON.stringify({
          orderId: updatedOrder.id,
          fromStatus: existing.status,
          toStatus: status,
          driverId: updatedOrder.driver_id,
        }),
      ]
    );

    return res.json({ order: updatedOrder });
  } catch (error) {
    console.error("updateOrderStatus error:", error);
    return res.status(500).json({ error: "Failed to update order status", code: error.code, detail: error.detail, message: error.message });
  }
};
exports.updateStatus = exports.updateOrderStatus;
