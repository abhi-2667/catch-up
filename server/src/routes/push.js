import { Router } from "express";
import { authMiddleware } from "../middleware/auth.js";
import { vapidPublicKey, saveSubscription, removeSubscription, pushConfigured } from "../push.js";
import { validate, pushSubscribeBody, pushUnsubscribeBody } from "../validation.js";

const router = Router();
router.use(authMiddleware);

// GET /api/push/vapid-public-key — the client needs this to subscribe
router.get("/vapid-public-key", (_req, res) => {
  if (!pushConfigured()) return res.json({ publicKey: null });
  res.json({ publicKey: vapidPublicKey() });
});

// POST /api/push/subscribe — store this browser's push subscription
router.post("/subscribe", validate({ body: pushSubscribeBody }), async (req, res) => {
  try {
    await saveSubscription(req.user.id, req.body.subscription);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message || "Invalid subscription." });
  }
});

// POST /api/push/unsubscribe — drop it (logout / toggle off)
router.post("/unsubscribe", validate({ body: pushUnsubscribeBody }), async (req, res) => {
  const { subscription, endpoint } = req.body;
  await removeSubscription(req.user.id, subscription?.endpoint ?? endpoint);
  res.json({ ok: true });
});

export default router;
