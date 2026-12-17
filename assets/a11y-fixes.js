(() => {
  /* Track keyboard use, so focus styles still show after a script moves focus
     (Safari doesn't treat that as :focus-visible). */
  const root = document.documentElement;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' || e.key.startsWith('Arrow') || e.key === ' ' || e.key === 'Enter') root.classList.add('kb-nav');
  }, true);
  document.addEventListener('pointerdown', () => root.classList.remove('kb-nav'), true);

  const DIALOG_SELECTOR = '.pswp, dialog, [role="dialog"], [aria-modal="true"], #StoreAvailabilityModal, store-availability-drawer';

  const isVisible = (el) => !!el && el.isConnected && el.getClientRects().length > 0
    && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[aria-hidden="true"]');

  // The dialog-like container an element sits in, looking through shadow roots.
  const containerOf = (path) => {
    for (const node of path) {
      if (node instanceof Element && node.matches(DIALOG_SELECTOR)) return node;
    }
    return null;
  };

  /* Return focus to the control that opened a dialog when Escape closes it
     and the dialog drops focus to the page (lightbox, pickup availability,
     cart drawer pop-ups). */
  const openers = new WeakMap();
  let lastFocused = null;
  let lastContainer = null;

  document.addEventListener('focusin', (e) => {
    const target = e.composedPath()[0];
    const container = containerOf(e.composedPath());
    if (container && container !== lastContainer && lastFocused && !container.contains(lastFocused)) {
      openers.set(container, { el: lastFocused, container: lastContainer });
    }
    lastFocused = target;
    lastContainer = container;
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const container = lastContainer;
    const opener = container && openers.get(container);
    if (!opener) return;
    const restore = () => {
      if (isVisible(container) || !isVisible(opener.el)) return;
      const active = document.activeElement;
      const lost = !active || active === document.body || container.contains(active)
        || (opener.container && !opener.container.contains(active));
      if (lost) opener.el.focus();
    };
    setTimeout(restore, 150);
    setTimeout(restore, 450);
  }, true);

  /* Header navigation: Escape closes the open flyout and returns focus to
     its parent link. */
  const nav = document.getElementById('AccessibleNav');
  if (nav) {
    nav.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const item = e.target.closest('.site-nav--has-dropdown.nav-hover, li.nav-hover');
      if (!item) return;
      const link = item.querySelector(':scope > a');
      const close = (li) => {
        li.classList.remove('nav-hover');
        li.querySelectorAll('.nav-hover').forEach((child) => child.classList.remove('nav-hover'));
        li.querySelectorAll('ul').forEach((ul) => { ul.style.display = ''; });
        li.querySelectorAll(':scope a[aria-expanded]').forEach((a) => a.setAttribute('aria-expanded', 'false'));
      };
      e.preventDefault();
      e.stopPropagation();
      if (link && link !== e.target) {
        link.focus();
      }
      close(item);
      if (link) link.setAttribute('aria-expanded', 'false');
    }, true);

    // Expose each dropdown's open state on its link (the theme only toggles a class).
    const syncNav = (li) => {
      const link = li.querySelector(':scope > a');
      if (link) link.setAttribute('aria-expanded', li.classList.contains('nav-hover') ? 'true' : 'false');
    };
    nav.querySelectorAll('li.site-nav--has-dropdown').forEach(syncNav);
    new MutationObserver((records) => records.forEach((r) => {
      if (r.target.matches('li.site-nav--has-dropdown')) syncNav(r.target);
    })).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  /* Pause buttons for content that moves on its own: the scrolling text strip
     and animated images. An animated image is paused by showing its current frame. */
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const freezeImage = (img) => {
    if (img.dataset.animatedSrc) return true;
    if (!img.complete || !img.naturalWidth) return false;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d').drawImage(img, 0, 0);
      const still = canvas.toDataURL('image/jpeg', 0.9);
      img.dataset.animatedSrc = img.currentSrc || img.src;
      img.removeAttribute('srcset');
      img.src = still;
      return true;
    } catch (err) {
      return false;
    }
  };
  const playImage = (img) => {
    if (!img.dataset.animatedSrc) return;
    img.src = img.dataset.animatedSrc;
    delete img.dataset.animatedSrc;
  };
  document.querySelectorAll('[data-motion-toggle]').forEach((btn) => {
    const holder = btn.parentElement;
    const banner = holder.querySelector('scrolling-banner');
    const img = holder.querySelector('img');
    const setPaused = (paused) => {
      if (banner) banner.classList.toggle('is-paused', paused);
      if (img && !banner) {
        if (paused && !freezeImage(img)) return;
        if (!paused) playImage(img);
      }
      btn.setAttribute('aria-pressed', paused ? 'true' : 'false');
    };
    btn.addEventListener('click', () => setPaused(btn.getAttribute('aria-pressed') !== 'true'));
    if (reduceMotion && img && !banner) {
      if (img.complete && img.naturalWidth) setPaused(true);
      else img.addEventListener('load', () => setPaused(true), { once: true });
    }
  });

  /* Cart drawer app: keep the header cart link's expanded state in step with
     the drawer, and move focus into the drawer when it opens on its own
     (e.g. arriving from /cart). */
  const syncCart = (cart) => {
    const open = cart.getAttribute('aria-hidden') === 'false' || (cart.getAttribute('aria-hidden') === null && isVisible(cart));
    document.querySelectorAll('.site-header__cart-toggle, .site-nav__link.js-drawer-open-right-link').forEach((link) => {
      link.setAttribute('aria-expanded', open ? 'true' : 'false');
      // The theme's own drawer (#CartDrawer) isn't used; point at the drawer that is.
      link.setAttribute('aria-controls', 'rebuy-cart');
    });
    if (open && (!document.activeElement || document.activeElement === document.body)) {
      const first = cart.querySelector('button, [href], input:not([type="hidden"]), [tabindex]:not([tabindex="-1"])');
      if (first) first.focus();
    }
  };
  const watchCart = () => {
    const cart = document.getElementById('rebuy-cart');
    if (!cart) return false;
    new MutationObserver(() => syncCart(cart)).observe(cart, { attributes: true, attributeFilter: ['aria-hidden', 'class', 'style'] });
    syncCart(cart);
    return true;
  };
  if (!watchCart()) {
    const waitForCart = new MutationObserver(() => {
      if (watchCart()) waitForCart.disconnect();
    });
    waitForCart.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => waitForCart.disconnect(), 15000);
  }

  /* Product accordions: opening one closes another, which can shift the
     focused button off screen. Bring it back into view. */
  const keepInView = (e) => {
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    const button = e.target.closest && e.target.closest('collapsible-button');
    if (!button) return;
    setTimeout(() => {
      if (document.activeElement !== button) return;
      const rect = button.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        button.scrollIntoView({ block: 'center' });
      }
    }, 450);
  };
  document.addEventListener('click', keepInView);
  document.addEventListener('keydown', keepInView);

  /* Update a block in place from new markup instead of replacing its innerHTML,
     so a focused control inside it survives a re-render (screen readers lose
     their place when the focused element is destroyed). Falls back to
     innerHTML when the structure has changed. */
  // Compare content only: skip whitespace, comments and scripts that ran on load.
  const kids = (n) => [...n.childNodes].filter((c) => !(c.nodeType === 3 && !c.nodeValue.trim())
    && c.nodeType !== 8 && !(c.nodeName === 'SCRIPT' && c.type !== 'application/json'));
  const sameShape = (a, b) => {
    if (a.nodeType !== b.nodeType) return false;
    if (a.nodeType === 1 && a.tagName !== b.tagName) return false;
    const ak = kids(a), bk = kids(b);
    if (ak.length !== bk.length) return false;
    for (let i = 0; i < ak.length; i++) {
      if (!sameShape(ak[i], bk[i])) return false;
    }
    return true;
  };
  const sync = (a, b) => {
    if (a.nodeType === 3) {
      if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
      return;
    }
    if (a.nodeType !== 1) return;
    [...a.attributes].forEach((attr) => { if (!b.hasAttribute(attr.name)) a.removeAttribute(attr.name); });
    [...b.attributes].forEach((attr) => { if (a.getAttribute(attr.name) !== attr.value) a.setAttribute(attr.name, attr.value); });
    if (a.tagName === 'INPUT') {
      a.checked = b.hasAttribute('checked');
      a.disabled = b.hasAttribute('disabled');
      if (a.type !== 'checkbox' && a.type !== 'radio' && a !== document.activeElement) a.value = b.getAttribute('value') || '';
    }
    const ak = kids(a), bk = kids(b);
    for (let i = 0; i < ak.length; i++) sync(ak[i], bk[i]);
  };
  window.a11yUpdateInPlace = (target, source) => {
    const active = document.activeElement;
    if (!active || !target.contains(active)) {
      target.innerHTML = source.innerHTML;
      return;
    }
    const fresh = target.cloneNode(false);
    fresh.innerHTML = source.innerHTML;
    if (sameShape(target, fresh)) {
      sync(target, fresh);
    } else {
      target.innerHTML = source.innerHTML;
    }
  };
})();
