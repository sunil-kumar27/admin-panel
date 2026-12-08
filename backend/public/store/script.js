const products = [];
const PRODUCT_STORAGE_KEY = "shopease-products-v1";


function escapeProductHTML(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function isSafeProductImage(image) {
    if (typeof image !== "string" || image.length > 3000000 || /[\u0000-\u001f]/.test(image)) return false;
    if (!image) return true;
    if (/^data:image\/(jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(image)) return true;
    if (image.length > 500) return false;
    if (image.startsWith("//")) return false;

    const scheme = image.match(/^([a-z][a-z\d+.-]*):/i);
    return !scheme || ["http", "https"].includes(scheme[1].toLowerCase());
}

function isValidSavedProductList(savedProducts) {
    if (!Array.isArray(savedProducts)) return false;

    const ids = new Set();
    return savedProducts.every(product => {
        if (!product || typeof product !== "object") return false;
        const valid = Number.isSafeInteger(product.id)
            && product.id > 0
            && typeof product.name === "string"
            && product.name.trim().length > 0
            && product.name.length <= 80
            && Number.isFinite(product.price)
            && product.price > 0
            && typeof product.category === "string"
            && product.category.trim().length > 0
            && product.category.length <= 40
            && typeof product.image === "string"
            && isSafeProductImage(product.image)
            && !ids.has(product.id);

        if (valid) ids.add(product.id);
        return valid;
    });
}

function loadSavedProducts() {
    try {
        const savedCatalog = localStorage.getItem(PRODUCT_STORAGE_KEY);
        if (savedCatalog === null) return;

        const savedProducts = JSON.parse(savedCatalog);
        if (!isValidSavedProductList(savedProducts)) {
            console.error("Saved product catalog is invalid; it will be replaced by the database catalog when available.");
            return;
        }

        products.splice(0, products.length, ...savedProducts);
    } catch (error) {
        console.error("Could not load the cached product catalog.", error);
    }
}

function saveProducts() {
    try {
        localStorage.setItem(PRODUCT_STORAGE_KEY, JSON.stringify(products));
        if (window.location.protocol !== "file:" && /\/admin(?:\/|$)|admin-panel/.test(window.location.pathname)) {
            const key = requestAdminApiKey();
            if (key) fetch("/api/products", {
                method: "PUT",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
                body: JSON.stringify(products)
            }).then(response => {
                if (!response.ok) throw new Error("MongoDB did not save the product catalog.");
            }).catch(error => console.error(error));
        }
        return true;
    } catch (error) {
        console.error("Could not save the product catalog to browser storage.", error);
        return false;
    }
}

function requestAdminApiKey() {
    try {
        let key = sessionStorage.getItem("shopease-admin-api-key");
        if (!key) {
            key = window.prompt("Enter the ADMIN_API_KEY configured on the server:");
            if (key) sessionStorage.setItem("shopease-admin-api-key", key.trim());
        }
        return key ? key.trim() : "";
    } catch (error) { return ""; }
}

const formatCurrency = (amount) =>
    new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 0
    }).format(amount);

let cart = [];
let selectedCategory = "All";

function renderCategories() {
    const categories = ["All", ...new Set(products.map(product => product.category))];
    const categoryFilter = document.getElementById("category-filter");

    if (!categoryFilter) return;

    categoryFilter.innerHTML = categories
        .map(
            category => `
                <button
                    class="category-btn ${selectedCategory === category ? "active" : ""}"
                    data-category="${escapeProductHTML(category)}">
                    ${escapeProductHTML(category)}
                </button>
            `
        )
        .join("");

    categoryFilter.querySelectorAll(".category-btn").forEach(button => {
        button.addEventListener("click", () => selectCategory(button.dataset.category));
    });

    const shortcuts = document.getElementById("category-shortcuts-list");
    if (shortcuts) {
        const shortcutCategories = ["All", ...new Set(products.map(product => product.category))];
        shortcuts.innerHTML = shortcutCategories.map(category => {
            const product = products.find(item => item.category === category);
            const image = product ? product.image : "images/hero-shopping.jpg";
            const label = category === "All" ? "Everything" : category;
            return `<button class="category-shortcut ${selectedCategory === category ? "active" : ""}" type="button" data-shortcut-category="${escapeProductHTML(category)}"><span class="category-shortcut-image"><img src="${escapeProductHTML(image)}" alt="" loading="lazy"></span><span>${escapeProductHTML(label)}</span></button>`;
        }).join("");
        shortcuts.querySelectorAll("[data-shortcut-category]").forEach(button => button.addEventListener("click", () => selectCategory(button.dataset.shortcutCategory)));
    }
}

function displayProducts(list = products) {
    const productList = document.getElementById("product-list");

    if (!productList) {
        console.error("Product list element not found!");
        return;
    }

    productList.innerHTML = "";
    const count = document.getElementById("product-count");
    if (count) count.textContent = `${list.length} ${list.length === 1 ? "item" : "items"}`;

    if (!list.length) {
        productList.innerHTML = '<p class="no-products">No products found!</p>';
        return;
    }

    list.forEach(product => {
        productList.innerHTML += `
            <article class="product-card" data-category="${escapeProductHTML(product.category)}">
                <div class="product-media">
                    <span class="product-category">${escapeProductHTML(product.category)}</span>
                    <img src="${escapeProductHTML(product.image || "images/hero-shopping.jpg")}" alt="${escapeProductHTML(product.name)}" loading="lazy" onerror="this.hidden=true;">
                    ${product.stock <= 0 ? '<span class="product-stock-badge">Sold out</span>' : ""}
                </div>
                <div class="product-info">
                    <div class="product-copy">
                        <h3>${escapeProductHTML(product.name)}</h3>
                        <p class="stock-availability">${product.stock > 0 ? `${product.stock} available` : "Out of stock"}</p>
                    </div>
                    <p class="price">${formatCurrency(product.price)}</p>
                    <div class="product-actions">
                        <button class="add-btn product-details-btn" type="button" onclick="showProductDetails(${product.id})">View details</button>
                        <button class="add-btn secondary" type="button" onclick="addToCart(${product.id}, this)" ${product.stock <= 0 ? "disabled" : ""}>Add to cart</button>
                    </div>
                </div>
            </article>
        `;
    });
}

function filterProducts() {
    document.getElementById("return-request-form")?.addEventListener("submit",async event=>{event.preventDefault();const form=event.currentTarget,message=document.getElementById("return-request-message");try{const response=await fetch("/api/returns",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(new FormData(form)))});const result=await response.json();if(!response.ok)throw new Error(result.error||"Return request could not be sent.");message.textContent=`Request ${result.id} was received. Refund status: ${result.refundStatus}.`;form.reset()}catch(error){message.textContent=error.message}});
const searchInput = document.getElementById("product-search");
    const searchValue = searchInput ? searchInput.value.toLowerCase() : "";

    const filtered = products.filter(product => {
        const matchesSearch = `${product.name} ${product.category}`.toLowerCase().includes(searchValue);
        const matchesCategory = selectedCategory === "All" || product.category === selectedCategory;
        return matchesSearch && matchesCategory;
    });

    const sort = document.getElementById("product-sort")?.value || "featured";
    if (sort === "price-low") filtered.sort((a, b) => a.price - b.price);
    else if (sort === "price-high") filtered.sort((a, b) => b.price - a.price);
    else if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
    displayProducts(filtered);
}

function selectCategory(category) {
    selectedCategory = category;
    renderCategories();
    filterProducts();
}

function refreshStorefrontProducts() {
    cart = cart.flatMap(item => {
        const currentProduct = products.find(product => product.id === item.id);
        return currentProduct ? [{ ...currentProduct, quantity: item.quantity }] : [];
    });

    if (selectedCategory !== "All" && !products.some(product => product.category === selectedCategory)) {
        selectedCategory = "All";
    }

    renderCategories();
    filterProducts();
    updateCart();
}

function animateProductToCart(productId, trigger) {
    const panel = document.getElementById("cart-panel");
    const cartButton = document.querySelector("#storefront-view .cart-btn");
    const openCart = () => { if (panel) panel.style.display = "block"; };
    const source = trigger?.closest(".product-card")?.querySelector(".product-media img")
        || document.getElementById("detail-image");

    if (!source || !cartButton || !source.getBoundingClientRect().width
        || window.matchMedia("(prefers-reduced-motion: reduce)").matches
        || typeof source.animate !== "function") {
        openCart();
        return;
    }

    const from = source.getBoundingClientRect();
    const to = cartButton.getBoundingClientRect();
    const scale = 0.16;
    const x = to.left + to.width / 2 - (from.left + from.width / 2);
    const y = to.top + to.height / 2 - (from.top + from.height / 2);
    const flyingImage = source.cloneNode(true);
    Object.assign(flyingImage.style, {
        position: "fixed", left: `${from.left}px`, top: `${from.top}px`,
        width: `${from.width}px`, height: `${from.height}px`, margin: "0", padding: "0",
        objectFit: "contain", borderRadius: "12px", pointerEvents: "none",
        zIndex: "2000", transformOrigin: "center center", willChange: "transform, opacity"
    });
    document.body.appendChild(flyingImage);

    const flight = flyingImage.animate([
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
        { transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity: 0.25 }
    ], { duration: 620, easing: "cubic-bezier(.2,.75,.25,1)" });

    flight.onfinish = () => {
        flyingImage.remove();
        cartButton.classList.remove("cart-bump");
        void cartButton.offsetWidth;
        cartButton.classList.add("cart-bump");
        openCart();
        window.setTimeout(() => cartButton.classList.remove("cart-bump"), 450);
    };
    flight.oncancel = () => flyingImage.remove();
}
function addToCart(id, trigger) {
    const product = products.find(item => item.id === id);

    if (!product) return;

    const existingItem = cart.find(item => item.id === id);
    if ((existingItem ? existingItem.quantity : 0) >= product.stock) {
        alert(product.stock > 0 ? `Only ${product.stock} unit${product.stock === 1 ? "" : "s"} available.` : "This product is out of stock.");
        return;
    }

    if (existingItem) {
        existingItem.quantity += 1;
    } else {
        cart.push({ ...product, quantity: 1 });
    }

    updateCart();
    animateProductToCart(id, trigger);
}

function updateCart() {
    const cartItems = document.getElementById("cart-items");
    const cartCount = document.getElementById("cart-count");
    const cartTotal = document.getElementById("cart-total");

    if (!cartItems || !cartCount || !cartTotal) return;

    let total = 0;
    let count = 0;

    cartItems.innerHTML = cart.length ? "" : '<p class="cart-empty">Your cart is empty. Add something you love to get started.</p>';

    cart.forEach(item => {
        total += item.price * item.quantity;
        count += item.quantity;

        cartItems.innerHTML += `
            <div class="cart-item">
                <div>
                    <strong>${item.name}</strong>
                    <p>${formatCurrency(item.price)} &times; ${item.quantity}</p>
                </div>
                <button class="remove-btn" onclick="removeFromCart(${item.id})">Remove</button>
            </div>
        `;
    });

    cartCount.textContent = count;
    cartTotal.textContent = formatCurrency(total);
}

function removeFromCart(id) {
    cart = cart.filter(item => item.id !== id);
    updateCart();
}

function toggleCart() {
    const panel = document.getElementById("cart-panel");

    if (!panel) return;

    panel.style.display = panel.style.display === "block" ? "none" : "block";
}

function checkout() {
    if (!cart.length) {
        alert("Your cart is empty!");
        return;
    }

    const checkoutItems = document.getElementById("checkout-items");
    const checkoutTotal = document.getElementById("checkout-total");
    const checkoutModal = document.getElementById("checkout-modal");
    const cartPanel = document.getElementById("cart-panel");
    const confirmation = document.getElementById("order-confirmation");
    const formView = document.getElementById("checkout-form-view");

    if (!checkoutItems || !checkoutTotal || !checkoutModal) return;

    const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    checkoutItems.innerHTML = cart.map(item => `
        <p>${item.name} &times; ${item.quantity}<strong>${formatCurrency(item.price * item.quantity)}</strong></p>
    `).join("");
    checkoutTotal.textContent = formatCurrency(total);

    if (confirmation) confirmation.hidden = true;
    if (formView) formView.hidden = false;
    if (cartPanel) cartPanel.style.display = "none";
    checkoutModal.style.display = "flex";
    checkoutModal.setAttribute("aria-hidden", "false");
}

function closeCheckout() {
    const checkoutModal = document.getElementById("checkout-modal");
    const checkoutForm = document.getElementById("checkout-form");

    if (!checkoutModal) return;

    checkoutModal.style.display = "none";
    checkoutModal.setAttribute("aria-hidden", "true");
    if (checkoutForm) checkoutForm.reset();
}

function backToCart() {
    const checkoutModal = document.getElementById("checkout-modal");
    const cartPanel = document.getElementById("cart-panel");

    if (!checkoutModal || !cartPanel) return;

    checkoutModal.style.display = "none";
    checkoutModal.setAttribute("aria-hidden", "true");
    cartPanel.style.display = "block";
}

const ORDER_STORAGE_KEY = "shopease-orders-v1";
function loadOrders() {
    try {
        const saved = JSON.parse(localStorage.getItem(ORDER_STORAGE_KEY) || "[]");
        return Array.isArray(saved) ? saved.filter(order => order && typeof order.id === "string" && typeof order.customer === "string" && Array.isArray(order.items)) : [];
    } catch (error) { return []; }
}
let orders = loadOrders();
function saveOrders() {
    try {
        localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(orders));
        if (window.location.protocol !== "file:" && /\/admin(?:\/|$)|admin-panel/.test(window.location.pathname)) {
            const key = requestAdminApiKey();
            if (key) fetch("/api/orders", {
                method: "PUT",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
                body: JSON.stringify(orders)
            }).then(response => {
                if (!response.ok) throw new Error("MongoDB did not save the order changes.");
            }).catch(error => console.error(error));
        }
        return true;
    }
    catch (error) { return false; }
}

async function applyCheckoutCoupon() {
    const input=document.getElementById("checkout-coupon"), message=document.getElementById("checkout-coupon-message"), code=input?.value.trim().toUpperCase();
    const subtotal=cart.reduce((sum,item)=>sum+item.price*item.quantity,0);
    if(!code){if(message)message.textContent="Enter a coupon code.";return;}
    try{const response=await fetch("/api/coupons/validate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code,subtotal})});const result=await response.json();if(!response.ok)throw new Error(result.error||"Coupon could not be applied.");if(message)message.textContent=`${result.code} applied. You save ${formatCurrency(result.discount)} before shipping and tax.`;}
    catch(error){if(message)message.textContent=error.message;}
}
window.applyCheckoutCoupon=applyCheckoutCoupon;
async function placeOrder(event) {
    event.preventDefault();

    if (!cart.length) return;

    const unavailable = cart.find(item => {
        const product = products.find(product => product.id === item.id);
        return !product || item.quantity > product.stock;
    });
    if (unavailable) {
        alert(`${unavailable.name} no longer has enough stock. Please update your cart.`);
        return;
    }

    const form = document.getElementById("checkout-form");
    const checkoutModal = document.getElementById("checkout-modal");
    const orderScreen = document.getElementById("order-screen");
    const confirmationMessage = document.getElementById("confirmation-message");
    const orderItems = document.getElementById("order-items");
    const orderCustomerName = document.getElementById("order-customer-name");
    const orderEmail = document.getElementById("order-email");
    const orderAddress = document.getElementById("order-address");
    const orderPhone = document.getElementById("order-phone");
    const orderPayment = document.getElementById("order-payment");
    const orderTotal = document.getElementById("order-total");

    if (!form || !form.reportValidity() || !checkoutModal || !orderScreen || !confirmationMessage || !orderItems || !orderCustomerName || !orderEmail || !orderAddress || !orderPhone || !orderPayment || !orderTotal) return;

    const orderNumber = `SE-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    let total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const formData = new FormData(form);

    const newOrder = {
        id: orderNumber,
        createdAt: new Date().toISOString(),
        coupon: String(formData.get("coupon") || "").trim().toUpperCase(),
        customer: String(formData.get("name") || "").trim(),
        email: String(formData.get("email") || "").trim(),
        phone: String(formData.get("phone") || "").trim(),
        address: `${formData.get("address")}, ${formData.get("city")}, ${formData.get("pincode")}`,
        payment: String(formData.get("payment") || ""),
        items: cart.map(item => ({ id: item.id, name: item.name, price: item.price, quantity: item.quantity })),
        total,
        status: "New",
        tracking: ""
    };
    if (window.location.protocol !== "file:") {
        try {
            const response = await fetch("/api/orders", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(newOrder)
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "The order could not be saved.");
            newOrder.total = result.total; total = result.total; newOrder.discount=result.discount; newOrder.shipping=result.shipping; newOrder.tax=result.tax;
        } catch (error) {
            alert(`${error.message} Please try again after checking the server connection.`);
            return;
        }
    }
    orders.unshift(newOrder);
    const orderSaved = saveOrders();
    cart.forEach(item => {
        const product = products.find(product => product.id === item.id);
        if (product) product.stock -= item.quantity;
    });
    const inventorySaved = saveProducts();

    confirmationMessage.textContent = `Order ${orderNumber} Â· No payment was collected${orderSaved && inventorySaved ? "" : " Â· Could not save all order or inventory changes to browser storage"}`;
    orderItems.innerHTML = cart.map(item => `
        <p class="order-item"><span>${item.name} &times; ${item.quantity}</span><strong>${formatCurrency(item.price * item.quantity)}</strong></p>
    `).join("");
    orderCustomerName.textContent = formData.get("name");
    orderEmail.textContent = formData.get("email");
    orderAddress.textContent = `${formData.get("address")}, ${formData.get("city")}, ${formData.get("pincode")}`;
    orderPhone.textContent = formData.get("phone");
    orderPayment.textContent = formData.get("payment");
    orderTotal.textContent = formatCurrency(total);

    cart = [];
    updateCart();
    checkoutModal.style.display = "none";
    checkoutModal.setAttribute("aria-hidden", "true");
    orderScreen.style.display = "flex";
    orderScreen.setAttribute("aria-hidden", "false");
}

function closeOrderScreen() {
    const orderScreen = document.getElementById("order-screen");
    const checkoutForm = document.getElementById("checkout-form");

    if (!orderScreen) return;

    orderScreen.style.display = "none";
    orderScreen.setAttribute("aria-hidden", "true");
    if (checkoutForm) checkoutForm.reset();
    document.getElementById("products")?.scrollIntoView({ behavior: "smooth" });
}

function showProductDetails(id) {
    const product = products.find(item => item.id === id);

    if (!product) return;

    const detailImage = document.getElementById("detail-image");
    const detailName = document.getElementById("detail-name");
    const detailPrice = document.getElementById("detail-price");
    const detailDescription = document.getElementById("detail-description");
    const detailQuantity = document.getElementById("detail-quantity");
    const productModal = document.getElementById("product-modal");

    if (!detailImage || !detailName || !detailPrice || !detailDescription || !detailQuantity || !productModal) return;

    detailImage.src = product.image || "images/hero-shopping.jpg";
    detailImage.alt = product.name;
    detailName.textContent = product.name;
    detailPrice.textContent = formatCurrency(product.price);
    detailDescription.textContent = product.description || `Discover our ${product.name}. Add a description from the admin panel for product-specific details.`;
    detailQuantity.value = 1;
    detailQuantity.max = String(product.stock);
    detailQuantity.disabled = product.stock <= 0;
    const addButton = productModal.querySelector(".detail-info .add-btn");
    if (addButton) addButton.disabled = product.stock <= 0;

    productModal.style.display = "flex";
}

function closeProductDetails() {
    const productModal = document.getElementById("product-modal");
    if (productModal) {
        productModal.style.display = "none";
    }
}

function addDetailProductToCart(trigger) {
    const detailQuantity = document.getElementById("detail-quantity");
    const detailName = document.getElementById("detail-name");

    if (!detailQuantity || !detailName) return;

    const product = products.find(item => item.name === detailName.textContent.trim());
    const quantity = Number(detailQuantity.value);

    if (!product || !Number.isSafeInteger(quantity) || quantity < 1) return;

    const existingItem = cart.find(item => item.id === product.id);
    const alreadyInCart = existingItem ? existingItem.quantity : 0;
    if (alreadyInCart + quantity > product.stock) {
        alert(product.stock > alreadyInCart ? `Only ${product.stock - alreadyInCart} more unit${product.stock - alreadyInCart === 1 ? "" : "s"} available.` : "This product is out of stock.");
        return;
    }

    if (existingItem) {
        existingItem.quantity += quantity;
    } else {
        cart.push({ ...product, quantity });
    }

    updateCart();
    animateProductToCart(product.id, trigger);
    closeProductDetails();
}

const searchInput = document.getElementById("product-search");
if (searchInput) {
    searchInput.addEventListener("input", filterProducts);
}
document.getElementById("product-sort")?.addEventListener("change", filterProducts);

loadSavedProducts();
if (window.location.protocol !== "file:") {
    fetch("/api/products").then(response => response.ok ? response.json() : null).then(remoteProducts => {
        if (!Array.isArray(remoteProducts) || !isValidSavedProductList(remoteProducts)) return;
        products.splice(0, products.length, ...remoteProducts);
        try { localStorage.setItem(PRODUCT_STORAGE_KEY, JSON.stringify(products)); }
        catch (error) { console.warn("Could not cache the MongoDB catalog in browser storage.", error); }
        refreshStorefrontProducts();
    }).catch(error => console.warn("MongoDB catalog is unavailable; showing any previously cached catalog.", error));
}
renderCategories();
displayProducts();
updateCart();

try {
    const websiteSettings = JSON.parse(localStorage.getItem("shopease-admin-settings-v1") || "{}");
    const siteName = typeof websiteSettings.siteName === "string" && websiteSettings.siteName.trim() ? websiteSettings.siteName.trim() : "ShopEase";
    const brand = document.querySelector(".logo-word");
    if (brand && brand.firstChild) brand.firstChild.nodeValue = siteName;
    const aboutTitle = document.querySelector(".about h2");
    if (aboutTitle) aboutTitle.textContent = `About ${siteName}`;
    document.title = `${siteName} - Online Shopping`;
    const announcement = document.getElementById("store-announcement");
    if (announcement) {
        announcement.textContent = typeof websiteSettings.announcement === "string" && websiteSettings.announcement.trim() ? websiteSettings.announcement.trim() : "Free shipping on orders over â‚¹1,999 Â· Discover the latest edit";
        announcement.hidden = false;
    }
    const support = document.getElementById("store-support-email");
    if (support) support.textContent = websiteSettings.supportEmail ? `Support: ${websiteSettings.supportEmail}` : "";
} catch (error) { /* Keep the default storefront identity when browser settings are unavailable. */ }





if (window.location.protocol !== "file:") {
    fetch("/api/store-settings").then(response=>response.ok?response.json():null).then(settings=>{
        if(!settings)return;
        const name=typeof settings.name==="string"&&settings.name.trim()?settings.name.trim():"ShopEase";
        const brand=document.querySelector(".logo-word");if(brand)brand.textContent=name;
        const about=document.querySelector(".about h2");if(about)about.textContent=`About ${name}`;
        document.title=`${name} - Online Shopping`;
        const support=document.getElementById("store-support-email");if(support)support.textContent=settings.contactEmail?`Support: ${settings.contactEmail}`:"";
        const announcement=document.getElementById("store-announcement");if(announcement){announcement.textContent=settings.announcement||announcement.textContent;announcement.hidden=false;}
        const mark=document.querySelector(".logo-mark");let image=document.querySelector(".logo-image");
        if(settings.logoUrl){if(!image){image=document.createElement("img");image.className="logo-image";image.alt=`${name} logo`;document.querySelector(".logo")?.prepend(image)}image.src=settings.logoUrl;if(mark)mark.hidden=true;}else{image?.remove();if(mark)mark.hidden=false;}
    }).catch(()=>{});
}