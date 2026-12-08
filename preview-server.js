const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const storeRoot = path.join(__dirname, "user site");
const adminRoot = path.join(__dirname, "admin panel");
const previewAdminKey = "local-preview";
const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml"
};
let catalog = [];
let orders = [];

function sendJson(res, status, data) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
}

function readJson(req) {
    return new Promise((resolve, reject) => {
        let body = "";
        req.setEncoding("utf8");
        req.on("data", chunk => {
            body += chunk;
            if (body.length > 4_000_000) {
                reject(Object.assign(new Error("Request is too large."), { status: 413 }));
                req.destroy();
            }
        });
        req.on("end", () => {
            try { resolve(JSON.parse(body || "{}")); }
            catch { reject(Object.assign(new Error("Invalid JSON."), { status: 400 })); }
        });
        req.on("error", reject);
    });
}

function authorized(req) {
    return req.headers.authorization === `Bearer ${previewAdminKey}`;
}

async function handleApi(req, res, pathname) {
    if (pathname === "/api/health" && req.method === "GET") {
        sendJson(res, 200, { ok: true, mode: "preview" });
        return true;
    }
    if (pathname === "/api/products" && req.method === "GET") {
        sendJson(res, 200, catalog);
        return true;
    }
    if (pathname === "/api/products" && req.method === "PUT") {
        if (!authorized(req)) { sendJson(res, 401, { error: "Use the local preview admin key." }); return true; }
        const value = await readJson(req);
        if (!Array.isArray(value) || value.length > 500 || !value.every(product => product && Number.isSafeInteger(product.id) && typeof product.name === "string" && Number.isFinite(product.price) && typeof product.category === "string" && typeof product.image === "string" && Number.isSafeInteger(product.stock) && product.stock >= 0)) {
            sendJson(res, 400, { error: "Invalid product catalog." });
            return true;
        }
        catalog = value;
        sendJson(res, 200, { ok: true, modified: catalog.length });
        return true;
    }
    if (pathname === "/api/orders" && req.method === "POST") {
        const order = await readJson(req);
        if (!order || typeof order.id !== "string" || typeof order.customer !== "string" || !Array.isArray(order.items) || !order.items.length || !Number.isFinite(order.total)) {
            sendJson(res, 400, { error: "Invalid demo order." });
            return true;
        }
        const saved = { ...order, createdAt: new Date().toISOString(), status: "New", tracking: "" };
        orders = [saved, ...orders.filter(item => item.id !== saved.id)];
        sendJson(res, 201, saved);
        return true;
    }
    if (pathname === "/api/orders" && (req.method === "GET" || req.method === "PUT")) {
        if (!authorized(req)) { sendJson(res, 401, { error: "Use the local preview admin key." }); return true; }
        if (req.method === "GET") { sendJson(res, 200, orders); return true; }
        const updates = await readJson(req);
        if (!Array.isArray(updates)) { sendJson(res, 400, { error: "Invalid order list." }); return true; }
        const byId = new Map(updates.filter(item => item && typeof item.id === "string").map(item => [item.id, item]));
        orders = orders.map(order => {
            const update = byId.get(order.id);
            return update ? { ...order, status: String(update.status || order.status), tracking: String(update.tracking || "") } : order;
        });
        sendJson(res, 200, { ok: true });
        return true;
    }
    const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)$/);
    if (orderMatch && req.method === "PATCH") {
        if (!authorized(req)) { sendJson(res, 401, { error: "Use the local preview admin key." }); return true; }
        const update = await readJson(req);
        const order = orders.find(item => item.id === decodeURIComponent(orderMatch[1]));
        if (!order) { sendJson(res, 404, { error: "Order not found." }); return true; }
        if (typeof update.status === "string") order.status = update.status;
        if (typeof update.tracking === "string") order.tracking = update.tracking;
        sendJson(res, 200, order);
        return true;
    }
    if (pathname.startsWith("/api/")) { sendJson(res, 404, { error: "Preview API route not found." }); return true; }
    return false;
}

http.createServer(async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST" && req.method !== "PUT" && req.method !== "PATCH") {
        res.writeHead(405, { "Allow": "GET, HEAD, POST, PUT, PATCH" }).end("Method not allowed");
        return;
    }

    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname); }
    catch { res.writeHead(400).end("Bad request"); return; }

    try {
        if (await handleApi(req, res, pathname)) return;
    } catch (error) {
        sendJson(res, error.status || 500, { error: error.status ? error.message : "Preview API request failed." });
        return;
    }

    if (pathname === "/admin") { res.writeHead(302, { Location: "/admin-panel/admin.html" }).end(); return; }
    const isAdmin = pathname.startsWith("/admin-panel/");
    const root = isAdmin ? adminRoot : storeRoot;
    let relativePath = isAdmin ? pathname.slice("/admin-panel/".length) : pathname.slice(1);
    if (pathname === "/") relativePath = "index.html";
    const target = path.resolve(root, relativePath || "index.html");
    if (target !== root && !target.startsWith(root + path.sep)) { res.writeHead(403).end("Forbidden"); return; }

    fs.readFile(target, (error, data) => {
        if (error) { res.writeHead(error.code === "ENOENT" ? 404 : 500).end("File unavailable"); return; }
        res.writeHead(200, { "Content-Type": types[path.extname(target).toLowerCase()] || "application/octet-stream" });
        res.end(req.method === "HEAD" ? undefined : data);
    });
}).listen(Number(process.env.PORT) || 3000, "127.0.0.1", () => {
    console.log(`ShopEase preview is running at http://localhost:${Number(process.env.PORT) || 3000}`);
    console.log(`Local preview admin API key: ${previewAdminKey}`);
    console.log("Preview orders and catalog changes stay in memory and reset when this process stops.");
});
