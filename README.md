# Henna Tales shop

This project runs the existing Henna Tales storefront with a private Node.js backend. It adds server-validated cash-on-delivery checkout, Bangladesh delivery charges, a persistent product catalogue, and an owner-only order dashboard.

## Run locally

Requirements: Node.js 22.13 or later (the server uses Node's built-in SQLite module; Node may print its upstream experimental-module warning).

1. Copy `.env.example` to `.env`.
2. Leave `ADMIN_PASSWORD` empty for the first run to generate a strong password, or set a private password of your own.
3. Run `npm start`.
4. Open `http://localhost:3000`. Sign in to manage orders at `http://localhost:3000/admin`.
5. If the password was generated, save the one-time password printed in the server console. It is not sent to the browser. If it is lost, set `ADMIN_PASSWORD` in `.env` and restart the server to replace it.
6. Confirm the prefilled WhatsApp number and Facebook page in **Shop settings**. The WhatsApp number is public and is used only to create a customer-initiated order confirmation link.

Order data and the SQLite database are stored under `data/` by default. Keep this directory private and backed up. To use a persistent volume on a host, set `DATA_DIR` to that volume's path. Do not commit `.env` or the database.

## Included checkout behavior

- Cash on delivery only; there is no online payment processing.
- Delivery is ৳60 inside Dhaka and ৳120 outside Dhaka by default. The owner can change both charges in **Shop settings**.
- Order totals and product prices are recalculated and checked by the server; order retries use an idempotency key.
- Customers can open a WhatsApp message to the shop after an order is saved. This is a customer-initiated link, not an automated outbound WhatsApp message.
- Admin sign-in uses a server-side scrypt password hash, an HTTP-only session cookie, same-origin checks, and sign-in throttling.

## Production deployment checklist

- Deploy the Node server behind HTTPS and set `TRUST_PROXY=1` only when HTTPS terminates at a trusted reverse proxy.
- Configure a strong `ADMIN_PASSWORD`, a real `ADMIN_EMAIL`, and a persistent writable `DATA_DIR` before deployment.
- Configure and verify the shop WhatsApp number and delivery settings in the dashboard.
- Use a single application instance with a persistent local volume for SQLite. For multiple instances or ephemeral serverless hosting, migrate to a managed shared database before launch.
- Take regular encrypted backups of the database and restrict access to customer names, phone numbers, addresses, and order notes.
- Add an appropriate privacy notice, return/refund policy, and delivery terms before accepting public orders.

No payment gateway or payment secrets are configured. Do not put gateway credentials in HTML, JavaScript, or `.env` files committed to source control.
