const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const output = path.join(root, "vercel-output");
const adminSource = path.join(root, "admin panel");
const storeSource = path.join(root, "user site");

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

let html = fs.readFileSync(path.join(adminSource, "admin.html"), "utf8");
html = html.replace('<html lang="en">', '<html lang="en" data-admin-mode="local">');
html = html.replace('../user%20site/script.js', '/store/script.js');
fs.writeFileSync(path.join(output, "index.html"), html);

let adminScript = fs.readFileSync(path.join(adminSource, "admin.js"), "utf8");
adminScript = adminScript.replace('"../user%20site/index.html"', '"/store/index.html"');
adminScript = adminScript.replace(
    /if \(window\.location\.protocol !== "file:"\) \{\s*(const adminKey = requestAdminApiKey\(\);)/,
    'if (window.location.protocol !== "file:" && document.documentElement.dataset.adminMode !== "local") {\n    $1'
);
fs.writeFileSync(path.join(output, "admin.js"), adminScript);
fs.copyFileSync(path.join(adminSource, "admin.css"), path.join(output, "admin.css"));
fs.cpSync(storeSource, path.join(output, "store"), { recursive: true });

console.log("Built the static ShopEase admin panel for Vercel.");
