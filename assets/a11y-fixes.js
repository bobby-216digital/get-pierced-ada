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
  }

  /* Cart drawer app: keep the header cart link's expanded state in step with
     the drawer, and move focus into the drawer when it opens on its own
     (e.g. arriving from /cart). */
  const syncCart = (cart) => {
    const open = cart.getAttribute('aria-hidden') === 'false' || (cart.getAttribute('aria-hidden') === null && isVisible(cart));
    document.querySelectorAll('.site-header__cart-toggle, .site-nav__link.js-drawer-open-right-link').forEach((link) => {
      link.setAttribute('aria-expanded', open ? 'true' : 'false');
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
})();
