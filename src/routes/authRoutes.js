const express = require("express");
const router = express.Router();
const authController = require("../controllers/authController");
const { requireAuth, requireRole } = require("../middleware/authMiddleware");
const { loginRateLimit } = require("../middleware/rateLimitMiddleware");

router.post("/register", authController.register);
router.post("/login", loginRateLimit(), authController.login);
router.post("/change-password", requireAuth, authController.changePassword);
router.get("/admin/drivers", requireAuth, requireRole("admin"), authController.listDriversForAdmin);

module.exports = router;
