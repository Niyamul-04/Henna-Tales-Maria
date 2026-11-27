(() => {
  const nativeFetch = window.fetch;
  const cart = new Map();
  let shopData = null;
  let idempotencyKey = crypto.randomUUID();

  const whatsappButton = document.createElement("a");
  whatsappButton.className = "henna-whatsapp-button";
  whatsappButton.href = "https://wa.me/8801867067453";
  whatsappButton.target = "_blank";
  whatsappButton.rel = "noopener noreferrer";
  whatsappButton.setAttribute("aria-label", "Chat with Henna Tales on WhatsApp at 01867067453");
  whatsappButton.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20.5 11.6a8.4 8.4 0 0 1-12.4 7.3L3 20l1.2-4.9a8.4 8.4 0 1 1 16.3-3.5Z" />
      <path d="M8.7 8.2c.2-.5.4-.5.7-.5h.5c.2 0 .4.1.5.4l.7 1.7c.1.2.1.4 0 .5l-.5.7c-.2.2-.3.3-.1.6.2.3.8 1.3 1.7 2 .8.7 1.5.9 1.8 1 .3.1.4.1.6-.1l.8-.9c.2-.2.4-.2.6-.1l1.6.8c.2.1.4.2.4.4s-.1 1-.7 1.5c-.5.5-1.2.7-1.8.6-.5-.1-2.1-.5-3.8-2-1.4-1.3-2.3-2.9-2.6-3.4-.2-.6-.1-1.1.1-1.5Z" />
    </svg>
    <span>01867067453</span>`;
  document.body.append(whatsappButton);

  window.fetch = function (input, init) {
    const rawUrl = typeof input === "string" ? input : input.url;
    const url = new URL(rawUrl, window.location.href);
    if (url.origin === window.location.origin && url.pathname === "/actions") {
      return nativeFetch.call(this, new URL("/api/actions", window.location.origin), init);
    }
    return nativeFetch.call(this, input, init);
  };

  const cartButton = document.createElement("button");
  cartButton.type = "button";
  cartButton.className = "henna-cart-button";
  cartButton.hidden = true;
  cartButton.setAttribute("aria-label", "Open shopping cart");
  cartButton.innerHTML = '<span class="henna-cart-icon" aria-hidden="true">Bag</span><span class="henna-cart-count">0</span><span>Cart</span>';
  document.body.append(cartButton);

  const dialog = document.createElement("dialog");
  dialog.className = "henna-checkout";
  dialog.setAttribute("aria-labelledby", "henna-checkout-title");
  dialog.innerHTML = `
    <div class="henna-checkout-shell">
      <header class="henna-checkout-header">
        <div>
          <p class="henna-eyebrow">HENNA TALES · CASH ON DELIVERY</p>
          <h2 id="henna-checkout-title">Your order</h2>
        </div>
        <button class="henna-close" type="button" aria-label="Close checkout">×</button>
      </header>
      <div class="henna-order-success" hidden role="status" aria-live="polite">
        <span class="henna-success-mark" aria-hidden="true">✓</span>
        <h3>Order received!</h3>
        <p class="henna-success-copy"></p>
        <a class="henna-whatsapp-link" href="#" target="_blank" rel="noopener noreferrer" hidden>Confirm with Henna Tales on WhatsApp</a>
        <button class="henna-continue" type="button">Continue shopping</button>
      </div>
      <div class="henna-checkout-content">
        <section class="henna-cart-section" aria-label="Cart items">
          <div class="henna-cart-items"></div>
          <p class="henna-empty-cart" hidden>Your cart is empty. Choose a product to get started.</p>
        </section>
        <form class="henna-order-form">
          <fieldset class="henna-fields">
            <legend>Delivery details</legend>
            <label>Full name
              <input name="customerName" autocomplete="name" required minlength="2" maxlength="80">
            </label>
            <label>Bangladesh mobile number
              <input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="01XXXXXXXXX" required pattern="(?:\\+?88)?01[3-9][0-9]{8}" title="Enter a valid Bangladesh mobile number">
            </label>
            <fieldset class="henna-zone">
              <legend>Delivery area</legend>
              <label><input type="radio" name="zone" value="dhaka" checked> Inside Dhaka <span class="henna-dhaka-fee"></span></label>
              <label><input type="radio" name="zone" value="outside"> Outside Dhaka <span class="henna-outside-fee"></span></label>
            </fieldset>
            <label><span class="henna-location-label">Area / neighbourhood</span>
              <input name="areaOrDistrict" autocomplete="address-level2" required minlength="2" maxlength="100">
            </label>
            <label>Full delivery address
              <textarea name="address" autocomplete="street-address" required minlength="8" maxlength="400" rows="3"></textarea>
            </label>
            <label>Order note <span class="henna-optional">(optional)</span>
              <textarea name="notes" maxlength="500" rows="2"></textarea>
            </label>
          </fieldset>
          <div class="henna-summary">
            <div><span>Subtotal</span><strong class="henna-subtotal">৳0</strong></div>
            <div><span>Delivery</span><strong class="henna-delivery">৳60</strong></div>
            <div class="henna-grand-total"><span>Total to pay on delivery</span><strong class="henna-total">৳0</strong></div>
          </div>
          <p class="henna-payment-note">No online payment is collected. Pay cash when your order arrives.</p>
          <p class="henna-form-error" role="alert" hidden></p>
          <button class="henna-submit" type="submit">Place cash-on-delivery order</button>
          <button class="henna-keep-shopping" type="button">Continue shopping</button>
        </form>
      </div>
    </div>`;
  document.body.append(dialog);

  const form = dialog.querySelector(".henna-order-form");
  const itemsHost = dialog.querySelector(".henna-cart-items");
  const cartCount = cartButton.querySelector(".henna-cart-count");
  const formError = dialog.querySelector(".henna-form-error");
  const submitButton = dialog.querySelector(".henna-submit");
  const successView = dialog.querySelector(".henna-order-success");
  const checkoutContent = dialog.querySelector(".henna-checkout-content");
  const money = (amount) => `৳${Number(amount).toLocaleString("en-BD")}`;

  async function loadShopData() {
    const response = await nativeFetch.call(window, "/api/catalog", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load products.");
    shopData = result;
    const whatsappNumber = String(result.settings?.whatsapp ?? "").replace(/\D/g, "");
    if (/^8801[3-9]\d{8}$/.test(whatsappNumber)) {
      const localNumber = `0${whatsappNumber.slice(3)}`;
      whatsappButton.href = `https://wa.me/${whatsappNumber}`;
      whatsappButton.setAttribute("aria-label", `Chat with Henna Tales on WhatsApp at ${localNumber}`);
      whatsappButton.querySelector("span").textContent = localNumber;
    }
    return result;
  }

  function totals() {
    const settings = shopData?.settings ?? { shippingDhaka: 60, shippingOutside: 120 };
    const subtotal = [...cart.values()].reduce((sum, item) => sum + item.value.price * item.quantity, 0);
    const zone = form.elements.zone.value;
    const delivery = zone === "dhaka" ? settings.shippingDhaka : settings.shippingOutside;
    return { subtotal, delivery, total: subtotal + delivery };
  }

  function updateSummary() {
    const settings = shopData?.settings ?? { shippingDhaka: 60, shippingOutside: 120 };
    dialog.querySelector(".henna-dhaka-fee").textContent = `(${money(settings.shippingDhaka)})`;
    dialog.querySelector(".henna-outside-fee").textContent = `(${money(settings.shippingOutside)})`;
    const { subtotal, delivery, total } = totals();
    dialog.querySelector(".henna-subtotal").textContent = money(subtotal);
    dialog.querySelector(".henna-delivery").textContent = money(delivery);
    dialog.querySelector(".henna-total").textContent = money(total);
    submitButton.textContent = `Place COD order · ${money(total)}`;
    const outside = form.elements.zone.value === "outside";
    dialog.querySelector(".henna-location-label").textContent = outside ? "District" : "Area / neighbourhood";
    form.elements.areaOrDistrict.autocomplete = outside ? "address-level1" : "address-level2";
  }

  function renderCart() {
    itemsHost.replaceChildren();
    let quantity = 0;
    for (const [id, item] of cart) {
      quantity += item.quantity;
      const row = document.createElement("article");
      row.className = "henna-cart-row";
      const details = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = item.value.name;
      const price = document.createElement("span");
      price.className = "henna-item-price";
      price.textContent = `${money(item.value.price)} each`;
      details.append(name, price);

      const controls = document.createElement("div");
      controls.className = "henna-quantity";
      const decrement = document.createElement("button");
      decrement.type = "button";
      decrement.textContent = "−";
      decrement.setAttribute("aria-label", `Remove one ${item.value.name}`);
      decrement.addEventListener("click", () => changeQuantity(id, -1));
      const count = document.createElement("span");
      count.textContent = String(item.quantity);
      count.setAttribute("aria-label", `Quantity ${item.quantity}`);
      const increment = document.createElement("button");
      increment.type = "button";
      increment.textContent = "+";
      increment.setAttribute("aria-label", `Add one ${item.value.name}`);
      increment.addEventListener("click", () => changeQuantity(id, 1));
      controls.append(decrement, count, increment);
      row.append(details, controls);
      itemsHost.append(row);
    }
    cartButton.hidden = quantity === 0;
    cartCount.textContent = String(quantity);
    cartButton.setAttribute("aria-label", `Open shopping cart, ${quantity} item${quantity === 1 ? "" : "s"}`);
    dialog.querySelector(".henna-empty-cart").hidden = quantity > 0;
    form.hidden = quantity === 0;
    updateSummary();
  }

  function changeQuantity(id, amount) {
    const current = cart.get(id);
    if (!current) return;
    const quantity = current.quantity + amount;
    if (quantity <= 0) cart.delete(id);
    else if (quantity <= 10) cart.set(id, { ...current, quantity });
    idempotencyKey = crypto.randomUUID();
    renderCart();
  }

  async function openCheckout(productName = null) {
    try {
      const result = await loadShopData();
      if (productName) {
        const product = result.products
          .map((record) => ({ id: record.id, value: record.value }))
          .find((record) => record.value.name === productName);
        if (!product || !product.value.available) {
          window.alert("This product is no longer available. Please refresh the page and try again.");
          return;
        }
        const existing = cart.get(product.id);
        if (existing && existing.quantity >= 10) {
          window.alert("You can add up to 10 of each product.");
          return;
        }
        cart.set(product.id, { ...product, quantity: (existing?.quantity ?? 0) + 1 });
        idempotencyKey = crypto.randomUUID();
      }
      successView.hidden = true;
      checkoutContent.hidden = false;
      formError.hidden = true;
      renderCart();
      if (!dialog.open) dialog.showModal();
    } catch (error) {
      window.alert(error.message || "The shop could not load right now. Please try again.");
    }
  }

  cartButton.addEventListener("click", () => openCheckout());
  dialog.querySelector(".henna-close").addEventListener("click", () => dialog.close());
  dialog.querySelector(".henna-keep-shopping").addEventListener("click", () => dialog.close());
  dialog.querySelector(".henna-continue").addEventListener("click", () => {
    cart.clear();
    idempotencyKey = crypto.randomUUID();
    renderCart();
    dialog.close();
  });
  form.elements.zone.forEach((radio) => radio.addEventListener("change", updateSummary));

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest("#root a[href]");
    if (!anchor) return;
    let url;
    try {
      url = new URL(anchor.href);
    } catch {
      return;
    }
    if (url.hostname !== "wa.me") return;
    const message = url.searchParams.get("text") ?? "";
    const productNames = (shopData?.products ?? [])
      .map((record) => record.value.name)
      .sort((left, right) => right.length - left.length);
    const productName = productNames.find((name) => message.includes(name));
    if (!productName) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    openCheckout(productName);
  }, true);

  loadShopData().catch((error) => {
    console.error("Could not load the shop catalogue:", error);
  });

  document.addEventListener("submit", async (event) => {
    const target = event.target;
    if (!(target instanceof HTMLFormElement) || !target.querySelector('input[type="password"]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const email = target.querySelector('input[type="email"]')?.value ?? "";
    const password = target.querySelector('input[type="password"]')?.value ?? "";
    let error = target.querySelector("[data-secure-login-error]");
    if (!error) {
      error = document.createElement("p");
      error.dataset.secureLoginError = "";
      error.setAttribute("role", "alert");
      error.className = "mt-3 rounded-xl bg-[#fff0ec] p-3 text-sm font-bold text-[#a22f2b]";
      target.append(error);
    }
    const button = target.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    error.textContent = "";
    try {
      const response = await nativeFetch.call(window, "/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Sign-in failed.");
      window.location.assign("/admin");
    } catch (loginError) {
      error.textContent = loginError.message || "Owner sign-in failed. Please try again.";
      if (button) button.disabled = false;
    }
  }, true);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    formError.hidden = true;
    if (!form.reportValidity()) return;
    if (cart.size === 0) {
      formError.textContent = "Your cart is empty.";
      formError.hidden = false;
      return;
    }
    const data = new FormData(form);
    submitButton.disabled = true;
    submitButton.textContent = "Placing your order…";
    try {
      const response = await nativeFetch.call(window, "/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: data.get("customerName"),
          phone: data.get("phone"),
          zone: data.get("zone"),
          areaOrDistrict: data.get("areaOrDistrict"),
          address: data.get("address"),
          notes: data.get("notes"),
          idempotencyKey,
          items: [...cart.values()].map((item) => ({
            id: item.id,
            quantity: item.quantity,
            expectedUnitPrice: item.value.price,
          })),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Your order could not be placed.");
      const order = result.order;
      dialog.querySelector(".henna-success-copy").textContent =
        `Order ${order.number} is confirmed for ৳${Number(order.total).toLocaleString("en-BD")} (cash on delivery). We will contact you at ${order.phone} if we need to confirm delivery.`;
      const whatsapp = dialog.querySelector(".henna-whatsapp-link");
      if (result.confirmationUrl) {
        whatsapp.href = result.confirmationUrl;
        whatsapp.hidden = false;
      } else {
        whatsapp.hidden = true;
      }
      checkoutContent.hidden = true;
      successView.hidden = false;
      form.reset();
      cart.clear();
      idempotencyKey = crypto.randomUUID();
      renderCart();
    } catch (error) {
      formError.textContent = error.message || "Your order could not be placed. Please try again.";
      formError.hidden = false;
    } finally {
      submitButton.disabled = false;
      updateSummary();
    }
  });

  renderCart();
})();
