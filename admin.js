(() => {
  const loginView = document.querySelector("#login-view");
  const dashboardView = document.querySelector("#dashboard-view");
  const loginForm = document.querySelector("#login-form");
  const loginMessage = loginForm.querySelector(".message");
  const dashboardMessage = document.querySelector("#dashboard-message");
  const ordersList = document.querySelector("#orders-list");
  const productsList = document.querySelector("#products-list");
  const productForm = document.querySelector("#product-form");
  const settingsForm = document.querySelector("#settings-form");
  const statusLabels = {
    pending: "Pending",
    confirmed: "Confirmed",
    processing: "Processing",
    shipped: "Shipped",
    delivered: "Delivered",
    cancelled: "Cancelled",
  };
  let settingsRecordId = null;
  let messageTimer = null;

  async function request(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "The request could not be completed.");
    return result;
  }

  function showMessage(text, isError = false) {
    window.clearTimeout(messageTimer);
    dashboardMessage.textContent = text;
    dashboardMessage.classList.toggle("error", isError);
    dashboardMessage.hidden = false;
    messageTimer = window.setTimeout(() => {
      dashboardMessage.hidden = true;
    }, 5000);
  }

  function money(amount) {
    return `৳${Number(amount).toLocaleString("en-BD")}`;
  }

  function addText(parent, tag, text, className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    parent.append(element);
    return element;
  }

  async function loadOrders() {
    ordersList.replaceChildren();
    const result = await request("/api/admin/orders");
    if (result.orders.length === 0) {
      addText(ordersList, "p", "No orders yet. New customer orders will appear here.", "empty-state");
      return;
    }
    for (const order of result.orders) {
      const card = document.createElement("article");
      card.className = "order-card";
      const heading = document.createElement("div");
      heading.className = "order-heading";
      const title = document.createElement("div");
      addText(title, "h3", order.number);
      addText(title, "p", new Date(order.createdAt).toLocaleString("en-BD"));
      const status = document.createElement("select");
      status.setAttribute("aria-label", `Status for order ${order.number}`);
      for (const [value, label] of Object.entries(statusLabels)) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        option.selected = value === order.status;
        status.append(option);
      }
      status.addEventListener("change", async () => {
        status.disabled = true;
        try {
          await request(`/api/admin/orders/${encodeURIComponent(order.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status: status.value }),
          });
          showMessage(`Order ${order.number} updated.`);
        } catch (error) {
          showMessage(error.message, true);
          await loadOrders();
        } finally {
          status.disabled = false;
        }
      });
      heading.append(title, status);
      card.append(heading);

      const customer = document.createElement("div");
      customer.className = "order-customer";
      addText(customer, "strong", order.customerName);
      const phone = document.createElement("a");
      phone.href = `tel:${order.phone}`;
      phone.textContent = order.phone;
      customer.append(phone);
      addText(customer, "p", `${order.areaOrDistrict} · ${order.zone === "dhaka" ? "Inside Dhaka" : "Outside Dhaka"}`);
      addText(customer, "p", order.address);
      card.append(customer);

      const items = document.createElement("ul");
      items.className = "order-items";
      for (const item of order.items) {
        addText(items, "li", `${item.name} × ${item.quantity} — ${money(item.unitPrice * item.quantity)}`);
      }
      card.append(items);

      const total = document.createElement("div");
      total.className = "order-total";
      addText(total, "span", `Subtotal ${money(order.subtotal)} + delivery ${money(order.deliveryFee)}`);
      addText(total, "strong", `${money(order.total)} · ${order.paymentMethod}`);
      card.append(total);
      if (order.notes) addText(card, "p", `Customer note: ${order.notes}`, "order-note");
      ordersList.append(card);
    }
  }

  async function loadProducts() {
    productsList.replaceChildren();
    const result = await request("/api/actions", {
      method: "POST",
      body: JSON.stringify({ action: "records.list", args: { collection: "henna_products" } }),
    });
    const products = result.data.records ?? [];
    if (products.length === 0) {
      addText(productsList, "p", "No products in the catalogue yet.", "empty-state");
      return;
    }
    for (const record of products) {
      const product = record.value;
      const card = document.createElement("article");
      card.className = "product-card";
      const info = document.createElement("div");
      addText(info, "h3", product.name);
      addText(info, "p", product.category);
      addText(info, "p", product.caption, "product-caption");
      addText(info, "strong", `${money(product.price)}${product.oldPrice ? ` · was ${money(product.oldPrice)}` : ""}`);
      addText(info, "p", product.available ? "Available" : "Unavailable", product.available ? "available-label" : "unavailable-label");
      const actions = document.createElement("div");
      actions.className = "product-actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "secondary-button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => editProduct(record));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger-button";
      remove.textContent = "Delete";
      remove.addEventListener("click", async () => {
        if (!window.confirm(`Delete ${product.name}?`)) return;
        remove.disabled = true;
        try {
          await request("/api/actions", {
            method: "POST",
            body: JSON.stringify({
              action: "records.delete",
              args: { collection: "henna_products", id: record.id },
            }),
          });
          showMessage("Product deleted.");
          await loadProducts();
        } catch (error) {
          showMessage(error.message, true);
          remove.disabled = false;
        }
      });
      actions.append(edit, remove);
      card.append(info, actions);
      productsList.append(card);
    }
  }

  function editProduct(record) {
    const value = record.value;
    productForm.elements.id.value = record.id;
    productForm.elements.name.value = value.name;
    productForm.elements.price.value = value.price;
    productForm.elements.oldPrice.value = value.oldPrice ?? "";
    productForm.elements.category.value = value.category;
    productForm.elements.caption.value = value.caption;
    productForm.elements.stockNote.value = value.stockNote ?? "";
    productForm.elements.available.checked = value.available !== false;
    productForm.elements.motif.value = value.motif ?? 0;
    document.querySelector("#product-form-title").textContent = "Edit product";
    document.querySelector("#cancel-product-edit").hidden = false;
    productForm.scrollIntoView({ behavior: "smooth", block: "start" });
    productForm.elements.name.focus();
  }

  function resetProductForm() {
    productForm.reset();
    productForm.elements.id.value = "";
    productForm.elements.available.checked = true;
    document.querySelector("#product-form-title").textContent = "Add a product";
    document.querySelector("#cancel-product-edit").hidden = true;
  }

  async function loadSettings() {
    const result = await request("/api/actions", {
      method: "POST",
      body: JSON.stringify({ action: "records.list", args: { collection: "henna_settings" } }),
    });
    const record = result.data.records?.[0];
    if (!record) throw new Error("Shop settings are missing.");
    settingsRecordId = record.id;
    const value = record.value;
    settingsForm.elements.shopName.value = value.shopName ?? "";
    settingsForm.elements.whatsapp.value = value.whatsapp ?? "";
    settingsForm.elements.messenger.value = value.messenger ?? "";
    settingsForm.elements.notice.value = value.notice ?? "";
    settingsForm.elements.shippingDhaka.value = value.shippingDhaka ?? 60;
    settingsForm.elements.shippingOutside.value = value.shippingOutside ?? 120;
  }

  async function showDashboard(email) {
    loginView.hidden = true;
    dashboardView.hidden = false;
    document.querySelector("#admin-email").textContent = email;
    try {
      await Promise.all([loadOrders(), loadProducts(), loadSettings()]);
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", async () => {
      document.querySelectorAll(".tab").forEach((candidate) => {
        const active = candidate === tab;
        candidate.classList.toggle("active", active);
        candidate.setAttribute("aria-selected", String(active));
      });
      const selected = tab.dataset.tab;
      for (const name of ["orders", "products", "settings"]) {
        document.querySelector(`#${name}-panel`).hidden = name !== selected;
      }
    });
  });

  document.querySelectorAll("[data-refresh]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await loadOrders();
        showMessage("Orders refreshed.");
      } catch (error) {
        showMessage(error.message, true);
      } finally {
        button.disabled = false;
      }
    });
  });

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    loginMessage.textContent = "";
    const button = loginForm.querySelector('button[type="submit"]');
    button.disabled = true;
    const data = new FormData(loginForm);
    try {
      const result = await request("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ email: data.get("email"), password: data.get("password") }),
      });
      await showDashboard(result.email);
    } catch (error) {
      loginMessage.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector("#logout-button").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await request("/api/admin/logout", { method: "POST" });
      window.location.reload();
    } catch (error) {
      showMessage(error.message, true);
      button.disabled = false;
    }
  });

  productForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!productForm.reportValidity()) return;
    const data = new FormData(productForm);
    const id = String(data.get("id") ?? "");
    const value = {
      name: data.get("name"),
      price: Number(data.get("price")),
      oldPrice: data.get("oldPrice") ? Number(data.get("oldPrice")) : undefined,
      category: data.get("category"),
      caption: data.get("caption"),
      stockNote: data.get("stockNote"),
      available: data.get("available") === "on",
      motif: Number(data.get("motif")),
    };
    const button = productForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await request("/api/actions", {
        method: "POST",
        body: JSON.stringify({
          action: id ? "records.replace" : "records.create",
          args: {
            collection: "henna_products",
            ...(id ? { id } : { idempotency_key: crypto.randomUUID() }),
            value,
          },
        }),
      });
      resetProductForm();
      await loadProducts();
      showMessage(id ? "Product updated." : "Product added.");
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector("#cancel-product-edit").addEventListener("click", resetProductForm);

  settingsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!settingsForm.reportValidity()) return;
    const data = new FormData(settingsForm);
    const value = {
      shopName: data.get("shopName"),
      whatsapp: data.get("whatsapp"),
      messenger: data.get("messenger"),
      notice: data.get("notice"),
      shippingDhaka: Number(data.get("shippingDhaka")),
      shippingOutside: Number(data.get("shippingOutside")),
    };
    const button = settingsForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await request("/api/actions", {
        method: "POST",
        body: JSON.stringify({
          action: "records.replace",
          args: { collection: "henna_settings", id: settingsRecordId, value },
        }),
      });
      showMessage("Shop and delivery settings saved.");
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  request("/api/admin/session")
    .then((result) => {
      if (result.authenticated) showDashboard(result.email);
    })
    .catch(() => {
      loginMessage.textContent = "Could not connect to the shop server. Refresh the page to try again.";
    });
})();
