/* TGSC shopping cart — local cart state; checkout by email, not online payment. */
(function () {
  'use strict';
  const MAX_QUANTITY = 99;
  const STORAGE_KEY = 'tgsc-shopping-cart-v1';
  const peso = value => '₱' + Number(value).toLocaleString('en-PH', { maximumFractionDigits: 0 });

  function normalizeCart(catalog, raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    for (const id of Object.keys(catalog)) {
      const quantity = Number(raw[id]);
      if (Number.isFinite(quantity) && Number.isInteger(quantity) && quantity > 0) {
        clean[id] = Math.min(quantity, MAX_QUANTITY);
      }
    }
    return clean;
  }

  function changeQuantity(catalog, raw, id, delta) {
    const next = normalizeCart(catalog, raw);
    if (!Object.prototype.hasOwnProperty.call(catalog, id) || !Number.isInteger(delta)) return next;
    const quantity = Math.max(0, Math.min(MAX_QUANTITY, (next[id] || 0) + delta));
    if (quantity) next[id] = quantity;
    else delete next[id];
    return next;
  }

  // Add every item in a look atomically, so a bundle can never be partially added.
  function addBundle(catalog, raw, ids) {
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) return null;
    const next = normalizeCart(catalog, raw);
    if (ids.some(id => !Object.prototype.hasOwnProperty.call(catalog, id) || (next[id] || 0) >= MAX_QUANTITY)) return null;
    for (const id of ids) next[id] = (next[id] || 0) + 1;
    return next;
  }

  // Bundle savings apply to qualifying items regardless of how they were added.
  // A plush, scarf or tag can only be counted in one matched bundle.
  const BUNDLE_OFFERS = [
    { name: 'Complete Keepsake Gift Bundle', ids: ['plush', 'name-tag', 'scarf', 'pin-shepherd', 'pin-heart', 'tote'], price: 3495 },
    { name: 'Personalized Scarf Look', ids: ['plush', 'scarf', 'name-tag'], price: 2445 },
    { name: 'Personalized Keepsake Bundle', ids: ['plush', 'name-tag'], price: 2295 },
    { name: 'Scarf Look', ids: ['plush', 'scarf'], price: 2145 }
  ];
  function calculateBundleSavings(catalog, current) {
    const remaining = { ...current };
    const discounts = [];
    for (const offer of BUNDLE_OFFERS) {
      if (offer.ids.some(id => !Object.prototype.hasOwnProperty.call(catalog, id))) continue;
      const quantity = Math.min(...offer.ids.map(id => remaining[id] || 0));
      const savingPerBundle = offer.ids.reduce((total, id) => total + catalog[id].price, 0) - offer.price;
      if (quantity < 1 || savingPerBundle <= 0) continue;
      for (const id of offer.ids) remaining[id] -= quantity;
      discounts.push({ name: offer.name, quantity, amount: savingPerBundle * quantity });
    }
    return discounts;
  }

  function summarize(catalog, raw) {
    const current = normalizeCart(catalog, raw);
    const items = Object.entries(current).map(([id, quantity]) => ({
      ...catalog[id], id, quantity, lineTotal: catalog[id].price * quantity
    }));
    const subtotal = items.reduce((n, item) => n + item.lineTotal, 0);
    const discounts = calculateBundleSavings(catalog, current);
    const discount = discounts.reduce((n, entry) => n + entry.amount, 0);
    return { items, count: items.reduce((n, item) => n + item.quantity, 0),
      subtotal, discounts, discount, total: subtotal - discount };
  }

  function orderText(summary) {
    const lines = summary.items.map(item =>
      item.quantity + ' × ' + item.name + ' — ' + peso(item.price) + ' each = ' + peso(item.lineTotal));
    const savingsLines = (summary.discounts || []).map(offer =>
      'Bundle savings (' + offer.quantity + ' × ' + offer.name + '): −' + peso(offer.amount));
    return ['Hello The Gentle Shepherd Co.,', '', 'I would like to place the following order:',
      '', ...lines, '', 'Item subtotal: ' + peso(summary.subtotal), ...savingsLines,
      'Shipping: To be confirmed', 'Total before shipping: ' + peso(summary.total),
      '', 'Name:', 'Delivery city / municipality:', 'Any personalization or special instructions:',
      '', 'Please confirm the final shipping cost, total and payment instructions.', 'Thank you!'].join('\n');
  }

  function mailLink(summary) {
    return 'mailto:hello@thegentleshepherdco.com?subject=' +
      encodeURIComponent('TGSC Shopping Cart Order') + '&body=' + encodeURIComponent(orderText(summary));
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { normalizeCart, changeQuantity, addBundle, calculateBundleSavings, summarize, orderText, mailLink, peso };
  }
  if (typeof document === 'undefined') return;

  const catalog = Object.create(null);
  const addButtons = Array.from(document.querySelectorAll('[data-product-id]'));
  for (const button of addButtons) {
    const { productId: id, productName: name, productPrice, productImage: image } = button.dataset;
    const price = Number(productPrice);
    if (id && name && Number.isInteger(price) && price > 0) catalog[id] = { name, price, image };
  }
  const dialog = document.getElementById('shopping-cart');
  const openButton = document.getElementById('cart-open');
  const list = document.getElementById('cart-items');
  const checkout = document.getElementById('cart-checkout');
  const copyButton = document.getElementById('cart-copy');
  const copyFallback = document.getElementById('cart-copy-fallback');
  const message = document.getElementById('cart-message');
  const toast = document.getElementById('cart-toast');
  const toastText = document.getElementById('cart-toast-text');
  if (!dialog || !openButton || !list || !checkout || !copyButton || !toast) return;

  function readCart() {
    try { return normalizeCart(catalog, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')); }
    catch (_) { return {}; }
  }
  let cart = readCart();
  let opener = null, toastTimer;
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cart)); } catch (_) { /* session-only if storage is unavailable */ }
  }
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function actionButton(id, action, text, label, className) {
    const button = element('button', className, text);
    button.type = 'button'; button.dataset.cartId = id; button.dataset.cartAction = action;
    button.setAttribute('aria-label', label);
    return button;
  }
  function render(focusId, focusAction) {
    const summary = summarize(catalog, cart);
    document.getElementById('cart-count').textContent = String(summary.count);
    openButton.setAttribute('aria-label', 'Open shopping cart, ' + summary.count + (summary.count === 1 ? ' item' : ' items'));
    document.getElementById('cart-item-count').textContent = summary.count + (summary.count === 1 ? ' item' : ' items');
    document.getElementById('cart-subtotal').textContent = peso(summary.subtotal);
    const discountRow = document.getElementById('cart-discount-row');
    const discountValue = document.getElementById('cart-discount');
    if (discountRow && discountValue) {
      discountRow.hidden = summary.discount === 0;
      discountValue.textContent = '−' + peso(summary.discount);
    }
    document.getElementById('cart-total').textContent = peso(summary.total);
    list.replaceChildren();
    message.textContent = '';
    copyFallback.hidden = true;
    if (summary.count === 0) {
      list.append(element('p', 'cart-empty', 'Your cart is empty. Add a keepsake or accessory to begin.'));
      checkout.removeAttribute('href');
      checkout.setAttribute('aria-disabled', 'true');
      copyButton.disabled = true;
    } else {
      for (const item of summary.items) {
        const row = element('article', 'cart-line');
        const img = element('img'); img.src = item.image; img.alt = ''; img.width = 76; img.height = 90;
        const info = element('div', 'cart-line-info');
        info.append(element('h3', 'cart-line-title', item.name),
          element('p', 'cart-line-unit', peso(item.price) + ' each'));
        const controls = element('div', 'cart-line-controls');
        const qty = element('div', 'cart-quantity'); qty.setAttribute('role', 'group'); qty.setAttribute('aria-label', 'Quantity of ' + item.name);
        const minus = actionButton(item.id, 'minus', '−', 'Decrease quantity of ' + item.name);
        const plus = actionButton(item.id, 'plus', '+', 'Increase quantity of ' + item.name); plus.disabled = item.quantity >= MAX_QUANTITY;
        const number = element('span', '', String(item.quantity)); number.setAttribute('aria-label', item.quantity + ' selected');
        qty.append(minus, number, plus);
        controls.append(qty, element('strong', 'cart-line-total', peso(item.lineTotal)));
        info.append(controls, actionButton(item.id, 'remove', 'Remove', 'Remove ' + item.name + ' from cart', 'cart-remove'));
        row.append(img, info); list.append(row);
      }
      checkout.href = mailLink(summary);
      checkout.setAttribute('aria-disabled', 'false');
      copyButton.disabled = false;
    }
    if (focusId && dialog.open) {
      const next = Array.from(list.querySelectorAll('button')).find(b =>
        b.dataset.cartId === focusId && b.dataset.cartAction === focusAction && !b.disabled);
      const alternate = Array.from(list.querySelectorAll('button')).find(b => b.dataset.cartId === focusId && !b.disabled);
      (next || alternate || document.getElementById('cart-continue')).focus();
    }
  }

  function showCart(trigger) {
    opener = trigger || openButton;
    clearTimeout(toastTimer); toast.hidden = true;
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
      document.body.classList.add('cart-open');
      document.getElementById('cart-heading').focus();
    }
  }
  function closeCart() {
    if (!dialog.open) return;
    if (typeof dialog.close === 'function') dialog.close();
    else { dialog.removeAttribute('open'); document.body.classList.remove('cart-open'); openButton.focus(); }
  }
  openButton.addEventListener('click', () => showCart(openButton));
  document.getElementById('cart-toast-open').addEventListener('click', () => showCart(openButton));
  document.getElementById('cart-close').addEventListener('click', closeCart);
  document.getElementById('cart-continue').addEventListener('click', closeCart);
  dialog.addEventListener('close', () => {
    document.body.classList.remove('cart-open');
    (opener || openButton).focus();
  });
  dialog.addEventListener('click', event => { if (event.target === dialog) closeCart(); });

  for (const button of addButtons) {
    button.addEventListener('click', () => {
      const id = button.dataset.productId;
      if (!catalog[id]) return;
      if ((cart[id] || 0) >= MAX_QUANTITY) {
        showCart(button); message.textContent = 'A maximum of ' + MAX_QUANTITY + ' of each item can be added per order.'; return;
      }
      cart = changeQuantity(catalog, cart, id, 1);
      save(); render();
      toastText.textContent = 'Added ' + catalog[id].name + ' to your cart.';
      toast.hidden = false;
      clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
    });
  }
  for (const button of document.querySelectorAll('[data-cart-bundle]')) {
    button.addEventListener('click', () => {
      const ids = button.dataset.cartBundle.split(',').map(id => id.trim()).filter(Boolean);
      const next = addBundle(catalog, cart, ids);
      if (!next) {
        showCart(button);
        message.textContent = 'This look could not be added. Check the cart quantities (maximum ' + MAX_QUANTITY + ' of each item).';
        return;
      }
      cart = next;
      save(); render(); showCart(button);
      message.textContent = 'Added ' + button.dataset.bundleName + ' to your cart. Bundle savings are applied automatically.';
    });
  }
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-cart-action]');
    if (!button) return;
    const id = button.dataset.cartId, action = button.dataset.cartAction;
    if (!catalog[id]) return;
    const delta = action === 'plus' ? 1 : action === 'minus' ? -1 : action === 'remove' ? -(cart[id] || 0) : 0;
    if (!delta) return;
    cart = changeQuantity(catalog, cart, id, delta);
    save(); render(id, action);
  });
  checkout.addEventListener('click', event => {
    if (summarize(catalog, cart).count === 0) { event.preventDefault(); return; }
    message.textContent = 'Your order email is ready. Please send it to complete your order request.';
  });
  copyButton.addEventListener('click', async () => {
    const summary = summarize(catalog, cart);
    if (!summary.count) return;
    const text = orderText(summary);
    try { await navigator.clipboard.writeText(text); message.textContent = 'Order details copied. Email them to hello@thegentleshepherdco.com.'; }
    catch (_) {
      copyFallback.value = text; copyFallback.hidden = false; copyFallback.focus(); copyFallback.select();
      message.textContent = 'Select and copy the order details to email them to us.';
    }
  });
  window.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY || event.key === null) { cart = readCart(); render(); }
  });
  render();
}());
