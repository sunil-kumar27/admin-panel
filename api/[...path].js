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
    const forwarded = req.query?.__path ?? req.query?.path;
    if (forwarded) {
      const requestUrl = new URL(req.url, `https://${req.headers.host || "localhost"}`);
      requestUrl.searchParams.delete("__path");
      requestUrl.searchParams.delete("path");
      const apiPath = Array.isArray(forwarded) ? forwarded.join("/") : String(forwarded);
      req.url = `/api/${apiPath}${requestUrl.search}`;
    }
    return app(req, res);
  } catch (error) {
    console.error("ShopEase API initialization failed:", error.message);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    const message = /ADMIN_EMAIL or ADMIN_PASSWORD is invalid|at least 12 characters/i.test(error.message)
      ? "Admin setup needs attention: use a valid ADMIN_EMAIL and an ADMIN_PASSWORD with at least 12 characters, then redeploy."
      : "Store API is temporarily unavailable. Check the Vercel function logs and database connection.";
    return res.end(JSON.stringify({ error: message }));
  }
};