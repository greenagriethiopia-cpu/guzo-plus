const express = require("express");
const router = express.Router();
const authController = require("../controllers/authController");
const otpController = require("../controllers/otpController");
const { requireAuth, requireRole } = require("../middleware/authMiddleware");
const { loginRateLimit } = require("../middleware/rateLimitMiddleware");

router.post("/register", authController.register);
router.post("/login", loginRateLimit(), authController.login);
router.post("/change-password", requireAuth, authController.changePassword);
router.get("/admin/drivers", requireAuth, requireRole("admin"), authController.listDriversForAdmin);

router.post("/send-otp", loginRateLimit(15 * 60 * 1000, 6), otpController.sendOtp);
router.post("/verify-otp", loginRateLimit(15 * 60 * 1000, 10), otpController.verifyOtp);

module.exports = router;
