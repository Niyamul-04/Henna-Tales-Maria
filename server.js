import { createServer } from "node:http";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = readFileSync(path.join(ROOT, "index.html"), "utf8");
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 32 * 1024;
const ORDER_STATUSES = new Set(["pending", "confirmed", "processing", "shipped", "delivered", "cancelled"]);
const CATEGORIES = new Set(["Bridal Henna", "Party / Simple", "Henna Cones", "Henna Aftercare"]);
const PUBLIC_FILES = new Map([
  ["/storefront.js", ["storefront.js", "text/javascript; charset=utf-8"]],
  ["/checkout.css", ["checkout.css", "text/css; charset=utf-8"]],
  ["/admin", ["admin.html", "text/html; charset=utf-8"]],
  ["/admin.html", ["admin.html", "text/html; charset=utf-8"]],
  ["/admin.js", ["admin.js", "text/javascript; charset=utf-8"]],
  ["/admin.css", ["admin.css", "text/css; charset=utf-8"]],
]);

const INITIAL_PRODUCTS = [
  {
    id: "bridal-full-hand",
    value: {
      name: "Bridal Full Hand Henna",
      price: 2500,
      category: "Bridal Henna",
      caption: "Intricate, elegant bridal henna designed for your special day.",
      available: true,
      stockNote: "Book in advance",
      motif: 0,
    },
  },
  {
    id: "semi-bridal",
    value: {
      name: "Semi-Bridal Henna",
      price: 1500,
      category: "Bridal Henna",
      caption: "A graceful bridal look with detailed patterns and a lighter feel.",
      available: true,
      stockNote: "Book in advance",
      motif: 1,
    },
  },
  {
    id: "simple-party-henna",
    value: {
      name: "Simple Party Henna",
      price: 600,
      category: "Party / Simple",
      caption: "A beautiful everyday design for parties and celebrations.",
      available: true,
      stockNote: "Limited slots",
      motif: 2,
    },
  },
  {
    id: "organic-cone-single",
    value: {
      name: "Organic Henna Cone (1 pc)",
      price: 180,
      category: "Henna Cones",
      caption: "Fresh organic henna cone, prepared in small batches.",
      available: true,
      stockNote: "Fresh batch",
      motif: 3,
    },
  },
  {
    id: "organic-cone-combo",
    value: {
      name: "Organic Henna Cone (3 pcs Combo)",
      price: 450,
      oldPrice: 540,
      category: "Henna Cones",
      caption: "Three fresh organic henna cones at a special bundle price.",
      available: true,
      stockNote: "Fresh batch",
      motif: 4,
    },
  },
  {
    id: "finger-henna",
    value: {
      name: "Finger Henna Design",
      price: 400,
      category: "Party / Simple",
      caption: "A soft modern look with delicate finger tips, rings and fine lines.",
      available: true,
      stockNote: "15–25 min",
      motif: 5,
    },
  },
  {
    id: "baby-shower-holud",
    value: {
      name: "Baby Shower / Holud Special",
      price: 1200,
      category: "Party / Simple",
      caption: "A bright, playful design for holud and baby shower celebrations.",
      available: false,
      stockNote: "Booking currently full",
      motif: 6,
    },
  },
  {
    id: "henna-aftercare-oil",
    value: {
      name: "Henna Aftercare Oil",
      price: 350,
      category: "Henna Aftercare",
      caption: "Aftercare oil to help your henna stain develop beautifully.",
      available: true,
      stockNote: "Limited stock",
      motif: 7,
    },
  },
];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function jsonResponse(response, status, value, headers = {}) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(JSON.stringify(value));
}

function parseCookies(header = "") {
  const cookies = new Map();
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return cookies;
}

function normalizePhone(value) {
  const compact = String(value ?? "").replace(/[\s()-]/g, "");
  if (/^01[3-9]\d{8}$/.test(compact)) return `+88${compact}`;
  if (/^\+?8801[3-9]\d{8}$/.test(compact)) return compact.startsWith("+") ? compact : `+${compact}`;
  return null;
}

function validateProduct(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Invalid product details.");
  }
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const caption = typeof value.caption === "string" ? value.caption.trim() : "";
  const category = typeof value.category === "string" ? value.category : "";
  const price = Number(value.price);
  const oldPrice = value.oldPrice === "" || value.oldPrice == null ? undefined : Number(value.oldPrice);
  const motif = Number(value.motif ?? 0);
  if (name.length < 2 || name.length > 100) throw new HttpError(400, "Product name must be 2–100 characters.");
  if (!Number.isSafeInteger(price) || price < 1 || price > 10000000) throw new HttpError(400, "Enter a valid product price.");
  if (oldPrice !== undefined && (!Number.isSafeInteger(oldPrice) || oldPrice < price || oldPrice > 10000000)) {
    throw new HttpError(400, "The original price must be greater than or equal to the current price.");
  }
  if (!CATEGORIES.has(category)) throw new HttpError(400, "Choose a valid product category.");
  if (caption.length < 3 || caption.length > 500) throw new HttpError(400, "Product description must be 3–500 characters.");
  if (!Number.isInteger(motif) || motif < 0 || motif > 20) throw new HttpError(400, "Choose a valid product design.");
  const stockNote = typeof value.stockNote === "string" ? value.stockNote.trim().slice(0, 100) : "";
  return {
    name,
    price,
    ...(oldPrice === undefined ? {} : { oldPrice }),
    category,
    caption,
    available: value.available !== false,
    stockNote,
    motif,
  };
}

function validateSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Invalid shop settings.");
  }
  const shopName = typeof value.shopName === "string" ? value.shopName.trim() : "";
  const whatsapp = typeof value.whatsapp === "string" ? value.whatsapp.replace(/\D/g, "") : "";
  const messenger = typeof value.messenger === "string" ? value.messenger.trim() : "";
  const notice = typeof value.notice === "string" ? value.notice.trim() : "";
  const shippingDhaka = Number(value.shippingDhaka);
  const shippingOutside = Number(value.shippingOutside);
  if (shopName.length < 2 || shopName.length > 80) throw new HttpError(400, "Shop name must be 2–80 characters.");
  if (whatsapp && !/^8801[3-9]\d{8}$/.test(whatsapp)) throw new HttpError(400, "Enter a valid Bangladesh WhatsApp number with country code 880.");
  if (messenger && !/^https:\/\/(www\.)?facebook\.com\/[a-zA-Z0-9._/-]+$/.test(messenger)) {
    throw new HttpError(400, "Enter a valid Facebook Messenger page URL.");
  }
  if (notice.length > 240) throw new HttpError(400, "Shop notice must be no more than 240 characters.");
  for (const charge of [shippingDhaka, shippingOutside]) {
    if (!Number.isSafeInteger(charge) || charge < 0 || charge > 100000) throw new HttpError(400, "Delivery charges must be whole amounts from ৳0 to ৳100,000.");
  }
  return { shopName, whatsapp, messenger, notice, shippingDhaka, shippingOutside };
}

function safeOrder(orderRow) {
  return {
    id: orderRow.id,
    number: orderRow.order_number,
    createdAt: orderRow.created_at,
    status: orderRow.status,
    ...JSON.parse(orderRow.details),
  };
}

function buildServer(options = {}) {
  const dataDir = path.resolve(options.dataDir ?? process.env.DATA_DIR ?? path.join(ROOT, "data"));
  mkdirSync(dataDir, { recursive: true });
  const database = new DatabaseSync(path.join(dataDir, "henna-tales.sqlite"));
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS records (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      value TEXT NOT NULL,
      idempotency_key TEXT,
      PRIMARY KEY (collection, id),
      UNIQUE (collection, idempotency_key)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      details TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_credentials (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      email TEXT NOT NULL,
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL
    );
  `);

  const settingsId = "shop-settings";
  const configuredWhatsapp = options.shopWhatsapp ?? process.env.SHOP_WHATSAPP_NUMBER;
  const defaultSettings = {
    shopName: "Henna Tales By Maria",
    whatsapp: String(configuredWhatsapp || "8801867067453").replace(/\D/g, ""),
    messenger: "https://www.facebook.com/share/1G57Fh9uF4/",
    notice: "Fresh organic batch available • Dhaka home service + delivery across Bangladesh",
    shippingDhaka: 60,
    shippingOutside: 120,
  };
  const insertRecord = database.prepare(
    "INSERT OR IGNORE INTO records (collection, id, value) VALUES (?, ?, ?)",
  );
  for (const product of INITIAL_PRODUCTS) {
    insertRecord.run("henna_products", product.id, JSON.stringify(product.value));
  }
  insertRecord.run("henna_settings", settingsId, JSON.stringify(defaultSettings));
  const savedSettings = database.prepare(
    "SELECT value FROM records WHERE collection = ? AND id = ?",
  ).get("henna_settings", settingsId);
  const currentSettings = JSON.parse(savedSettings.value);
  const legacyWhatsapp = String(currentSettings.whatsapp ?? "").replace(/\D/g, "");
  const legacyMessenger = currentSettings.messenger === "https://www.facebook.com/hennatalesbymaria";
  const migratedSettings = {
    ...currentSettings,
    ...(!legacyWhatsapp || legacyWhatsapp === "8801" ? { whatsapp: defaultSettings.whatsapp } : {}),
    ...(legacyMessenger ? { messenger: defaultSettings.messenger } : {}),
  };
  if (migratedSettings.whatsapp !== currentSettings.whatsapp || migratedSettings.messenger !== currentSettings.messenger) {
    database.prepare("UPDATE records SET value = ? WHERE collection = ? AND id = ?")
      .run(JSON.stringify(migratedSettings), "henna_settings", settingsId);
  }

  const configuredEmail = String(options.adminEmail ?? process.env.ADMIN_EMAIL ?? "owner@hennatales.local").trim().toLowerCase();
  const configuredPassword = options.adminPassword ?? process.env.ADMIN_PASSWORD ?? "";
  const getAdmin = database.prepare("SELECT email, salt, password_hash FROM admin_credentials WHERE id = 1");
  let currentAdmin = getAdmin.get();
  let initialPassword = null;
  if (configuredPassword || !currentAdmin) {
    const salt = randomBytes(16);
    const password = configuredPassword || randomBytes(24).toString("base64url");
    const hash = scryptSync(password, salt, 64);
    database.prepare(`
      INSERT INTO admin_credentials (id, email, salt, password_hash)
      VALUES (1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET email = excluded.email, salt = excluded.salt, password_hash = excluded.password_hash
    `).run(configuredEmail, salt.toString("hex"), hash.toString("hex"));
    currentAdmin = getAdmin.get();
    if (!configuredPassword) initialPassword = password;
  }

  const sessions = new Map();
  const rateLimits = new Map();
  const recordList = database.prepare(
    "SELECT id, value FROM records WHERE collection = ? ORDER BY rowid",
  );
  const recordGet = database.prepare(
    "SELECT id, value FROM records WHERE collection = ? AND id = ?",
  );
  const orderFindByKey = database.prepare(
    "SELECT * FROM orders WHERE idempotency_key = ?",
  );
  const publicConfig = () => {
    const record = recordGet.get("henna_settings", settingsId);
    return JSON.parse(record.value);
  };

  function isRateLimited(key, max, interval) {
    const now = Date.now();
    const entry = rateLimits.get(key);
    if (!entry || entry.expiresAt <= now) {
      rateLimits.set(key, { count: 1, expiresAt: now + interval });
      return false;
    }
    entry.count += 1;
    return entry.count > max;
  }

  function verifyAdmin(request) {
    const token = parseCookies(request.headers.cookie).get("henna_admin");
    if (!token) return false;
    const session = sessions.get(token);
    if (!session) return false;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(token);
      return false;
    }
    session.expiresAt = Date.now() + SESSION_TTL_MS;
    request.adminEmail = session.email;
    return true;
  }

  function requireAdmin(request) {
    if (!verifyAdmin(request)) throw new HttpError(401, "Please sign in as the shop owner.");
  }

  function checkOrigin(request) {
    const origin = request.headers.origin;
    if (!origin) return;
    const host = request.headers.host;
    if (!host || new URL(origin).host !== host) throw new HttpError(403, "This request was not accepted.");
  }

  async function readJson(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request is too large.");
      chunks.push(chunk);
    }
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("not an object");
      return body;
    } catch {
      throw new HttpError(400, "Send a valid JSON request.");
    }
  }

  function setSessionCookie(response, request, token) {
    const secure = Boolean(request.socket.encrypted)
      || (process.env.TRUST_PROXY === "1" && request.headers["x-forwarded-proto"] === "https");
    response.setHeader("Set-Cookie", [
      `henna_admin=${token}`,
      "HttpOnly",
      "SameSite=Lax",
      "Path=/",
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
      ...(secure ? ["Secure"] : []),
    ].join("; "));
  }

  function createOrder(body) {
    const customerName = typeof body.customerName === "string" ? body.customerName.trim() : "";
    const phone = normalizePhone(body.phone);
    const zone = body.zone;
    const areaOrDistrict = typeof body.areaOrDistrict === "string" ? body.areaOrDistrict.trim() : "";
    const address = typeof body.address === "string" ? body.address.trim() : "";
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : "";
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    if (customerName.length < 2 || customerName.length > 80) throw new HttpError(400, "Enter your name (2–80 characters).");
    if (!phone) throw new HttpError(400, "Enter a valid Bangladesh mobile number.");
    if (zone !== "dhaka" && zone !== "outside") throw new HttpError(400, "Choose a delivery area.");
    if (areaOrDistrict.length < 2 || areaOrDistrict.length > 100) throw new HttpError(400, "Enter your area or district.");
    if (address.length < 8 || address.length > 400) throw new HttpError(400, "Enter a complete delivery address.");
    if (!/^[\w-]{8,100}$/.test(idempotencyKey)) throw new HttpError(400, "Refresh the checkout and try again.");
    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
      throw new HttpError(400, "Your cart is empty or contains too many products.");
    }

    const existing = orderFindByKey.get(idempotencyKey);
    if (existing) return safeOrder(existing);

    const normalizedItems = [];
    const quantities = new Map();
    for (const item of body.items) {
      const id = typeof item?.id === "string" ? item.id : "";
      const quantity = Number(item?.quantity);
      const expectedUnitPrice = Number(item?.expectedUnitPrice);
      if (!id || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
        throw new HttpError(400, "Check product quantities and try again.");
      }
      if (!Number.isSafeInteger(expectedUnitPrice) || expectedUnitPrice < 1) {
        throw new HttpError(400, "Refresh the cart and check the product prices.");
      }
      const current = quantities.get(id);
      if (current && current.expectedUnitPrice !== expectedUnitPrice) {
        throw new HttpError(400, "Refresh the cart and try again.");
      }
      quantities.set(id, {
        quantity: (current?.quantity ?? 0) + quantity,
        expectedUnitPrice,
      });
    }
    let subtotal = 0;
    for (const [id, item] of quantities) {
      const { quantity, expectedUnitPrice } = item;
      if (quantity > 10) throw new HttpError(400, "A maximum of 10 of each product can be ordered.");
      const record = recordGet.get("henna_products", id);
      if (!record) throw new HttpError(400, "A product in your cart is no longer available.");
      const product = JSON.parse(record.value);
      if (!product.available) throw new HttpError(400, `${product.name} is currently unavailable.`);
      if (product.price !== expectedUnitPrice) {
        throw new HttpError(409, `The price of ${product.name} has changed. Refresh your cart to review it.`);
      }
      subtotal += product.price * quantity;
      normalizedItems.push({ id, name: product.name, unitPrice: product.price, quantity });
    }
    if (!Number.isSafeInteger(subtotal) || subtotal > 100000000) throw new HttpError(400, "Your order total is too large.");
    const settings = publicConfig();
    const deliveryFee = zone === "dhaka" ? settings.shippingDhaka : settings.shippingOutside;
    const total = subtotal + deliveryFee;
    const id = randomUUID();
    const orderNumber = `HT-${new Date().getFullYear()}-${randomBytes(6).toString("hex").toUpperCase()}`;
    const createdAt = new Date().toISOString();
    const details = {
      customerName,
      phone,
      zone,
      areaOrDistrict,
      address,
      notes,
      items: normalizedItems,
      subtotal,
      deliveryFee,
      total,
      paymentMethod: "Cash on delivery",
    };
    try {
      database.prepare(`
        INSERT INTO orders (id, order_number, idempotency_key, details, status, created_at)
        VALUES (?, ?, ?, ?, 'pending', ?)
      `).run(id, orderNumber, idempotencyKey, JSON.stringify(details), createdAt);
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
        const duplicate = orderFindByKey.get(idempotencyKey);
        if (duplicate) return safeOrder(duplicate);
      }
      throw error;
    }
    return { id, number: orderNumber, createdAt, status: "pending", ...details };
  }

  function confirmationUrl(order) {
    const settings = publicConfig();
    const number = String(settings.whatsapp ?? "").replace(/\D/g, "");
    if (!/^8801[3-9]\d{8}$/.test(number)) return null;
    const itemText = order.items.map((item) => `${item.name} × ${item.quantity}`).join(", ");
    const text = `Assalamu Alaikum! I placed order ${order.number} for ${itemText}. Total: ৳${order.total}. Please confirm.`;
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
  }

  async function handleApi(request, response, url) {
    const pathname = url.pathname;
    if (pathname === "/api/catalog" && request.method === "GET") {
      jsonResponse(response, 200, {
        products: recordList.all("henna_products").map((record) => ({ id: record.id, value: JSON.parse(record.value) })),
        settings: publicConfig(),
      });
      return;
    }

    if (pathname === "/api/admin/session" && request.method === "GET") {
      const authenticated = verifyAdmin(request);
      jsonResponse(response, 200, { authenticated, email: authenticated ? request.adminEmail : null });
      return;
    }

    if (pathname === "/api/admin/login" && request.method === "POST") {
      checkOrigin(request);
      const ip = request.socket.remoteAddress ?? "unknown";
      if (isRateLimited(`login:${ip}`, 8, 15 * 60 * 1000)) throw new HttpError(429, "Too many sign-in attempts. Try again in 15 minutes.");
      const body = await readJson(request);
      currentAdmin = getAdmin.get();
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (email.length > 254 || password.length > 256) throw new HttpError(401, "Email or password is incorrect.");
      const suppliedHash = scryptSync(password, Buffer.from(currentAdmin.salt, "hex"), 64);
      const expectedHash = Buffer.from(currentAdmin.password_hash, "hex");
      const valid = email === currentAdmin.email && timingSafeEqual(suppliedHash, expectedHash);
      if (!valid) throw new HttpError(401, "Email or password is incorrect.");
      const token = randomBytes(32).toString("base64url");
      sessions.set(token, { email, expiresAt: Date.now() + SESSION_TTL_MS });
      setSessionCookie(response, request, token);
      jsonResponse(response, 200, { authenticated: true, email });
      return;
    }

    if (pathname === "/api/admin/logout" && request.method === "POST") {
      checkOrigin(request);
      const token = parseCookies(request.headers.cookie).get("henna_admin");
      if (token) sessions.delete(token);
      jsonResponse(response, 200, { authenticated: false }, {
        "Set-Cookie": "henna_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
      });
      return;
    }

    if (pathname === "/api/orders" && request.method === "POST") {
      checkOrigin(request);
      const ip = request.socket.remoteAddress ?? "unknown";
      if (isRateLimited(`order:${ip}`, 12, 15 * 60 * 1000)) throw new HttpError(429, "Too many orders from this connection. Please try again later.");
      const order = createOrder(await readJson(request));
      jsonResponse(response, 201, { order, confirmationUrl: confirmationUrl(order) });
      return;
    }

    if (pathname === "/api/admin/orders" && request.method === "GET") {
      requireAdmin(request);
      const rows = database.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200").all();
      jsonResponse(response, 200, { orders: rows.map(safeOrder) });
      return;
    }

    const statusMatch = pathname.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})$/i);
    if (statusMatch && request.method === "PATCH") {
      checkOrigin(request);
      requireAdmin(request);
      const body = await readJson(request);
      if (!ORDER_STATUSES.has(body.status)) throw new HttpError(400, "Choose a valid order status.");
      const result = database.prepare("UPDATE orders SET status = ? WHERE id = ?").run(body.status, statusMatch[1]);
      if (result.changes === 0) throw new HttpError(404, "Order not found.");
      jsonResponse(response, 200, { updated: true });
      return;
    }

    if (pathname === "/api/actions" && request.method === "POST") {
      checkOrigin(request);
      const body = await readJson(request);
      const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args : {};
      const collection = args.collection;
      if (!["henna_products", "henna_settings"].includes(collection)) throw new HttpError(400, "Unknown shop data collection.");
      if (body.action === "records.list") {
        jsonResponse(response, 200, {
          data: { records: recordList.all(collection).map((record) => ({ id: record.id, value: JSON.parse(record.value) })) },
        });
        return;
      }
      requireAdmin(request);
      if (body.action === "records.create") {
        const id = randomUUID();
        const value = collection === "henna_products" ? validateProduct(args.value) : validateSettings(args.value);
        const key = typeof args.idempotency_key === "string" ? args.idempotency_key.slice(0, 120) : null;
        const duplicate = key
          ? database.prepare("SELECT id, value FROM records WHERE collection = ? AND idempotency_key = ?").get(collection, key)
          : null;
        if (duplicate) {
          jsonResponse(response, 200, { data: { id: duplicate.id, record: { id: duplicate.id, value: JSON.parse(duplicate.value) } } });
          return;
        }
        database.prepare("INSERT INTO records (collection, id, value, idempotency_key) VALUES (?, ?, ?, ?)")
          .run(collection, id, JSON.stringify(value), key);
        jsonResponse(response, 201, { data: { id, record: { id, value } } });
        return;
      }
      if (body.action === "records.replace") {
        const id = typeof args.id === "string" ? args.id : "";
        const value = collection === "henna_products" ? validateProduct(args.value) : validateSettings(args.value);
        const result = database.prepare("UPDATE records SET value = ? WHERE collection = ? AND id = ?")
          .run(JSON.stringify(value), collection, id);
        if (!result.changes) throw new HttpError(404, "Shop record not found.");
        jsonResponse(response, 200, { data: { id, record: { id, value } } });
        return;
      }
      if (body.action === "records.delete") {
        const id = typeof args.id === "string" ? args.id : "";
        if (collection === "henna_settings" && id === settingsId) throw new HttpError(400, "Shop settings cannot be deleted.");
        const result = database.prepare("DELETE FROM records WHERE collection = ? AND id = ?").run(collection, id);
        if (!result.changes) throw new HttpError(404, "Shop record not found.");
        jsonResponse(response, 200, { data: { id, deleted: true } });
        return;
      }
      throw new HttpError(400, "Unsupported shop data action.");
    }

    jsonResponse(response, 404, { error: "Not found." });
  }

  const server = createServer((request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    const task = url.pathname.startsWith("/api/")
      ? handleApi(request, response, url)
      : servePage(request, response, url.pathname);
    task.catch((error) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error("Request failed:", error.message);
      jsonResponse(response, status, {
        error: status === 500 ? "The request could not be completed. Please try again." : error.message,
      });
    });
  });

  function servePage(request, response, pathname) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      jsonResponse(response, 405, { error: "Method not allowed." }, { Allow: "GET, HEAD" });
      return Promise.resolve();
    }
    if (pathname === "/") {
      const injected = INDEX_HTML
        .replace(
          "Available products gulo ekhane dekhte parbe. Order-er jonno WhatsApp ba Messenger-e knock dao — kono checkout lagbe na.",
          "Available products dekhun, cart-e jog korun, ebong COD checkout-e delivery details diye order korun.",
        )
        .replace(
          "Kono complicated checkout nei. Pochondo koro, knock dao, confirm koro — hoye gelo.",
          "Product choose korun, secure checkout-e COD order din, ar WhatsApp-e order confirm korun.",
        )
        .replace(
          '<script data-metaai-app-links>',
          '<link rel="stylesheet" href="/checkout.css"><script src="/storefront.js"></script><script data-metaai-app-links>',
        );
      response.writeHead(200, {
        "Cache-Control": "no-cache",
        "Content-Type": "text/html; charset=utf-8",
      });
      response.end(request.method === "HEAD" ? undefined : injected);
      return Promise.resolve();
    }
    const asset = PUBLIC_FILES.get(pathname);
    if (!asset) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return Promise.resolve();
    }
    const file = readFileSync(path.join(ROOT, asset[0]));
    response.writeHead(200, {
      "Cache-Control": "no-cache",
      "Content-Type": asset[1],
    });
    response.end(request.method === "HEAD" ? undefined : file);
    return Promise.resolve();
  }

  return {
    server,
    close() {
      database.close();
    },
    initialPassword,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = buildServer();
  const port = Number(process.env.PORT ?? 3000);
  app.server.listen(port, "0.0.0.0", () => {
    console.log(`Henna Tales store is ready at http://localhost:${port}`);
    if (app.initialPassword) {
      console.log(`Initial admin email: ${process.env.ADMIN_EMAIL ?? "owner@hennatales.local"}`);
      console.log(`Initial admin password (save it now): ${app.initialPassword}`);
    }
  });
}

export { buildServer };
