let ready;
module.exports = async function handler(req, res) {
  try {
    if (!process.env.MONGODB_URI) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ error: "Store API is not configured. Set MONGODB_URI in the Vercel project environment." }));
    }
    const { app, start } = require("../backend/server");
    ready ||= start({ listen: false });
    await ready;
    return app(req, res);
  } catch (error) {
    console.error("ShopEase API initialization failed:", error.message);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ error: "Store API is temporarily unavailable." }));
  }
};