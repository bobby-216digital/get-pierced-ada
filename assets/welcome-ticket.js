/* Welcome Ticket page + product-page return bar.
   Renders no bar, button, or drawer change unless the welcome-ticket flag is set
   or this is the ticket template itself. */
(function () {
  const FLAG = 'gp_welcome_ticket';
  /* Countdown constants live up here: the ticket page initialises before the bottom of this file runs. */
  var WT_DAY = 86400000;
  var WT_ROLL_KEY = 'gp_wt_timer_start';
  var WT_RAND_KEY = 'gp_wt_timer_deadline';
  var WT_RAND_MIN = 3 * 3600000;
  var WT_RAND_SPAN = 3600000;
  var wtRandMemEnd = null;
  var wtRollMemStart = null;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function readConfig() {
    const node = document.getElementById('wt-bridge-config');
    if (!node) return null;
    try {
      return JSON.parse(node.textContent);
    } catch (err) {
      return null;
    }
  }

  function setFlag() {
    try { sessionStorage.setItem(FLAG, '1'); } catch (err) { /* private mode */ }
    document.cookie = FLAG + '=1; path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }

  function hasFlag() {
    try { if (sessionStorage.getItem(FLAG) === '1') return true; } catch (err) { /* private mode */ }
    return document.cookie.split(';').some(function (part) {
      return part.trim() === FLAG + '=1';
    });
  }

  function pad(n) {
    var x = Number(n);
    if (!isFinite(x)) x = 0;
    return String(Math.max(0, Math.floor(x))).padStart(2, '0');
  }

  function cartAddUrl() {
    const root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    return root.replace(/\/?$/, '/') + 'cart/add.js';
  }

  function withPreview(url) {
    try {
      const id = new URLSearchParams(window.location.search).get('preview_theme_id');
      if (!id) return url;
      const resolved = new URL(url, window.location.origin);
      resolved.searchParams.set('preview_theme_id', id);
      return resolved.pathname + resolved.search + resolved.hash;
    } catch (err) {
      return url;
    }
  }

  function formatMoney(cents) {
    const value = Number(cents) || 0;
    if (window.Shopify && typeof window.Shopify.formatMoney === 'function') {
      return window.Shopify.formatMoney(value);
    }
    return '$' + (value / 100).toFixed(2);
  }

  function saleCents(cents) {
    return Math.round((Number(cents) || 0) * 60 / 100);
  }

  const cfg = readConfig();
  if (!cfg) return;

  if (cfg.isTicket) {
    setFlag();
    initTicketPage(cfg);
    return;
  }

  if (hasFlag()) {
    renderProductBar(cfg);
  }
  /* Fresh visitors: do nothing. No markup, no drawer changes. */

  function renderProductBar(config) {
    if (document.getElementById('wt-ticket-bar')) return;
    const style = document.createElement('style');
    style.id = 'wt-ticket-bar-style';
    style.textContent =
      '.wt-ticket-bar{background:#1c1c1c;color:#fff;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;justify-content:center;text-align:center;padding:8px 16px;font-size:13px;line-height:1.4;z-index:20;position:relative;}' +
      '.wt-ticket-bar p{margin:0;}' +
      '.wt-ticket-bar a{color:#ffd4eb;font-weight:700;text-decoration:underline;text-underline-offset:2px;}' +
      '.wt-ticket-bar a:focus-visible{outline:2px solid #ffd4eb;outline-offset:3px;}';
    document.head.appendChild(style);

    const bar = document.createElement('div');
    bar.id = 'wt-ticket-bar';
    bar.className = 'wt-ticket-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', config.barText || 'Ticket offer');
    const text = document.createElement('p');
    text.textContent = config.barText || '';
    const link = document.createElement('a');
    link.href = withPreview(config.barHref || '/pages/welcome-ticket');
    link.textContent = config.barLink || 'Back to your 40% ticket';
    bar.append(text, link);

    const announce = document.querySelector('.announcement_bar');
    if (announce && announce.parentNode) {
      announce.parentNode.insertBefore(bar, announce.nextSibling);
    } else {
      const headerGroup = document.querySelector('.shopify-section-group-header-group, header');
      if (headerGroup && headerGroup.parentNode) {
        headerGroup.parentNode.insertBefore(bar, headerGroup);
      } else {
        document.body.insertBefore(bar, document.body.firstChild);
      }
    }
  }

  function initTicketPage(config) {
    const root = document.querySelector('[data-wt-hero]');
    const ticket = document.getElementById('wt-ticket');
    const strings = root ? readHeroStrings(root) : {};

    var announce = document.querySelector('.wt-announce');
    var headerStart = document.querySelector('.shopify-section-group-header-group');
    if (announce && headerStart && headerStart.parentNode) {
      headerStart.parentNode.insertBefore(announce, headerStart);
    }

    setTimeout(function () {
      if (ticket) ticket.classList.add('is-go');
    }, reduced ? 0 : 900);

    initCountdown(root);
    initToastAndModal(ticket, strings);
    initQuickAdd(ticket, strings, config);
    initQuickView(ticket, strings, config);
    initDrawerKeepShopping(config);
    document.querySelectorAll('a.wt-qv-open, a[data-wt-details-link]').forEach(function (link) {
      link.href = withPreview(link.getAttribute('href') || link.href);
    });
    initTicketAnchors();
    initTicketFooterLegal();
    initShowMore();
    initTicketOffersDrawer();
  }

  /* r9: Show More expands a collapsed product grid in place (no infinite scroll). */
  function initShowMore() {
    document.querySelectorAll('[data-wt-show-more]').forEach(function (btn) {
      if (btn.dataset.wtBound === '1') return;
      btn.dataset.wtBound = '1';
      btn.addEventListener('click', function () {
        const group = btn.closest('.wcm-group') || document;
        const grid = group.querySelector('[data-wt-collapsible]');
        if (!grid) return;
        grid.classList.add('is-expanded');
        btn.setAttribute('aria-expanded', 'true');
        btn.hidden = true;
      });
    });
  }

  /* r9: the global WeTheme "Today's offers" drawer still has theme placeholder offers and
     fake codes (FLASHSALE, 20OFFTODAY). On the ticket template only, swap its contents for
     the real ticket offer. Other templates keep the theme's own drawer untouched. */
  function initTicketOffersDrawer() {
    const drawer = document.getElementById('OffersDrawer');
    if (!drawer || drawer.getAttribute('data-wt-offers') === '1') return;
    const content = drawer.querySelector('.offers-drawer__content');
    if (!content) return;
    drawer.setAttribute('data-wt-offers', '1');
    content.innerHTML =
      '<div class="offers-drawer__block offers-drawer__offer offers-drawer__offer--above block-radius wt-offers-card">' +
        '<div class="offers-drawer__text-content">' +
          '<div class="offers-drawer__offer-title-container"><h4 class="offers-drawer__offer-title">40% off your first order</h4></div>' +
          '<div class="offers-drawer__offer-description"><p>Your 40% comes off automatically at checkout on your first order. There is no code to type.</p></div>' +
        '</div>' +
      '</div>' +
      '<div class="offers-drawer__block offers-drawer__offer offers-drawer__offer--above block-radius wt-offers-card">' +
        '<div class="offers-drawer__text-content">' +
          '<div class="offers-drawer__offer-title-container"><h4 class="offers-drawer__offer-title">Free shipping</h4></div>' +
          '<div class="offers-drawer__offer-description"><p>Free shipping on U.S. orders of $75 or more after your 40% off.</p></div>' +
        '</div>' +
      '</div>';
  }

  function initTicketFooterLegal() {
    const list = document.querySelector('.footer-bottom .bottom--footer---links');
    if (!list || list.querySelector('[data-wt-legal]')) return;
    const keep = /\/policies\/|accessibility|shop-policies/i;
    const seen = {};
    const legal = [];
    document.querySelectorAll('.footer-main .links-footer a').forEach(function (a) {
      const href = a.getAttribute('href') || '';
      const text = (a.textContent || '').trim();
      if (!keep.test(href) || !text || seen[href]) return;
      seen[href] = true;
      legal.push({ href: href, text: text });
    });
    legal.slice().reverse().forEach(function (item) {
      const li = document.createElement('li');
      li.className = 'nav-link-animated';
      li.setAttribute('data-wt-legal', '1');
      const a = document.createElement('a');
      a.href = item.href;
      a.innerHTML = '<span class="animated-underline"></span>';
      a.querySelector('span').textContent = item.text;
      li.appendChild(a);
      list.insertBefore(li, list.firstChild);
    });
  }

  function initTicketAnchors() {
    document.addEventListener('click', function (e) {
      const logo = e.target.closest('a.site-header__logo-image, a.site-header__logo-link, .site-header__logo a, a.logo-mobile');
      if (logo && !logo.classList.contains('site-header__cart-toggle')) {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      const id = a.getAttribute('href');
      if (!id || id.length < 2) return;
      const el = document.querySelector(id);
      if (!el) return;
      e.preventDefault();
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function readHeroStrings(root) {
    try {
      const node = root.querySelector('[data-wt-strings]');
      return node ? JSON.parse(node.textContent) : {};
    } catch (err) {
      return {};
    }
  }

  /* Countdown.
     Modes (section setting "Countdown mode", read from data-wt-timer-mode):
       random  - per visitor: a random 3 to 4 hour deadline stored in localStorage on first view;
                 when it passes, a new random 3 to 4 hour window starts (default)
       daily   - resets at midnight America/Denver for everyone (default, no storage needed)
       rolling - 24h per visitor: start stored in localStorage on first view, restarts when it expires
       fixed   - counts to data-wt-end; if that moment has passed it falls back to daily
     It never shows an expired / all-zero state: when a window ends it immediately starts the next one. */

  function denverOffset(ts) {
    try {
      var parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Denver', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      }).formatToParts(new Date(ts));
      var o = {};
      parts.forEach(function (part) { o[part.type] = part.value; });
      var asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute, +o.second);
      return asUtc - Math.floor(ts / 1000) * 1000;
    } catch (err) {
      return -7 * 3600000; /* fallback: MST */
    }
  }

  function nextMidnightDenver(now) {
    var off = denverOffset(now);
    var local = now + off;
    var nextLocalMidnight = (Math.floor(local / WT_DAY) + 1) * WT_DAY;
    var guess = nextLocalMidnight - off;
    var off2 = denverOffset(guess);
    if (off2 !== off) guess = nextLocalMidnight - off2; /* DST edge */
    return guess;
  }

  function randomEnd(now) {
    var end = null;
    try { end = Number(window.localStorage.getItem(WT_RAND_KEY)); } catch (err) { end = wtRandMemEnd; }
    if (!end || !isFinite(end) || end <= now || end - now > WT_RAND_MIN + WT_RAND_SPAN + 1000) {
      end = now + WT_RAND_MIN + Math.floor(Math.random() * WT_RAND_SPAN);
      wtRandMemEnd = end;
      try { window.localStorage.setItem(WT_RAND_KEY, String(end)); } catch (err) { /* private mode: in-memory only */ }
    }
    return end;
  }

  function rollingEnd(now) {
    var start = null;
    try { start = Number(window.localStorage.getItem(WT_ROLL_KEY)); } catch (err) { start = wtRollMemStart; }
    if (!start || !isFinite(start) || start > now || now >= start + WT_DAY) {
      start = now;
      wtRollMemStart = now;
      try { window.localStorage.setItem(WT_ROLL_KEY, String(start)); } catch (err) { /* private mode: in-memory only */ }
    }
    return start + WT_DAY;
  }

  function initCountdown(root) {
    const digits = document.getElementById('wt-digits');
    if (!digits || !root) return;
    var mode = root.getAttribute('data-wt-timer-mode') || 'random';
    const endAttr = root.getAttribute('data-wt-end');
    const fixedEnd = endAttr ? new Date(endAttr).getTime() : NaN;
    var active = mode;
    if (active === 'fixed' && !(isFinite(fixedEnd) && fixedEnd > Date.now())) active = 'daily';
    var end = 0;
    const prev = {};

    function computeEnd(now) {
      if (active === 'fixed') {
        if (isFinite(fixedEnd) && fixedEnd > now) return fixedEnd;
        active = 'daily';
        root.setAttribute('data-wt-timer-active', active);
      }
      if (active === 'random') return randomEnd(now);
      if (active === 'rolling') return rollingEnd(now);
      return nextMidnightDenver(now);
    }
    root.setAttribute('data-wt-timer-active', active);

    function faceOf(node) {
      return node.querySelector('.wt-n-val') || node;
    }

    function setDigit(node, val, animate) {
      const face = faceOf(node);
      face.textContent = val;
      if (animate && !reduced) {
        node.classList.remove('is-flip');
        void node.offsetWidth;
        node.classList.add('is-flip');
      }
    }

    digits.addEventListener('animationend', function (e) {
      if (e.target && e.target.closest) {
        const box = e.target.closest('.wt-n');
        if (box) box.classList.remove('is-flip');
      }
    });

    function tick() {
      const now = Date.now();
      if (!end || now >= end) end = computeEnd(now);
      var diff = end - now;
      if (active !== 'fixed') diff = Math.min(diff, WT_DAY - 1000);
      var total = Math.max(1, Math.ceil(diff / 1000)); /* never 00:00:00 */
      const vals = {
        d: Math.floor(total / 86400),
        h: Math.floor((total % 86400) / 3600),
        m: Math.floor((total % 3600) / 60),
        s: total % 60
      };
      digits.querySelectorAll('.wt-n').forEach(function (node) {
        const key = node.getAttribute('data-k');
        if (!Object.prototype.hasOwnProperty.call(vals, key)) return;
        const val = pad(vals[key]);
        const face = faceOf(node);
        if (face.textContent !== val) {
          setDigit(node, val, prev[key] != null);
          prev[key] = val;
        } else if (!/^[0-9]{2}$/.test(face.textContent)) {
          setDigit(node, val, false);
          prev[key] = val;
        }
      });
      if (!digits.hasAttribute('data-ready')) digits.setAttribute('data-ready', 'true');
    }
    tick();
    setInterval(tick, 250);
  }

  function initToastAndModal(ticket, strings) {
    const toast = document.getElementById('wt-toast');
    const veil = document.getElementById('wt-veil');
    const stay = document.getElementById('wt-stay');
    let toastTimer;

    window.wtSay = function (html) {
      if (!toast) return;
      toast.innerHTML = html;
      toast.classList.add('is-on');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        toast.classList.remove('is-on');
      }, 3800);
    };

    if (veil && stay) {
      let shown = false;
      let lastFocus = null;
      let savedY = 0;
      const closeBtn = document.getElementById('wt-veil-close');
      function mountVeil() {
        document.body.appendChild(veil);
      }
      mountVeil();
      function openVeil() {
        if (shown) return;
        shown = true;
        lastFocus = document.activeElement;
        mountVeil();
        veil.hidden = false;
        veil.classList.add('is-on');
        document.body.classList.add('wt-veil-open');
        savedY = window.pageYOffset;
        stay.focus({ preventScroll: true });
      }
      function closeVeil() {
        veil.classList.remove('is-on');
        veil.hidden = true;
        document.body.classList.remove('wt-veil-open');
        if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
        /* Keep shopping just closes: leave the shopper exactly where they were. */
        if (window.pageYOffset !== savedY) window.scrollTo({ top: savedY, left: 0, behavior: "instant" });
      }
      document.addEventListener('mouseout', function (e) {
        if (shown || e.relatedTarget || e.clientY > 0) return;
        openVeil();
      });
      stay.addEventListener('click', closeVeil);
      if (closeBtn) closeBtn.addEventListener('click', closeVeil);
      veil.addEventListener('click', function (e) {
        if (e.target === veil) closeVeil();
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && veil.classList.contains('is-on')) {
          e.preventDefault();
          closeVeil();
        }
      });
    }

    const originalTitle = document.title;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        document.title = strings.tabAwayTitle || 'Your 40% ticket is still here';
      } else {
        document.title = originalTitle;
        window.wtSay(strings.welcomeBack || 'Welcome back. <b>Your ticket still works.</b>');
      }
    });
  }

  function tearAndToast(ticket, strings, first) {
    if (ticket && !ticket.classList.contains('is-torn')) {
      ticket.classList.add('is-torn');
      window.wtSay(strings.toastFirst || 'Ticket torn. <b>Your 40% is saved for checkout.</b>');
    } else {
      window.wtSay(strings.toastAgain || 'Added. <b>40% comes off at checkout.</b>');
    }
  }

  function initQuickAdd(ticket, strings, config) {
    document.addEventListener('click', function (e) {
      const swatch = e.target.closest('.wt-swatch');
      if (swatch && !swatch.disabled) {
        const scope = swatch.closest('.wt-card, .wt-qv-panel');
        if (scope) {
          const group = swatch.closest('.wt-swatches') || swatch.parentNode;
          group.querySelectorAll('.wt-swatch').forEach(function (other) {
            other.setAttribute('aria-pressed', other === swatch ? 'true' : 'false');
          });
          const card = sourceCard(scope);
          if (card) {
            const product = productData(card);
            updateSwatchAvailability(scope, product);
            updateDisplayedPrices(scope, product, card);
            updateVariantImage(scope, product, card, swatch);
            updateDetailsLink(scope, product);
            showPickerError(scope.querySelector('.wt-picker'), '');
          }
        }
      }

      const addBtn = e.target.closest('.wt-add');
      if (addBtn) {
        e.preventDefault();
        const scope = addBtn.closest('.wt-card, .wt-qv-panel');
        const card = sourceCard(scope) || addBtn.closest('.wt-card');
        if (card) handleAddClick(card, addBtn, ticket, strings, config, scope);
        return;
      }

      const trigger = e.target.closest('[data-wt-quick-view]');
      if (trigger) {
        e.preventDefault();
        const card = trigger.closest('.wt-card');
        if (card) openQuickView(card, strings, config, ticket, { full: false });
      }

      const details = e.target.closest('[data-wt-details-link]');
      if (details) {
        e.preventDefault();
        const card = details.closest('.wt-card') || sourceCard(details.closest('.wt-qv-panel'));
        if (card) openQuickView(card, strings, config, ticket, { full: true });
      }
    });

    document.addEventListener('change', function (e) {
      const select = e.target.closest('.wt-select');
      if (!select) return;
      const scope = select.closest('.wt-card, .wt-qv-panel');
      if (!scope) return;
      const card = sourceCard(scope);
      if (!card) return;
      const product = productData(card);
      updateSwatchAvailability(scope, product);
      updateDisplayedPrices(scope, product, card);
      updateVariantImage(scope, product, card, select);
      updateDetailsLink(scope, product);
      showPickerError(scope.querySelector('.wt-picker'), '');
    });
  }

  function sourceCard(scope) {
    if (!scope) return null;
    if (scope.classList.contains('wt-card')) return scope;
    const id = document.getElementById('wt-qv') && document.getElementById('wt-qv').getAttribute('data-wt-source');
    if (!id) return null;
    return document.querySelector('.wt-card[data-wt-qid="' + id + '"]');
  }

  function productData(card) {
    const node = card.querySelector('.wt-product-json');
    if (!node) return null;
    try { return JSON.parse(node.textContent); } catch (err) { return null; }
  }

  function isDefaultOnly(product) {
    if (!product || !product.variants || !product.variants.length) return true;
    if (product.variants.length === 1) {
      const title = product.variants[0].title || '';
      const opts = product.options || [];
      return title === 'Default Title' || opts.length === 0 ||
        (opts.length === 1 && opts[0].values && opts[0].values.length === 1);
    }
    return false;
  }

  function packOf(scope, product) {
    const source = product || {};
    if (!source.pairs) return 1;
    const root = scope || document;
    const pressed = root.querySelector('.wt-pack[aria-pressed="true"]');
    const value = pressed ? Number(pressed.getAttribute('data-pack')) : 2;
    return value === 1 ? 1 : 2;
  }

  function selectedValues(scope, product) {
    const values = [];
    (product.options || []).forEach(function (option, index) {
      const pressed = scope.querySelector('.wt-swatch[data-option-index="' + index + '"][aria-pressed="true"]');
      const select = scope.querySelector('.wt-select[data-option-index="' + index + '"]');
      values[index] = pressed
        ? pressed.getAttribute('data-option-value')
        : (select ? select.value : null);
    });
    return values;
  }

  function selectedVariant(scope, product) {
    if (isDefaultOnly(product)) return product.variants[0] || null;
    const values = selectedValues(scope, product);
    if (values.some(function (v) { return !v; })) return null;
    return product.variants.find(function (variant) {
      return (variant.options || []).every(function (opt, i) {
        return opt === values[i];
      });
    }) || null;
  }

  function updateSwatchAvailability(scope, product) {
    if (!scope || !product) return;
    const values = selectedValues(scope, product);
    scope.querySelectorAll('.wt-swatch[data-option-index]').forEach(function (swatch) {
      const index = Number(swatch.getAttribute('data-option-index'));
      const value = swatch.getAttribute('data-option-value');
      const trial = values.slice();
      trial[index] = value;
      const availableMatch = product.variants.some(function (variant) {
        if (!variant.available) return false;
        return trial.every(function (chosen, i) {
          return !chosen || variant.options[i] === chosen;
        });
      });
      swatch.disabled = !availableMatch;
    });
    scope.querySelectorAll('.wt-select[data-option-index]').forEach(function (select) {
      const index = Number(select.getAttribute('data-option-index'));
      Array.prototype.forEach.call(select.options, function (opt) {
        const trial = values.slice();
        trial[index] = opt.value;
        const availableMatch = product.variants.some(function (variant) {
          if (!variant.available) return false;
          return trial.every(function (chosen, i) {
            return !chosen || variant.options[i] === chosen;
          });
        });
        opt.disabled = !availableMatch;
      });
    });
  }

  function updateDisplayedPrices(scope, product, card) {
    const variant = selectedVariant(scope, product);
    const pack = packOf(scope, product);
    const priceEls = [];
    if (scope) {
      scope.querySelectorAll('.wcm-price-now').forEach(function (el) { priceEls.push(el); });
    }
    if (card && card !== scope) {
      card.querySelectorAll('.wcm-price-now').forEach(function (el) { priceEls.push(el); });
    }
    const wasEls = [];
    if (scope) {
      scope.querySelectorAll('.wcm-price-was').forEach(function (el) { wasEls.push(el); });
    }
    if (card && card !== scope) {
      card.querySelectorAll('.wcm-price-was').forEach(function (el) { wasEls.push(el); });
    }
    const qvNow = document.getElementById('wt-qv-price-now');
    const qvWas = document.getElementById('wt-qv-price-was');
    if (qvNow && scope && scope.id === 'wt-qv' || (scope && scope.classList.contains('wt-qv-panel'))) {
      priceEls.push(qvNow);
      if (qvWas) wasEls.push(qvWas);
    }
    if (!variant) return;
    const regular = Number(variant.price) * pack;
    const sale = saleCents(variant.price) * pack;
    priceEls.forEach(function (el) { el.textContent = formatMoney(sale); });
    wasEls.forEach(function (el) { el.textContent = formatMoney(regular); });
  }

  function handleAddClick(card, button, ticket, strings, config, scope) {
    const product = productData(card);
    if (!product) return;
    const root = scope || card;
    const picker = root.querySelector('.wt-picker');
    const variant = selectedVariant(root, product) || (isDefaultOnly(product) ? product.variants[0] : null);
    if (!variant) {
      showPickerError(picker, strings.chooseOptions || 'Please choose an option.');
      return;
    }
    if (!variant.available) {
      showPickerError(picker, strings.soldOut || 'This option is sold out.');
      return;
    }
    addToCart(variant.id, button, ticket, strings, config, packOf(root, product));
  }

  function showPickerError(picker, message) {
    if (!picker) return;
    const error = picker.querySelector('.wt-picker-error');
    if (!error) return;
    if (!message) {
      error.hidden = true;
      error.textContent = '';
      return;
    }
    error.hidden = false;
    error.textContent = message;
  }

  function ensureCardIds() {
    document.querySelectorAll('.wt-card').forEach(function (card, index) {
      if (!card.getAttribute('data-wt-qid')) card.setAttribute('data-wt-qid', 'wt-card-' + index);
    });
  }

  function initQuickView(ticket, strings, config) {
    const modal = document.getElementById('wt-qv');
    if (!modal) return;
    ensureCardIds();
    document.body.appendChild(modal);
    const closeBtn = document.getElementById('wt-qv-close');
    function closeQuickView() {
      const y = modal._savedY;
      modal.classList.remove('is-on', 'is-full');
      modal.hidden = true;
      document.body.classList.remove('wt-qv-open');
      const last = modal._lastFocus;
      if (last && last.focus) last.focus({ preventScroll: true });
      if (typeof y === 'number' && window.pageYOffset !== y) {
        window.scrollTo({ top: y, left: 0, behavior: 'instant' });
      }
    }
    window.wtCloseQuickView = closeQuickView;
    if (closeBtn) closeBtn.addEventListener('click', closeQuickView);
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeQuickView();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal.classList.contains('is-on')) {
        e.preventDefault();
        closeQuickView();
      }
    });
  }

  function baseSrc(url) {
    return String(url || '').split('?')[0];
  }

  /* Image for the currently chosen options: exact variant first, then any variant
     that has an image and matches the option that was just clicked. null = keep what's showing. */
  function variantImageFor(scope, product, swatch) {
    const variants = product.variants || [];
    const values = selectedValues(scope, product);
    const exact = variants.find(function (variant) {
      return (variant.options || []).every(function (opt, i) { return !values[i] || opt === values[i]; });
    });
    if (exact && exact.image) return exact.image;
    if (swatch && swatch.hasAttribute && swatch.hasAttribute('data-option-index')) {
      const idx = Number(swatch.getAttribute('data-option-index'));
      const val = swatch.tagName === 'SELECT' ? swatch.value : swatch.getAttribute('data-option-value');
      const loose = variants.find(function (variant) { return variant.image && variant.options[idx] === val; });
      if (loose) return loose.image;
    }
    return null;
  }

  function setQvImage(url, product) {
    const modal = document.getElementById('wt-qv');
    const main = modal && modal.querySelector('.wt-qv-main');
    if (!main || !url) return;
    main.src = url;
    const thumbs = modal.querySelector('.wt-qv-thumbs');
    if (thumbs) {
      thumbs.querySelectorAll('button').forEach(function (btn) {
        btn.setAttribute('aria-pressed', baseSrc(btn.getAttribute('data-src')) === baseSrc(url) ? 'true' : 'false');
      });
    }
  }

  function updateVariantImage(scope, product, card, swatch) {
    if (!scope || !product || swatch.classList.contains('wt-pack')) return;
    const url = variantImageFor(scope, product, swatch);
    if (!url) return;
    if (scope.classList.contains('wt-qv-panel')) {
      setQvImage(url, product);
      return;
    }
    const img = scope.querySelector('.wcm-card__img img, .wt-feature__img');
    if (!img) return;
    if (!img.getAttribute('data-wt-swapped')) img.setAttribute('data-wt-swapped', '1');
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    img.src = url;
  }

  function updateDetailsLink(scope, product) {
    if (!scope || !scope.classList.contains('wt-qv-panel')) return;
    const link = document.getElementById('wt-qv-more');
    if (!link || !product) return;
    const variant = selectedVariant(scope, product);
    const base = product.url || '#';
    link.href = withPreview(variant ? base + (base.indexOf('?') > -1 ? '&' : '?') + 'variant=' + variant.id : base);
  }

  function cleanHtml(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html || '';
    tpl.content.querySelectorAll('meta,script,style,img,iframe,link,object,embed,form,input,button').forEach(function (n) { n.remove(); });
    tpl.content.querySelectorAll('*').forEach(function (el) {
      Array.prototype.slice.call(el.attributes).forEach(function (attr) {
        if (!(el.tagName === 'A' && attr.name === 'href')) el.removeAttribute(attr.name);
      });
      if (el.tagName === 'A') {
        const href = el.getAttribute('href') || '';
        if (/^(https?:)?\/\//.test(href) || href.charAt(0) === '/') {
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener');
        } else {
          el.removeAttribute('href');
        }
      }
    });
    tpl.content.querySelectorAll('p,li,strong,em,b,i,span').forEach(function (el) {
      if (!el.textContent.trim() && !el.querySelector('br')) el.remove();
    });
    tpl.content.querySelectorAll('li').forEach(function (li) {
      const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
      const first = walker.nextNode();
      if (first) first.nodeValue = first.nodeValue.replace(/^\s*[*\u2022-]\s*/, '');
    });
    return tpl.innerHTML.trim();
  }

  function openQuickView(card, strings, config, ticket, opts) {
    const modal = document.getElementById('wt-qv');
    const product = productData(card);
    if (!modal || !product) return;
    const full = !!(opts && opts.full);
    ensureCardIds();
    /* Already open on this card: just upgrade to the full in-page view. */
    if (full && modal.classList.contains('is-on') && modal.getAttribute('data-wt-source') === (card.getAttribute('data-wt-qid') || '')) {
      modal.classList.add('is-full');
      const desc = document.getElementById('wt-qv-desc');
      const more = document.getElementById('wt-qv-readmore');
      const moreLink = document.getElementById('wt-qv-more');
      if (desc) desc.classList.remove('is-clamped');
      if (more) more.hidden = true;
      if (moreLink) moreLink.hidden = true;
      return;
    }
    modal.setAttribute('data-wt-source', card.getAttribute('data-wt-qid') || '');
    modal._lastFocus = document.activeElement;
    modal._savedY = window.pageYOffset;

    const title = document.getElementById('wt-qv-title');
    const media = document.getElementById('wt-qv-media');
    const picker = document.getElementById('wt-qv-picker');
    const addBtn = document.getElementById('wt-qv-add');
    const rating = document.getElementById('wt-qv-rating');
    const descWrap = document.getElementById('wt-qv-desc-wrap');
    const desc = document.getElementById('wt-qv-desc');
    const more = document.getElementById('wt-qv-readmore');
    const detailsBox = document.getElementById('wt-qv-details');
    const detailsBody = document.getElementById('wt-qv-details-body');
    if (title) title.textContent = product.title || '';
    if (addBtn) addBtn.textContent = (strings && strings.addToCart) || 'Add to cart';

    if (rating) {
      if (product.rating && product.ratingCount) {
        rating.innerHTML = '';
        const star = document.createElement('span');
        star.className = 'wt-qv-star';
        star.setAttribute('aria-hidden', 'true');
        star.textContent = '\u2605';
        const text = document.createElement('span');
        text.textContent = ' ' + Number(product.rating).toFixed(2) + ' from ' + product.ratingCount + ' reviews';
        rating.append(star, text);
        rating.hidden = false;
      } else {
        rating.hidden = true;
      }
    }

    if (desc && descWrap) {
      const html = cleanHtml(product.description);
      desc.innerHTML = html;
      desc.classList.toggle('is-clamped', !full);
      descWrap.hidden = !html;
      if (more) {
        more.hidden = true;
        more.textContent = 'Read more';
        more.setAttribute('aria-expanded', 'false');
        more.onclick = function () {
          const open = desc.classList.toggle('is-clamped') === false;
          more.textContent = open ? 'Show less' : 'Read more';
          more.setAttribute('aria-expanded', open ? 'true' : 'false');
        };
      }
    }

    if (detailsBox && detailsBody) {
      const dhtml = cleanHtml(product.details);
      detailsBody.innerHTML = dhtml;
      detailsBox.hidden = !dhtml;
    }

    if (media) {
      media.textContent = '';
      const images = product.images || [];
      const stage = document.createElement('div');
      stage.className = 'wt-qv-stage';
      const main = document.createElement('img');
      main.className = 'wt-qv-main';
      main.alt = (images[0] && images[0].alt) || product.title || '';
      main.src = (images[0] && images[0].src) || '';
      stage.appendChild(main);
      media.appendChild(stage);
      if (images.length > 1) {
        const thumbs = document.createElement('div');
        thumbs.className = 'wt-qv-thumbs';
        images.forEach(function (image, index) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.setAttribute('data-src', image.src);
          btn.setAttribute('aria-pressed', index === 0 ? 'true' : 'false');
          btn.setAttribute('aria-label', 'View photo ' + (index + 1));
          const img = document.createElement('img');
          img.src = image.src;
          img.alt = '';
          btn.appendChild(img);
          btn.addEventListener('click', function () {
            main.src = image.src;
            main.alt = image.alt || product.title || '';
            thumbs.querySelectorAll('button').forEach(function (other) {
              other.setAttribute('aria-pressed', other === btn ? 'true' : 'false');
            });
          });
          thumbs.appendChild(btn);
        });
        media.appendChild(thumbs);
      }
    }

    if (picker) {
      picker.textContent = '';
      const sourcePicker = card.querySelector('.wt-picker');
      if (sourcePicker) {
        picker.appendChild(sourcePicker.cloneNode(true));
        const err = picker.querySelector('.wt-picker-error');
        if (err) { err.hidden = true; err.textContent = ''; }
      }
    }

    updateSwatchAvailability(modal, product);
    updateDisplayedPrices(modal, product, card);
    /* If a variant was already picked on the card, show its photo here. */
    const cardImg = card.querySelector('.wcm-card__img img, .wt-feature__img');
    if (cardImg && cardImg.getAttribute('data-wt-swapped')) {
      const chosen = selectedVariant(modal, product);
      if (chosen && chosen.image) setQvImage(chosen.image, product);
    }
    updateDetailsLink(modal.querySelector('.wt-qv-panel'), product);

    modal.hidden = false;
    modal.classList.toggle('is-full', full);
    modal.classList.add('is-on');
    document.body.classList.add('wt-qv-open');
    const moreLink = document.getElementById('wt-qv-more');
    if (moreLink) moreLink.hidden = full;
    const panel = modal.querySelector('.wt-qv-panel');
    if (panel) panel.scrollTop = 0;
    const copy = modal.querySelector('.wt-qv-copy');
    if (copy) copy.scrollTop = 0;
    if (more && desc && !descWrap.hidden) {
      more.hidden = full || desc.scrollHeight <= desc.clientHeight + 2;
    }
    const closeBtn = document.getElementById('wt-qv-close');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

    async function addToCart(variantId, button, ticket, strings, config, pack) {
    const original = button.textContent;
    button.disabled = true;
    button.textContent = strings.adding || 'Adding…';
    try {
      const response = await fetch(cartAddUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          items: [{ id: Number(variantId), quantity: Math.max(1, Number(pack) || 1) }],
          sections: 'cart-drawer',
          sections_url: window.location.pathname
        })
      });
      const json = await response.json().catch(function () { return {}; });
      if (!response.ok) {
        const desc = json.description || json.message || strings.addError || 'Could not add that just now. Please try again.';
        const picker = button.closest('.wt-picker');
        if (picker) showPickerError(picker, desc);
        else window.wtSay(desc);
        button.disabled = false;
        button.textContent = original;
        return;
      }
      button.textContent = strings.added || 'Added';
      button.disabled = false;
      tearAndToast(ticket, strings);
      if (json.sections && window.eventBus) {
        window.eventBus.emit('update:cart:drawer', { sections: json.sections });
      } else if (window.eventBus) {
        window.eventBus.emit('render:cart:drawer');
      }
      updateHeaderCount();
      var rebuyCart = document.getElementById('rebuy-cart');
      if (!rebuyCart && window.eventBus) {
        window.eventBus.emit('open:cart:drawer', { scrollToTop: true });
      }
      setTimeout(function () { ensureKeepShopping(config); }, 80);
      setTimeout(function () { ensureKeepShopping(config); }, 400);
    } catch (err) {
      button.disabled = false;
      button.textContent = original;
      window.wtSay(strings.addError || 'Could not add that just now. Please try again.');
    }
  }

  function updateHeaderCount() {
    fetch(((window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/') + 'cart.js')
      .then(function (res) { return res.json(); })
      .then(function (cart) {
        document.querySelectorAll('[data-cart-count-indicator]').forEach(function (el) {
          el.textContent = String(cart.item_count || 0);
        });
        document.querySelectorAll('.cart-count-enabled, .site-header__cart-toggle, a[aria-controls="CartDrawer"]').forEach(function (el) {
          el.classList.toggle('cart-count-visible', (cart.item_count || 0) > 0);
        });
      })
      .catch(function () { /* ignore */ });
  }

  function closeTicketCarts() {
    const drawer = document.querySelector('cart-drawer');
    if (drawer && typeof drawer.closeDrawer === 'function') drawer.closeDrawer();
    else if (drawer) {
      const closer = drawer.querySelector('[data-drawer-close]');
      if (closer) closer.click();
    }
    const rebuyClose = document.getElementById('rebuy-cart-close') || document.querySelector('#rebuy-cart .rebuy-cart__flyout-close');
    if (rebuyClose) rebuyClose.click();
  }

  function mountKeepShopping(container, className, config) {
    if (!container || container.querySelector('.wt-keep-shopping')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className || 'wt-keep-shopping';
    btn.textContent = (config && config.keepShopping) || 'Keep shopping your 40%';
    btn.addEventListener('click', closeTicketCarts);
    container.insertBefore(btn, container.firstChild);
  }

  function ensureKeepShopping(config) {
    if (!document.body.classList.contains('template-welcome-ticket')) return;
    const footerBtns = document.querySelector('cart-drawer .cart-drawer__footer--buttons');
    mountKeepShopping(footerBtns, 'wt-keep-shopping', config);

    const rebuy = document.getElementById('rebuy-cart');
    if (!rebuy) return;
    if (rebuy.querySelector('.wt-keep-shopping')) return;
    const checkout = rebuy.querySelector('.rebuy-cart__flyout-checkout, [name="checkout"], .rebuy-cart__checkout-button, button[name="checkout"], a[href*="/checkout"]');
    const host = (checkout && checkout.parentNode) || rebuy.querySelector('.rebuy-cart__flyout-footer, .rebuy-cart__flyout-subtotal, .rebuy-cart__flyout');
    if (!host) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wt-keep-shopping wt-keep-shopping--rebuy';
    btn.textContent = (config && config.keepShopping) || 'Keep shopping your 40%';
    btn.addEventListener('click', closeTicketCarts);
    if (checkout && checkout.parentNode === host) host.insertBefore(btn, checkout);
    else host.appendChild(btn);
  }

  function initDrawerKeepShopping(config) {
    const hook = function () { setTimeout(function () { ensureKeepShopping(config); }, 30); };
    if (window.eventBus) {
      window.eventBus.on('drawer:opened', hook);
      window.eventBus.on('update:cart:drawer', hook);
      window.eventBus.on('render:cart:drawer', hook);
    }
    const drawer = document.querySelector('cart-drawer');
    if (drawer && window.MutationObserver) {
      new MutationObserver(hook).observe(drawer, { childList: true, subtree: true });
    }
  }
})();
