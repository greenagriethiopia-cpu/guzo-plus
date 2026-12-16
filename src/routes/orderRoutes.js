const express = require("express");
const router = express.Router();
const orderController = require("../controllers/orderController");
const orderStatusController = require("../controllers/orderStatusController");

router.post("/estimate", orderController.estimateOrder);
router.post("/", orderController.createOrder);
router.patch("/:id/accept", orderStatusController.acceptOrder);
router.patch("/:id/status", orderStatusController.updateStatus);

module.exports = router;
