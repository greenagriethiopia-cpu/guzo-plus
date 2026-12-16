const mongoose = require("mongoose");
const Order = require("../models/Order");
const PartnerProfile = require("../models/PartnerProfile");

const RIDE_TRANSITIONS = {
  pending: ["accepted", "cancelled"],
  accepted: ["arrived", "cancelled"],
  arrived: ["in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [],
  cancelled: []
};

const DELIVERY_TRANSITIONS = {
  pending: ["accepted_by_merchant", "cancelled"],
  accepted_by_merchant: ["preparing", "cancelled"],
  preparing: ["ready_for_pickup", "cancelled"],
  ready_for_pickup: ["picked_up", "cancelled"],
  picked_up: ["delivered", "cancelled"],
  delivered: [],
  cancelled: []
};

function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

exports.acceptOrder = async (req, res) => {
  try {
    const orderId = req.params.id;
    const partnerUserId = req.user?._id || req.body.partnerUserId;

    if (!isValidObjectId(orderId) || !isValidObjectId(partnerUserId)) {
      return res.status(400).json({ message: "የትዕዛዝ ወይም የተጠቃሚ መለያ ትክክል አይደለም።" });
    }

    const partner = await PartnerProfile.findOne({
      userId: partnerUserId,
      isVerified: true,
      partnerType: { $in: ["driver", "rider"] }
    });

    if (!partner) {
      return res.status(403).json({
        message: "ትዕዛዝ ለመቀበል የተረጋገጠ የሹፌር ወይም የዴሊቨሪ ራይደር ፕሮፋይል ያስፈልጋል።"
      });
    }

    const expectedOrderType = partner.partnerType === "driver" ? "ride" : "food_delivery";

    const filter =
      expectedOrderType === "ride"
        ? {
            _id: orderId,
            orderType: "ride",
            status: "pending",
            assignedPartnerId: null
          }
        : {
            _id: orderId,
            orderType: "food_delivery",
            status: { $in: ["pending", "accepted_by_merchant", "preparing", "ready_for_pickup"] },
            assignedPartnerId: null
          };

    const updatedOrder = await Order.findOneAndUpdate(
      filter,
      {
        $set: {
          assignedPartnerId: partner._id,
          ...(expectedOrderType === "ride" ? { status: "accepted" } : {}),
          acceptedAt: new Date()
        }
      },
      { new: true }
    );

    if (!updatedOrder) {
      const existing = await Order.findById(orderId).select("status assignedPartnerId orderType");
      if (!existing) {
        return res.status(404).json({ message: "ትዕዛዙ አልተገኘም።" });
      }
      if (existing.orderType !== expectedOrderType) {
        return res.status(400).json({
          message: `ይህ ትዕዛዝ ለ '${existing.orderType}' ነው፤ የእርስዎ መለያ ለ '${expectedOrderType}' ነው።`
        });
      }
      return res.status(409).json({
        message: "ይህ ትዕዛዝ ቀድሞ በሌላ ተቀባይ ተይዟል ወይም ተዘግቷል።"
      });
    }

    return res.json({
      message: "ትዕዛዙ በተሳካ ሁኔታ ተቀባይነት አግኝቷል።",
      order: updatedOrder
    });
  } catch (error) {
    console.error("acceptOrder error:", error);
    return res.status(500).json({ message: "ትዕዛዝ መቀበል አልተቻለም።" });
  }
};

exports.updateStatus = async (req, res) => {
  try {
    const orderId = req.params.id;
    const { nextStatus, reason } = req.body;
    const actorUserId = req.user?._id || req.body.actorUserId;

    if (!isValidObjectId(orderId)) {
      return res.status(400).json({ message: "የትዕዛዝ መለያ ትክክል አይደለም።" });
    }

    if (!nextStatus || typeof nextStatus !== "string") {
      return res.status(400).json({ message: "አዲሱን ሁኔታ (nextStatus) ያስገቡ።" });
    }

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ message: "ትዕዛዙ አልተገኘም።" });
    }

    const transitionsMap =
      order.orderType === "ride" ? RIDE_TRANSITIONS : DELIVERY_TRANSITIONS;
    const allowedNextStatuses = transitionsMap[order.status] || [];

    if (!allowedNextStatuses.includes(nextStatus)) {
      return res.status(400).json({
        message: `ከ '${order.status}' ወደ '${nextStatus}' መቀየር አይፈቀድም።`,
        allowedNextStatuses
      });
    }

    const setFields = {
      status: nextStatus,
      updatedAt: new Date()
    };

    if (nextStatus === "completed" || nextStatus === "delivered") {
      setFields.completedAt = new Date();
    }
    if (nextStatus === "cancelled") {
      setFields.cancelledAt = new Date();
      if (reason) setFields.cancellationReason = String(reason);
      if (isValidObjectId(actorUserId)) setFields.cancelledBy = actorUserId;
    }

    const updatedOrder = await Order.findOneAndUpdate(
      { _id: orderId, status: order.status },
      { $set: setFields },
      { new: true }
    );

    if (!updatedOrder) {
      return res.status(409).json({
        message: "የትዕዛዙ ሁኔታ በሌላ ሂደት ተቀይሯል፤ እባክዎ እንደገና ያሞክሩ።"
      });
    }

    return res.json({
      message: `የትዕዛዝ ሁኔታ ወደ '${nextStatus}' ተቀይሯል።`,
      order: updatedOrder
    });
  } catch (error) {
    console.error("updateStatus error:", error);
    return res.status(500).json({ message: "ሁኔታ ማዘመን አልተቻለም።" });
  }
};
