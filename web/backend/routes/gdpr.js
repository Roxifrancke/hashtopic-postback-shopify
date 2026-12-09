import express from "express";
import crypto from "crypto";
import { deleteShopData } from "../db.js";

const router = express.Router();

// Shopify sends raw body for GDPR webhooks
const rawBody = express.text({ type: "*/*" });

function verifyHmac(req) {
  const hmac = req.headers["x-shopify-hmac-sha256"];
  const secret = process.env.SHOPIFY_API_SECRET;

  if (!hmac || !secret) return false;

  const digest = crypto
    .createHmac("sha256", secret)
    .update(req.body, "utf8")
    .digest("base64");

  try {
    return crypto.timingSafeEqual(
      Buffer.from(digest),
      Buffer.from(hmac)
    );
  } catch {
    return false;
  }
}

// customers/data_request — the only customer PII this app handles is the
// order's email/phone, forwarded in-transit to the merchant's configured
// postback URL. A copy is held briefly in the `deliveries.payload` column
// so a failed delivery can be retried, but it is cleared as soon as the
// delivery succeeds (markDeliverySent) and purged within 14 days regardless
// (purgeOldDeliveries) — it is not retained long-term.
router.post("/customers_data_request", rawBody, (req, res) => {
  if (!verifyHmac(req)) return res.status(401).send("Unauthorized");
  console.log("[GDPR] customers_data_request — email/phone held only transiently for delivery retries (<=14 days), not retained long-term.");
  res.status(200).send("OK");
});

// customers/redact — no long-term customer PII store to redact from; any
// transient delivery-payload copy for this shop is removed by shop_redact
// below, and otherwise ages out within 14 days via purgeOldDeliveries.
router.post("/customers_redact", rawBody, (req, res) => {
  if (!verifyHmac(req)) return res.status(401).send("Unauthorized");
  console.log("[GDPR] customers_redact — no long-term customer PII store; transient delivery payloads are shop_redact'd or age out within 14 days.");
  res.status(200).send("OK");
});

// shop/redact — delete all shop data 48h after uninstall, per Shopify policy.
router.post("/shop_redact", rawBody, async (req, res) => {
  if (!verifyHmac(req)) return res.status(401).send("Unauthorized");

  let payload = {};
  try { payload = JSON.parse(req.body || "{}"); } catch {}
  const shop = payload.shop_domain;

  if (!shop) {
    console.warn("[GDPR] shop_redact received without shop_domain");
    return res.status(200).send("OK");
  }

  try {
    const result = await deleteShopData(shop);
    console.log(`[GDPR] shop_redact for ${shop}: removed ${result.deliveries} deliveries, ${result.settings} settings.`);
  } catch (err) {
    console.error(`[GDPR] shop_redact failed for ${shop}:`, err);
  }

  res.status(200).send("OK");
});

export default router;
