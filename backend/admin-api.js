const crypto = require("node:crypto");
const {
  ADMIN_ROLES, ORDER_STATUSES, RETURN_STATUSES, couponDiscount, hashPassword,
  httpError, normalizeCategory, normalizeCoupon, normalizeProduct, publicAdmin,
  validEmail, verifyPassword
} = require("./domain");

const COOKIE = "shopease_admin";
const DAY = 24 * 60 * 60 * 1000;
const collections = ["products", "categories", "orders", "customers", "coupons", "returns", "notifications", "activityLogs", "inventory", "admins", "sessions", "settings"];

async function initializeDatabase(db, env = process.env) {
  for (const name of collections) await db.collection(name);
  await Promise.all([
    db.collection("products").createIndex({ id: 1 }, { unique: true }),
    db.collection("products").createIndex({ sku: 1 }, { unique: true, sparse: true }),
    db.collection("categories").createIndex({ id: 1 }, { unique: true }),
    db.collection("categories").createIndex({ name: 1 }, { unique: true }),
    db.collection("orders").createIndex({ id: 1 }, { unique: true }),
    db.collection("orders").createIndex({ createdAt: -1 }),
    db.collection("customers").createIndex({ email: 1 }, { unique: true, sparse: true }),
    db.collection("coupons").createIndex({ code: 1 }, { unique: true }),
    db.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection("sessions").createIndex({ tokenHash: 1 }, { unique: true }),
    db.collection("activityLogs").createIndex({ createdAt: -1 }),
    db.collection("notifications").createIndex({ createdAt: -1 })
  ]);
  const admins = db.collection("admins");
  const count = await admins.countDocuments();
  if (!count && env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    const email = env.ADMIN_EMAIL.trim().toLowerCase();
    if (!validEmail(email) || env.ADMIN_PASSWORD.length < 12) throw new Error("ADMIN_EMAIL or ADMIN_PASSWORD is invalid; use a valid email and password of at least 12 characters.");
    await admins.insertOne({ name: env.ADMIN_NAME || "Store Admin", email, passwordHash: hashPassword(env.ADMIN_PASSWORD), role: "superAdmin", active: true, createdAt: new Date() });
    console.log("Initial super admin created from environment settings.");
  }
}

function installAdminApi(app, db, options = {}) {
  const secure = options.secureCookies !== false;
  const col = name => db.collection(name);
  const audit = async (req, action, entity, entityId) => col("activityLogs").insertOne({ actor: req.admin?.email || "system", role: req.admin?.role || "system", action, entity, entityId: String(entityId || ""), createdAt: new Date() });
  const auth = async (req, res, next) => {
    try {
      const raw = (req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
      if (!raw) throw httpError(401, "Please sign in.");
      const tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
      const session = await col("sessions").findOne({ tokenHash, expiresAt: { $gt: new Date() } });
      if (!session) throw httpError(401, "Your session expired. Please sign in again.");
      const admin = await col("admins").findOne({ _id: session.adminId, active: true });
      if (!admin) throw httpError(401, "This admin account is inactive.");
      req.admin = admin; req.session = session; next();
    } catch (e) { next(e); }
  };
  const roles = (...allowed) => (req, _res, next) => allowed.includes(req.admin.role) ? next() : next(httpError(403, "Your role cannot perform this action."));
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const list = (name, sort = { createdAt: -1 }) => wrap(async (_req, res) => res.json(await col(name).find({}, { projection: { _id: 0, passwordHash: 0 } }).sort(sort).limit(5000).toArray()));

  app.post("/api/admin/login", wrap(async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const admin = await col("admins").findOne({ email, active: true });
    if (!admin && await col("admins").countDocuments() === 0) throw httpError(503, "Admin setup is incomplete. Set ADMIN_EMAIL and a unique ADMIN_PASSWORD of at least 12 characters in the deployment environment, then redeploy.");
    if (!admin || !verifyPassword(req.body?.password, admin.passwordHash)) throw httpError(401, "Email or password is incorrect. Check the admin email and password configured when the first admin account was created.");
    const token = crypto.randomBytes(32).toString("base64url");
    await col("sessions").insertOne({ tokenHash: crypto.createHash("sha256").update(token).digest("hex"), adminId: admin._id, createdAt: new Date(), expiresAt: new Date(Date.now() + 8 * DAY) });
    res.cookie(COOKIE, token, { httpOnly: true, secure: secure && (req.secure || process.env.NODE_ENV === "production"), sameSite: "strict", path: "/api", maxAge: 8 * DAY });
    await audit({ admin }, "login", "admin", admin._id);
    res.json({ admin: publicAdmin(admin) });
  }));
  app.post("/api/admin/logout", auth, wrap(async (req, res) => { await col("sessions").deleteOne({ _id: req.session._id }); await audit(req, "logout", "admin", req.admin._id); res.clearCookie(COOKIE, { httpOnly: true, secure: secure && (req.secure || process.env.NODE_ENV === "production"), sameSite: "strict", path: "/api" }).json({ ok: true }); }));
  app.get("/api/admin/me", auth, (req, res) => res.json({ admin: publicAdmin(req.admin) }));

  app.get("/api/store-settings",wrap(async(_req,res)=>{const value=await col("settings").findOne({key:"store"},{projection:{_id:0,key:0}});res.json(value?{name:value.name,logoUrl:value.logoUrl||"",announcement:value.announcement||"",contactEmail:value.contactEmail||"",contactPhone:value.contactPhone||"",currency:"INR",shippingCharge:value.shippingCharge||0,taxRate:value.taxRate||0}:{name:"ShopEase",logoUrl:"",announcement:"",contactEmail:"",contactPhone:"",currency:"INR",shippingCharge:0,taxRate:0});}));
  app.use("/api/manage", auth);
  app.get("/api/manage/dashboard", wrap(async (_req, res) => {
    const [products, orders, customers, revenue, pending, lowStock, recent, top, monthly] = await Promise.all([
      col("products").countDocuments(), col("orders").countDocuments(), col("orders").aggregate([{ $match: { email: { $type: "string", $ne: "" } } }, { $group: { _id: { $toLower: "$email" } } }, { $count: "total" }]).toArray(),
      col("orders").aggregate([{ $match: { status: { $ne: "Cancelled" } } }, { $group: { _id: null, total: { $sum: "$total" } } }]).toArray(),
      col("orders").countDocuments({ status: { $in: ["Pending", "New"] } }), col("products").countDocuments({ stock: { $lte: 5 } }),
      col("orders").find({}, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(8).toArray(),
      col("orders").aggregate([{ $match: { status: { $ne: "Cancelled" } } }, { $unwind: "$items" }, { $group: { _id: "$items.id", name: { $first: "$items.name" }, quantity: { $sum: "$items.quantity" } } }, { $sort: { quantity: -1 } }, { $limit: 5 }]).toArray(),
      col("orders").aggregate([{ $addFields: { createdDate: { $convert: { input: "$createdAt", to: "date", onError: null, onNull: null } } } }, { $match: { createdDate: { $gte: new Date(new Date().getFullYear(), new Date().getMonth() - 5, 1) }, status: { $ne: "Cancelled" } } }, { $group: { _id: { year: { $year: "$createdDate" }, month: { $month: "$createdDate" } }, revenue: { $sum: "$total" }, orders: { $sum: 1 } } }, { $sort: { "_id.year": 1, "_id.month": 1 } }]).toArray()    ]);
    res.json({ products, orders, customers: customers[0]?.total || 0, revenue: revenue[0]?.total || 0, pending, lowStock, recent, top, monthly });
  }));

  app.get("/api/manage/products", list("products", { updatedAt: -1 }));
  app.post("/api/manage/products", roles("superAdmin", "admin"), wrap(async (req, res) => {
    const id = Number.isSafeInteger(req.body?.id) && req.body.id > 0 ? req.body.id : (await col("products").find({}, { projection: { id: 1 } }).sort({ id: -1 }).limit(1).next())?.id + 1 || 1;
    const product = normalizeProduct({ ...req.body, id });
    product.createdAt = new Date(); await col("products").insertOne(product); await audit(req, "created", "product", id); res.status(201).json(product);
  }));
  app.put("/api/manage/products/:id", roles("superAdmin", "admin"), wrap(async (req, res) => {
    const id = Number(req.params.id), old = await col("products").findOne({ id }); if (!old) throw httpError(404, "Product not found.");
    const product = normalizeProduct({ ...req.body, id }, old); await col("products").replaceOne({ id }, product); await audit(req, "updated", "product", id); res.json(product);
  }));
  app.delete("/api/manage/products/:id", roles("superAdmin", "admin"), wrap(async (req, res) => { const id = Number(req.params.id); const r = await col("products").deleteOne({ id }); if (!r.deletedCount) throw httpError(404, "Product not found."); await audit(req, "deleted", "product", id); res.json({ ok: true }); }));

  app.get("/api/manage/categories", wrap(async (_req,res)=>{const categories=await col("categories").find({}, {projection:{_id:0}}).sort({name:1}).toArray();const counts=await col("products").aggregate([{ $group:{_id:"$category",count:{$sum:1}} }]).toArray();const map=new Map(counts.map(item=>[item._id,item.count]));res.json(categories.map(item=>({...item,productCount:map.get(item.name)||0})));}));
  app.post("/api/manage/categories", roles("superAdmin", "admin"), wrap(async (req, res) => { const id = (await col("categories").find({}, { projection: { id: 1 } }).sort({ id: -1 }).limit(1).next())?.id + 1 || 1; const value = normalizeCategory({ ...req.body, id }); await col("categories").insertOne(value); await audit(req, "created", "category", id); res.status(201).json(value); }));
  app.put("/api/manage/categories/:id", roles("superAdmin", "admin"), wrap(async (req, res) => { const id=Number(req.params.id),old=await col("categories").findOne({id}); if(!old) throw httpError(404,"Category not found."); const value=normalizeCategory(req.body,old),session=db.client.startSession(); try { await session.withTransaction(async()=>{ await col("categories").replaceOne({id},value,{session}); if(old.name!==value.name) await col("products").updateMany({category:old.name},{$set:{category:value.name,updatedAt:new Date()}},{session}); }); } finally { await session.endSession(); } await audit(req,"updated","category",id); res.json(value); }));  app.delete("/api/manage/categories/:id", roles("superAdmin"), wrap(async (req, res) => { const id = Number(req.params.id), category = await col("categories").findOne({ id }); if (!category) throw httpError(404, "Category not found."); if (await col("products").countDocuments({ category: category.name })) throw httpError(409, "Move or remove this category's products first."); await col("categories").deleteOne({ id }); await audit(req, "deleted", "category", id); res.json({ ok: true }); }));

  app.get("/api/manage/orders", list("orders"));
  app.patch("/api/manage/orders/:id", roles("superAdmin", "admin", "staff"), wrap(async (req, res) => {
    const update = {}; if (req.body?.status) { if (!ORDER_STATUSES.includes(req.body.status)) throw httpError(400, "Invalid order status."); update.status = req.body.status; }
    for (const key of ["tracking", "shippingStatus", "estimatedDelivery"]) if (typeof req.body?.[key] === "string") update[key] = req.body[key].slice(0, 120);
    if (!Object.keys(update).length) throw httpError(400, "No valid update provided.");
    let result;
    if (update.status === "Cancelled") {
      const session = db.client?.startSession?.(); if (!session) throw httpError(503, "Order cancellation is temporarily unavailable.");
      try { await session.withTransaction(async () => {
        const old = await col("orders").findOne({ id: req.params.id }, { session }); if (!old) throw httpError(404, "Order not found.");
        if (old.status !== "Cancelled") for (const item of old.items || []) await col("products").updateOne({ id: item.id }, { $inc: { stock: item.quantity }, $set: { availability: "Available", updatedAt: new Date() } }, { session });
        await col("orders").updateOne({ id: req.params.id }, { $set: update }, { session }); result = await col("orders").findOne({ id: req.params.id }, { session, projection: { _id: 0 } });
      }); } finally { await session.endSession(); }
    } else result = await col("orders").findOneAndUpdate({ id: req.params.id }, { $set: update }, { returnDocument: "after", projection: { _id: 0 } });
    if (!result) throw httpError(404, "Order not found."); await audit(req, "updated", "order", req.params.id); res.json(result);
  }));  app.get("/api/manage/customers", wrap(async (_req, res) => {
    const values = await col("orders").aggregate([{ $group: { _id: "$email", name: { $first: "$customer" }, phone: { $first: "$phone" }, address: { $first: "$address" }, totalOrders: { $sum: 1 }, totalSpent: { $sum: "$total" }, registeredAt: { $min: "$createdAt" } } }, { $sort: { registeredAt: -1 } }]).toArray(); res.json(values.map(({ _id, ...v }) => ({ email: _id, ...v })));
  }));
  app.get("/api/manage/customers/:email",wrap(async(req,res)=>{const email=decodeURIComponent(req.params.email).trim().toLowerCase();const history=await col("orders").find({email},{projection:{_id:0}}).sort({createdAt:-1}).limit(200).toArray();if(!history.length)throw httpError(404,"No orders found for this customer.");res.json({customer:{name:history[0].customer,email,phone:history[0].phone,address:history[0].address,totalOrders:history.length,totalSpent:history.filter(o=>o.status!=="Cancelled").reduce((sum,o)=>sum+o.total,0)},orders:history});}));
  app.get("/api/manage/inventory-history",wrap(async(_req,res)=>res.json(await col("inventory").find({}, {projection:{_id:0}}).sort({createdAt:-1}).limit(1000).toArray())));
  app.get("/api/manage/inventory", list("products", { stock: 1 }));
  app.patch("/api/manage/inventory/:id", roles("superAdmin", "admin", "staff"), wrap(async (req, res) => { const stock = Number(req.body?.stock); if (!Number.isSafeInteger(stock) || stock < 0) throw httpError(400, "Stock must be a non-negative whole number."); const id = Number(req.params.id), before = await col("products").findOne({ id }); if (!before) throw httpError(404, "Product not found."); const result = await col("products").findOneAndUpdate({ id }, { $set: { stock, availability: stock ? "Available" : "Unavailable", updatedAt: new Date() } }, { returnDocument: "after", projection: { _id: 0 } }); await col("inventory").insertOne({ productId: id, delta: stock - before.stock, stock, actor: req.admin.email, createdAt: new Date() }); await audit(req, "stock changed", "product", id); res.json(result); }));

  app.get("/api/manage/coupons", list("coupons", { updatedAt: -1 }));
  app.post("/api/manage/coupons", roles("superAdmin", "admin"), wrap(async (req, res) => { const value = normalizeCoupon(req.body); value.createdAt = new Date(); await col("coupons").insertOne(value); await audit(req, "created", "coupon", value.code); res.status(201).json(value); }));
  app.put("/api/manage/coupons/:code", roles("superAdmin", "admin"), wrap(async (req, res) => { const old = await col("coupons").findOne({ code: req.params.code.toUpperCase() }); if (!old) throw httpError(404, "Coupon not found."); const value = normalizeCoupon(req.body, old); await col("coupons").replaceOne({ _id: old._id }, value); await audit(req, "updated", "coupon", value.code); res.json(value); }));
  app.delete("/api/manage/coupons/:code", roles("superAdmin", "admin"), wrap(async (req, res) => { const r = await col("coupons").deleteOne({ code: req.params.code.toUpperCase() }); if (!r.deletedCount) throw httpError(404, "Coupon not found."); await audit(req, "deleted", "coupon", req.params.code); res.json({ ok: true }); }));
  app.post("/api/coupons/validate", wrap(async (req, res) => { const code = String(req.body?.code || "").trim().toUpperCase(); const subtotal = Number(req.body?.subtotal); if (!Number.isFinite(subtotal) || subtotal < 0) throw httpError(400, "Invalid subtotal."); const coupon = await col("coupons").findOne({ code }); const discount = couponDiscount(coupon, subtotal); if (!discount) throw httpError(400, "Coupon is unavailable or does not apply to this order."); res.json({ code, discount }); }));

  app.post("/api/returns", wrap(async (req, res) => {
    const orderId=String(req.body?.orderId||"").trim().slice(0,40), email=String(req.body?.email||"").trim().toLowerCase(), reason=String(req.body?.reason||"").trim().slice(0,500);
    if(!orderId||!validEmail(email)||reason.length<5) throw httpError(400,"Enter the order ID, order email, and a return reason.");
    const order=await col("orders").findOne({id:orderId,email}); if(!order) throw httpError(404,"Matching order not found.");
    if(["Cancelled","Pending"].includes(order.status)) throw httpError(409,"This order is not eligible for a return yet.");
    if(await col("returns").findOne({orderId,email})) throw httpError(409,"A return request already exists for this order.");
    const id=crypto.randomUUID(),record={id,orderId,email,customer:order.customer,reason,status:"Pending",refundStatus:"Not processed",createdAt:new Date()};
    await col("returns").insertOne(record); await col("notifications").insertOne({type:"return",message:`Return requested for order ${orderId}`,returnId:id,createdAt:new Date(),read:false}); res.status(201).json(record);
  }));
  app.get("/api/manage/returns", list("returns"));
  app.patch("/api/manage/returns/:id", roles("superAdmin", "admin"), wrap(async (req, res) => { const status = req.body?.status; if (!RETURN_STATUSES.includes(status)) throw httpError(400, "Invalid return status."); const result = await col("returns").findOneAndUpdate({ id: req.params.id }, { $set: { status, reviewedBy: req.admin.email, reviewedAt: new Date() } }, { returnDocument: "after", projection: { _id: 0 } }); if (!result) throw httpError(404, "Return request not found."); await audit(req, "return " + status.toLowerCase(), "return", req.params.id); res.json(result); }));
  app.get("/api/manage/admins", roles("superAdmin"), wrap(async (_req,res)=>res.json((await col("admins").find({}, {projection:{passwordHash:0}}).toArray()).map(publicAdmin))));
  app.post("/api/manage/admins", roles("superAdmin"), wrap(async (req,res)=>{ const name=String(req.body?.name||"").trim().slice(0,80),email=String(req.body?.email||"").trim().toLowerCase(),role=req.body?.role,passwordHash=hashPassword(req.body?.password); if(!name||!validEmail(email)||!ADMIN_ROLES.includes(role)||role==="superAdmin") throw httpError(400,"Enter a valid name, email, and Admin or Staff role."); const admin={name,email,role,active:true,passwordHash,createdAt:new Date()}; const result=await col("admins").insertOne(admin); await audit(req,"created","admin",result.insertedId); res.status(201).json(publicAdmin({...admin,_id:result.insertedId})); }));
  app.patch("/api/manage/admins/:id", roles("superAdmin"), wrap(async(req,res)=>{ const {ObjectId}=require("mongodb"); if(!ObjectId.isValid(req.params.id)) throw httpError(400,"Invalid admin ID."); const target=new ObjectId(req.params.id); if(target.equals(req.admin._id)) throw httpError(400,"You cannot deactivate your own account here."); if(typeof req.body?.active!=="boolean") throw httpError(400,"Choose whether the account is active."); const result=await col("admins").findOneAndUpdate({_id:target,role:{$ne:"superAdmin"}},{$set:{active:req.body.active,updatedAt:new Date()}},{returnDocument:"after",projection:{passwordHash:0}}); if(!result) throw httpError(404,"Staff account not found."); await audit(req,req.body.active?"activated":"deactivated","admin",target); res.json(publicAdmin(result)); }));
  app.patch("/api/manage/notifications/:id/read",wrap(async(req,res)=>{const {ObjectId}=require("mongodb");const filter=ObjectId.isValid(req.params.id)?{_id:new ObjectId(req.params.id)}:{id:req.params.id};const result=await col("notifications").findOneAndUpdate(filter,{$set:{read:true,readAt:new Date()}},{returnDocument:"after",projection:{_id:0}});if(!result)throw httpError(404,"Notification not found.");res.json(result);}));
  app.get("/api/manage/notifications",wrap(async(_req,res)=>{const rows=await col("notifications").find({}).sort({createdAt:-1}).limit(5000).toArray();res.json(rows.map(({_id,...row})=>({...row,id:row.id||String(_id)})));}));
  app.get("/api/manage/notifications", list("notifications"));
  app.get("/api/manage/activity-logs", roles("superAdmin", "admin"), list("activityLogs"));
  app.get("/api/manage/settings", wrap(async (_req, res) => { res.json(await col("settings").findOne({ key: "store" }, { projection: { _id: 0, key: 0 } }) || { name: "ShopEase", currency: "INR", shippingCharge: 0, taxRate: 0 }); }));
  app.put("/api/manage/settings", roles("superAdmin", "admin"), wrap(async (req, res) => { const settings = { name: String(req.body?.name || "ShopEase").trim().slice(0, 80), contactEmail: String(req.body?.contactEmail || "").trim().slice(0, 254), contactPhone: String(req.body?.contactPhone || "").trim().slice(0, 40), logoUrl: validImage(req.body?.logoUrl||"") ? String(req.body?.logoUrl||"").slice(0,2800000) : "", announcement: String(req.body?.announcement||"").trim().slice(0,180), currency: "INR", shippingCharge: Math.max(0, Number(req.body?.shippingCharge) || 0), taxRate: Math.min(100, Math.max(0, Number(req.body?.taxRate) || 0)), updatedAt: new Date() }; await col("settings").updateOne({ key: "store" }, { $set: settings }, { upsert: true }); await audit(req, "updated", "settings", "store"); res.json(settings); }));
  app.get("/api/manage/reports", wrap(async (req, res) => { const from = req.query.from ? new Date(req.query.from) : new Date(Date.now() - 30 * DAY); const to = req.query.to ? new Date(req.query.to) : new Date(); if (Number.isNaN(from.valueOf()) || Number.isNaN(to.valueOf())) throw httpError(400, "Invalid report date range."); const results = await col("orders").aggregate([{ $addFields: { createdDate: { $convert: { input: "$createdAt", to: "date", onError: null, onNull: null } } } }, { $match: { createdDate: { $gte: from, $lte: to }, status: { $ne: "Cancelled" } } }, { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdDate" } }, orders: { $sum: 1 }, revenue: { $sum: "$total" } } }, { $sort: { _id: 1 } }]).toArray(); res.json(results); }));

  app.post("/api/admin/change-password", auth, wrap(async (req, res) => { if (!verifyPassword(req.body?.currentPassword, req.admin.passwordHash)) throw httpError(401, "Current password is incorrect."); const passwordHash = hashPassword(req.body?.newPassword); await col("admins").updateOne({ _id: req.admin._id }, { $set: { passwordHash, updatedAt: new Date() } }); await col("sessions").deleteMany({ adminId: req.admin._id }); res.clearCookie(COOKIE, { httpOnly: true, secure: secure && (req.secure || process.env.NODE_ENV === "production"), sameSite: "strict", path: "/api" }).json({ ok: true, message: "Password changed. Sign in again." }); }));
}

module.exports = { initializeDatabase, installAdminApi };