const crypto = require("node:crypto");

const ORDER_STATUSES = ["Pending", "Processing", "Shipped", "Delivered", "Cancelled"];
const PAYMENT_STATUSES = ["pending", "paid", "failed", "refunded"];
const ADMIN_ROLES = ["superAdmin", "admin", "staff"];
const RETURN_STATUSES = ["Pending", "Approved", "Rejected", "Received"];

function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value, max = 500) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function validEmail(value) {
    return typeof value === "string" && value.length <= 254
        && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function validImage(value) {
    if (typeof value !== "string" || value.length > 2_800_000 || /[\u0000-\u001f]/.test(value)) return false;
    if (!value) return true;
    if (/^data:image\/(jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) return true;
    if (value.startsWith("//")) return false;
    if (/^[a-z][a-z\d+.-]*:/i.test(value)) return /^https?:/i.test(value);
    return !value.split(/[?#]/, 1)[0].split("/").includes("..");
}

function normalizeProduct(input, existing = {}) {
    if (!isRecord(input)) throw httpError(400, "Product must be an object.");
    const name = cleanText(input.name, 80);
    const description = cleanText(input.description, 1500);
    const category = cleanText(input.category, 40);
    const sku = cleanText(input.sku || existing.sku || `SKU-${existing.id ?? input.id}`, 40).toUpperCase();
    const price = Number(input.price);
    const discountPrice = input.discountPrice === "" || input.discountPrice == null ? null : Number(input.discountPrice);
    const stock = Number(input.stock);
    const sourceImages = Array.isArray(input.images) ? input.images : (input.image ? [input.image] : []);
    const images = sourceImages.map(value => cleanText(value, 2_800_000)).filter(Boolean);

    if (!name || !category || !Number.isFinite(price) || price <= 0 || price > 1_000_000_000) {
        throw httpError(400, "Enter a product name, category, and valid price.");
    }
    if (discountPrice !== null && (!Number.isFinite(discountPrice) || discountPrice <= 0 || discountPrice >= price)) {
        throw httpError(400, "Discount price must be positive and lower than the regular price.");
    }
    if (!Number.isSafeInteger(stock) || stock < 0 || stock > 1_000_000_000) {
        throw httpError(400, "Stock must be a non-negative whole number.");
    }
    if (sku && !/^[A-Z0-9._-]{1,40}$/.test(sku)) throw httpError(400, "SKU can contain letters, numbers, dots, underscores, and hyphens.");
    if (images.length > 8 || !images.every(validImage) || images.join("").length > 12_000_000) {
        throw httpError(400, "Use up to 8 valid images with a combined size below 12 MB.");
    }

    return {
        ...existing,
        id: existing.id ?? input.id,
        name,
        description,
        price,
        discountPrice,
        category,
        sku,
        images,
        image: images[0] || "",
        stock,
        isActive: input.isActive === undefined ? existing.isActive !== false : input.isActive === true,
        availability: stock > 0 && input.isActive !== false ? "Available" : "Unavailable",
        updatedAt: new Date()
    };
}

function normalizeCategory(input, existing = {}) {
    if (!isRecord(input)) throw httpError(400, "Category must be an object.");
    const name = cleanText(input.name, 40);
    const description = cleanText(input.description, 500);
    const image = cleanText(input.image, 2_800_000);
    if (!name) throw httpError(400, "Category name is required.");
    if (!validImage(image)) throw httpError(400, "Category image must be a safe URL or image data.");
    return {
        ...existing,
        id: existing.id ?? input.id,
        name,
        slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        description,
        image,
        isActive: input.isActive === undefined ? existing.isActive !== false : input.isActive === true,
        updatedAt: new Date()
    };
}

function normalizeCoupon(input, existing = {}) {
    if (!isRecord(input)) throw httpError(400, "Coupon must be an object.");
    const code = cleanText(input.code, 32).toUpperCase();
    const discountType = input.discountType;
    const value = Number(input.value);
    const minimumOrderValue = Number(input.minimumOrderValue || 0);
    const usageLimit = input.usageLimit === "" || input.usageLimit == null ? null : Number(input.usageLimit);
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw httpError(400, "Coupon code must be 3-32 letters, numbers, underscores, or hyphens.");
    if (!["percent", "fixed"].includes(discountType) || !Number.isFinite(value) || value <= 0) throw httpError(400, "Enter a valid percentage or fixed discount.");
    if (discountType === "percent" && value > 100) throw httpError(400, "Percentage discounts cannot exceed 100%.");
    if (!Number.isFinite(minimumOrderValue) || minimumOrderValue < 0) throw httpError(400, "Minimum order value must be zero or more.");
    if (usageLimit !== null && (!Number.isSafeInteger(usageLimit) || usageLimit < 1)) throw httpError(400, "Usage limit must be a positive whole number.");
    if (expiresAt && Number.isNaN(expiresAt.valueOf())) throw httpError(400, "Expiry date is invalid.");
    return {
        ...existing,
        code,
        discountType,
        value,
        minimumOrderValue,
        usageLimit,
        usedCount: existing.usedCount || 0,
        expiresAt,
        isActive: input.isActive === undefined ? existing.isActive !== false : input.isActive === true,
        updatedAt: new Date()
    };
}

function couponDiscount(coupon, subtotal, now = new Date()) {
    if (!coupon || !coupon.isActive) return 0;
    if (coupon.expiresAt && new Date(coupon.expiresAt) < now) return 0;
    if (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) return 0;
    if (subtotal < (coupon.minimumOrderValue || 0)) return 0;
    const discount = coupon.discountType === "percent" ? subtotal * coupon.value / 100 : coupon.value;
    return Math.min(subtotal, Math.max(0, Math.round(discount * 100) / 100));
}

function hashPassword(password, salt = crypto.randomBytes(16)) {
    if (typeof password !== "string" || password.length < 12 || password.length > 200) {
        throw httpError(400, "Password must be 12-200 characters.");
    }
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    return `scrypt$16384$8$1$${salt.toString("hex")}$${derived.toString("hex")}`;
}

function verifyPassword(password, encoded) {
    if (typeof password !== "string" || typeof encoded !== "string") return false;
    const parts = encoded.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const salt = Buffer.from(parts[4], "hex");
    const expected = Buffer.from(parts[5], "hex");
    if (salt.length !== 16 || expected.length !== 64) return false;
    const actual = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    return crypto.timingSafeEqual(actual, expected);
}

function publicAdmin(admin) {
    if (!admin) return null;
    return { id: String(admin._id), name: admin.name, email: admin.email, role: admin.role, active: admin.active };
}

module.exports = {
    ADMIN_ROLES,
    ORDER_STATUSES,
    PAYMENT_STATUSES,
    RETURN_STATUSES,
    couponDiscount,
    hashPassword,
    httpError,
    isRecord,
    normalizeCategory,
    normalizeCoupon,
    normalizeProduct,
    publicAdmin,
    validEmail,
    validImage,
    verifyPassword
};