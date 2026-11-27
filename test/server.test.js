import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { buildServer } from "../server.js";

const dataDir = mkdtempSync(path.join(tmpdir(), "henna-tales-test-"));
const app = buildServer({
  dataDir,
  adminEmail: "owner@example.test",
  adminPassword: "test-only-password-123",
});
let baseUrl;
let adminCookie;

before(async () => {
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    app.server.close((error) => (error ? reject(error) : resolve()));
  });
  app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function json(pathname, { method = "GET", body, cookie } = {}) {
  const response = await fetch(new URL(pathname, baseUrl), {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { response, data: await response.json() };
}

test("shop serves the storefront and the configured delivery prices", async () => {
  const page = await fetch(baseUrl);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /\/storefront\.js/);
  const { response, data } = await json("/api/catalog");
  assert.equal(response.status, 200);
  assert.equal(data.products.length, 8);
  assert.equal(data.settings.shippingDhaka, 60);
  assert.equal(data.settings.shippingOutside, 120);
  assert.equal(data.settings.whatsapp, "8801867067453");
  assert.equal(data.settings.messenger, "https://www.facebook.com/share/1G57Fh9uF4/");
});

test("admin writes and order records require authentication", async () => {
  const write = await json("/api/actions", {
    method: "POST",
    body: {
      action: "records.create",
      args: { collection: "henna_products", value: { name: "Test", price: 10 } },
    },
  });
  assert.equal(write.response.status, 401);

  const orders = await json("/api/admin/orders");
  assert.equal(orders.response.status, 401);

  const wrongLogin = await json("/api/admin/login", {
    method: "POST",
    body: { email: "owner@example.test", password: "wrong-password" },
  });
  assert.equal(wrongLogin.response.status, 401);

  const login = await json("/api/admin/login", {
    method: "POST",
    body: { email: "owner@example.test", password: "test-only-password-123" },
  });
  assert.equal(login.response.status, 200);
  adminCookie = login.response.headers.get("set-cookie").split(";")[0];
});

test("server calculates COD totals and prevents stale or altered prices", async () => {
  const invalidPrice = await json("/api/orders", {
    method: "POST",
    body: {
      customerName: "Test Customer",
      phone: "01712345678",
      zone: "dhaka",
      areaOrDistrict: "Dhanmondi",
      address: "House 10, Road 5, Dhanmondi, Dhaka",
      idempotencyKey: "test-order-stale-price",
      items: [{ id: "bridal-full-hand", quantity: 1, expectedUnitPrice: 1 }],
    },
  });
  assert.equal(invalidPrice.response.status, 409);

  const body = {
    customerName: "Test Customer",
    phone: "01712345678",
    zone: "dhaka",
    areaOrDistrict: "Dhanmondi",
    address: "House 10, Road 5, Dhanmondi, Dhaka",
    idempotencyKey: "test-order-valid-price",
    items: [{ id: "bridal-full-hand", quantity: 1, expectedUnitPrice: 2500 }],
  };
  const first = await json("/api/orders", { method: "POST", body });
  assert.equal(first.response.status, 201);
  assert.equal(first.data.order.subtotal, 2500);
  assert.equal(first.data.order.deliveryFee, 60);
  assert.equal(first.data.order.total, 2560);
  assert.equal(first.data.order.paymentMethod, "Cash on delivery");
  assert.ok(first.data.confirmationUrl.startsWith("https://wa.me/8801867067453"));

  const retry = await json("/api/orders", { method: "POST", body });
  assert.equal(retry.response.status, 201);
  assert.equal(retry.data.order.id, first.data.order.id);

  const orders = await json("/api/admin/orders", { cookie: adminCookie });
  assert.equal(orders.response.status, 200);
  assert.equal(orders.data.orders.length, 1);
  assert.equal(orders.data.orders[0].customerName, "Test Customer");
});

test("only owner can change shop data and order status", async () => {
  const catalog = await json("/api/catalog");
  const productId = catalog.data.products[0].id;
  const productWrite = await json("/api/actions", {
    method: "POST",
    cookie: adminCookie,
    body: {
      action: "records.replace",
      args: {
        collection: "henna_products",
        id: productId,
        value: { ...catalog.data.products[0].value, price: 2600 },
      },
    },
  });
  assert.equal(productWrite.response.status, 200);

  const settingsWrite = await json("/api/actions", {
    method: "POST",
    cookie: adminCookie,
    body: {
      action: "records.replace",
      args: {
        collection: "henna_settings",
        id: "shop-settings",
        value: { ...catalog.data.settings, whatsapp: "8801712345678" },
      },
    },
  });
  assert.equal(settingsWrite.response.status, 200);
  assert.match(settingsWrite.data.data.record.value.whatsapp, /^8801/);

  const orders = await json("/api/admin/orders", { cookie: adminCookie });
  const orderId = orders.data.orders[0].id;
  const status = await json(`/api/admin/orders/${orderId}`, {
    method: "PATCH",
    cookie: adminCookie,
    body: { status: "confirmed" },
  });
  assert.equal(status.response.status, 200);
});
