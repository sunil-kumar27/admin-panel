const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const express = require("express");
const { MongoClient } = require("mongodb");
const { initializeDatabase, installAdminApi } = require("./admin-api");
const { couponDiscount, httpError } = require("./domain");

const app = express();
const port = Number(process.env.PORT) || 3000;
const databaseName = process.env.MONGODB_DATABASE || "shopease";
const mongoUri = process.env.MONGODB_URI;
let client;
let products;
let orders;
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "15mb" }));
app.get("/api/health", (_req, res) => res.json({ ok: true, databaseConfigured: Boolean(db), connected: Boolean(client?.topology) }));

app.get("/api/products", async (_req, res, next) => {
  try { if (!products) throw httpError(503, "Product catalog is temporarily unavailable."); res.json(await products.find({ isActive: { $ne: false } }, { projection: { _id: 0 } }).sort({ id: 1 }).toArray()); }
  catch (error) { next(error); }
});

app.post("/api/orders", async (req, res, next) => {
  try {
    if (!products || !orders) throw httpError(503, "Checkout is temporarily unavailable.");
    const order = req.body;
    if (!order || typeof order.id !== "string" || order.id.length > 40 || typeof order.customer !== "string" || !order.customer.trim() || order.customer.length > 120 || typeof order.email !== "string" || order.email.length > 254 || typeof order.phone !== "string" || order.phone.length > 40 || typeof order.address !== "string" || order.address.length > 500 || !Array.isArray(order.items) || !order.items.length || order.items.length > 100 || !order.items.every(item => Number.isSafeInteger(item.id) && typeof item.name === "string" && Number.isFinite(item.price) && Number.isSafeInteger(item.quantity) && item.quantity > 0)) throw httpError(400, "Invalid order.");
    const saved = { id: order.id, createdAt: new Date(), customer: order.customer.trim(), email: order.email.trim(), phone: order.phone.trim(), address: order.address.trim(), payment: "Cash on Delivery", paymentStatus: "pending", status: "Pending", tracking: "", items: [], subtotal: 0, discount: 0, shipping: 0, tax: 0, total: 0 };
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        for (const item of order.items) {
          const product = await products.findOne({ id: item.id, isActive: { $ne: false } }, { session });
          if (!product || !Number.isSafeInteger(product.stock) || product.stock < item.quantity) throw httpError(409, "A product is unavailable or has insufficient stock.");
          const unitPrice = product.discountPrice || product.price;
          saved.total += unitPrice * item.quantity;
          saved.items.push({ id: product.id, name: product.name, price: unitPrice, quantity: item.quantity });
          const changed = await products.updateOne({ id: item.id, stock: { $gte: item.quantity } }, { $inc: { stock: -item.quantity }, $set: { availability: product.stock === item.quantity ? "Unavailable" : "Available" } }, { session });
          if (!changed.modifiedCount) throw httpError(409, "A product is unavailable or has insufficient stock.");
        }
        saved.subtotal=saved.total; saved.coupon="";
        const couponCode=typeof order.coupon==="string"?order.coupon.trim().toUpperCase():"";
        if(couponCode){const coupon=await db.collection("coupons").findOne({code:couponCode},{session});saved.discount=couponDiscount(coupon,saved.subtotal);if(!saved.discount)throw httpError(400,"Coupon is unavailable or does not apply to this order.");const filter={code:couponCode};if(coupon.usageLimit!=null)filter.usedCount={$lt:coupon.usageLimit};const used=await db.collection("coupons").updateOne(filter,{$inc:{usedCount:1},$set:{updatedAt:new Date()}},{session});if(!used.modifiedCount)throw httpError(409,"Coupon usage limit was reached. Try another code.");saved.coupon=couponCode;}
        const settings=await db.collection("settings").findOne({key:"store"},{session});saved.shipping=Math.max(0,Number(settings?.shippingCharge)||0);saved.tax=Math.round((saved.subtotal-saved.discount)*(Math.max(0,Number(settings?.taxRate)||0)/100)*100)/100;saved.total=saved.subtotal-saved.discount+saved.shipping+saved.tax;
        await orders.insertOne(saved, { session });
        if (saved.email) await db.collection("customers").updateOne({ email: saved.email.toLowerCase() }, { $set: { name: saved.customer, email: saved.email.toLowerCase(), phone: saved.phone, address: saved.address, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() }, $inc: { totalOrders: 1, totalSpent: saved.total } }, { upsert: true, session });
        await db.collection("notifications").insertOne({ id: crypto.randomUUID(), type: "order", message: `New order ${saved.id}`, orderId: saved.id, createdAt: new Date(), read: false }, { session });
      });
    } finally { await session.endSession(); }
    res.status(201).json(saved);
  } catch (error) { next(error); }
});

app.use("/admin-panel", express.static(path.join(__dirname, "..", "admin panel")));
app.use(express.static(path.join(__dirname, "..", "user site")));
app.get("/admin", (_req, res) => res.redirect("/admin-panel/admin.html"));
app.get("/admin-panel", (_req, res) => res.redirect("/admin-panel/admin.html"));

let db;
if (mongoUri && !/<[^>]+>/.test(mongoUri)) {
  try { client = new MongoClient(mongoUri); db = client.db(databaseName); } catch { console.error("MONGODB_URI is invalid; check its format."); }
} else {
  console.error("MONGODB_URI is missing or still contains a placeholder. Database features will return an unavailable response.");
}
if (db) {
  installAdminApi(app, db);
} else {
  app.use("/api", (_req, res) => res.status(503).json({ error: "Database is not configured. Set backend/.env before using store management." }));
}
app.use((error, _req, res, _next) => {
  if (error.code === 11000) return res.status(409).json({ error: "A record with that identifier already exists." });
  if (error.status >= 500 || !error.status) console.error(error.message);
  res.status(error.status || 500).json({ error: error.status ? error.message : "The server could not complete the request." });
});

async function start(options = {}) {
  if (client) {
    await client.connect();
    db = client.db(databaseName);
    products = db.collection("products");
    orders = db.collection("orders");
    await initializeDatabase(db);
    if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) console.warn("No initial admin configured. Set ADMIN_EMAIL and ADMIN_PASSWORD before first setup.");
  }
  if (options.listen === false) return app;
  app.listen(port, () => console.log(`ShopEase is running at http://localhost:${port}`));
}
if (require.main === module) start().catch(error => { console.error("Could not connect to MongoDB:", error.message); process.exitCode = 1; });
process.on("SIGINT", async () => { if (client) await client.close(); process.exit(0); });
module.exports = { app, start };