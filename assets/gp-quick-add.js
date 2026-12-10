/* Get Pierced quick add. No dependencies; Envy/Rebuy cart integration stays local. */
(() => {
  const dialog = document.getElementById('GPQuickAddDialog');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  const content = dialog.querySelector('[data-gp-content]');
  const title = dialog.querySelector('#GPQuickAddTitle');
  const dock = document.querySelector('[data-gp-dock]');
  const announcement = document.querySelector('[data-gp-announcement]');
  const root = window.Shopify?.routes?.root || '/';
  let origin, productURL, product, form, choices, pack = 1, quantity = 1, plan = '', busy = false;
  let requestId = 0, controller, backdropStart = false, gallery = null, bundle = null, restock = null;
  let linkedGroups = [], restockEmail = '', restockSuccessful = new Set();
  // Public site ID already used by this theme's Klaviyo back-in-stock setup.
  const restockCompany = dialog.dataset.gpRestockCompany;
  const isPair = value => /^pair$/i.test(String(value).trim());
  const packOption = option => /single|pair|pack|quantity/i.test(option.name) || option.values.some(isPair);

  const element = (tag, attrs = {}, text) => {
    const node = document.createElement(tag);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const emit = (name, detail) => window.eventBus?.emit(name, detail);
  const announce = text => { announcement.textContent = text; };
  const message = text => {
    content.replaceChildren(element('p', { class: 'gp-quick-add-message', role: 'status' }, text));
  };
  const focusOrigin = () => { if (origin?.isConnected) origin.focus({ preventScroll: true }); };
  const present = () => {
    dock.hidden = true;
    if (!dialog.open) dialog.showModal();
    document.documentElement.classList.add('gp-quick-add-open');
  };
  const hide = preserve => {
    gallery?.closeViewer();
    if (dialog.open) dialog.close();
    document.documentElement.classList.remove('gp-quick-add-open');
    dock.hidden = !preserve;
    if (!preserve) {
      bundle?.release();
      bundle = null;
      controller?.abort();
      requestId++;
      product = null;
      form = null;
      gallery = null;
      restock = null;
      linkedGroups = [];
      restockEmail = '';
      restockSuccessful = new Set();
      content.replaceChildren();
    }
    focusOrigin();
  };

  async function open(trigger, linked = false) {
    if (busy) { announce('Please wait for your current request to finish.'); return; }
    const previous = linked && product && !bundle ? {
      options: new Map(product.options.map((option, index) => [option.name, choices[index]])),
      customPack: product.pairs && !product.options.some(packOption), pack, quantity
    } : null;
    if (linked) { if (restock) restockEmail = restock.email.value; }
    else {
      origin = trigger;
      linkedGroups = [];
      restockEmail = '';
      restockSuccessful = new Set();
    }
    controller?.abort();
    controller = new AbortController();
    const thisRequest = ++requestId;
    gallery?.closeViewer();
    bundle?.release();
    bundle = null;
    gallery = null;
    product = null;
    form = null;
    restock = null;
    emit('close:all:drawers');
    title.textContent = 'Choose product options';
    message('Loading options…');
    present();
    try {
      const url = new URL(trigger.href, window.location.origin);
      if (url.origin !== window.location.origin) throw new Error('Invalid product URL.');
      url.searchParams.delete('variant');
      url.searchParams.delete('section_id');
      url.hash = '';
      productURL = url.href;
      url.searchParams.set('section_id', 'gp-quick-add');
      const response = await fetch(url, { signal: controller.signal, credentials: 'same-origin' });
      if (!response.ok) throw new Error('Options could not be loaded. Please try again.');
      const documentData = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (thisRequest !== requestId) return;
      const purchase = documentData.querySelector('[data-gp-product]');
      if (!purchase) {
        message('This product is not available for quick add.');
        return;
      }
      product = JSON.parse(purchase.dataset.gpProduct);
      console.log('GP QUICK ADD PRODUCT', product);
      title.textContent = `Choose options for ${product.title}`;
      if (product.redirectRequired) {
        content.replaceChildren(element('a', { class: 'gp-quick-add-submit', href: productURL }, 'Choose options on product page'));
        return;
      }
      if (product.bundle) {
        try {
          const loadedBundle = await window.GPQuickAddBundles.load(product, controller.signal);
          if (thisRequest !== requestId) { loadedBundle.release(); return; }
          bundle = loadedBundle;
          renderBundle();
          loadLinkedGroups(thisRequest);
        } catch (error) {
          if (error.name === 'AbortError' || thisRequest !== requestId) return;
          content.replaceChildren(element('a', { class: 'gp-quick-add-submit', href: productURL }, 'Choose options on product page'));
        }
        return;
      }
      choices = product.options.map(option => {
        const saved = previous?.options.get(option.name);
        return saved && option.values.includes(saved) ? saved : option.values.find(isPair) || (option.values.length === 1 ? option.values[0] : '');
      });
      choices.forEach((value, index) => { if (value && !possible(index, value)) choices[index] = ''; });
      pack = product.pairs && !product.options.some(packOption) ? previous?.customPack ? previous.pack : 2 : 1;
      quantity = previous?.quantity || 1;
      plan = '';
      render();
      loadLinkedGroups(thisRequest);
    } catch (error) {
      if (error.name === 'AbortError' || thisRequest !== requestId) return;
      message(error.message || 'Options could not be loaded. Please try again.');
      if (linked && productURL) content.append(element('a', { class: 'gp-quick-add-details-link', href: productURL }, 'View selected product'));
    }
  }

  async function loadLinkedGroups(thisRequest) {
    if (!window.GPQuickAddGroups || !form) return;
    const submittedForm = form;
    const options = form.querySelector('.gp-quick-add-options');
    const container = element('div', { class: 'gp-linked-products' });
    options.insertBefore(container, options.children[1] || null);
    const renderGroups = groups => {
      container.replaceChildren();
      groups.forEach(group => {
        const field = element('fieldset', { class: 'gp-quick-add-field' });
        field.append(element('legend', {}, group.name));
        const row = element('div', { class: 'gp-linked-products-choices' });
        group.items.forEach(item => {
          const selected = item.id === String(product.id);
          const button = element('button', {
            type: 'button', class: 'gp-linked-product', 'aria-pressed': String(selected),
            'data-gp-linked-product': item.url
          });
          button.disabled = busy;
          if (item.image) button.append(element('img', { src: item.image, alt: '', width: '64', height: '64', loading: 'lazy', decoding: 'async' }));
          button.append(element('span', {}, item.label));
          if (item.soldOut) button.append(element('span', { class: 'gp-linked-product-stock' }, 'Sold out'));
          button.addEventListener('click', () => {
            if (!selected && !busy) open({ href: item.url }, true);
          });
          row.append(button);
        });
        field.append(row); container.append(field);
      });
    };
    const previousGroups = linkedGroups.filter(group => group.items.some(item => item.id === String(product.id)));
    if (previousGroups.length) renderGroups(previousGroups);
    else container.append(element('p', { class: 'gp-linked-products-status', role: 'status' }, 'Checking other colors…'));
    try {
      const groups = await window.GPQuickAddGroups.load(product, productURL, controller.signal);
      if (thisRequest !== requestId || submittedForm !== form) return;
      linkedGroups = groups;
      if (groups.length) renderGroups(groups); else container.remove();
    } catch {
      if (thisRequest !== requestId || submittedForm !== form || previousGroups.length) return;
      container.replaceChildren(element('p', { class: 'gp-linked-products-status' }, 'To check for more colors, use View details.'));
    }
  }

  function choiceGroup(fieldset, name, values, value, kind, index) {
    const wrapper = element('div', { class: 'gp-quick-add-choices' });
    values.forEach(item => {
      const label = element('label', { class: 'gp-quick-add-choice' });
      const input = element('input', { type: 'radio', name, value: item.value, 'data-gp-kind': kind });
      if (index !== undefined) input.dataset.gpOption = index;
      input.checked = item.value === value;
      label.append(input, element('span', {}, item.label));
      wrapper.append(label);
    });
    fieldset.append(wrapper);
  }

  function render() {
    form = element('form', { class: 'gp-quick-add-form' });
    const options = element('div', { class: 'gp-quick-add-options' });
    gallery = createGallery(options);
    product.options.forEach((option, index) => {
      if (option.values.length <= 1) return;
      const field = element('fieldset', { class: 'gp-quick-add-field', 'data-gp-option-field': index });
      field.append(element('legend', {}, option.name));
      if (option.values.length <= 7) {
        choiceGroup(field, `gp-option-${index}`, option.values.map(value => ({ value, label: value })), choices[index], 'option', index);
      } else {
        const select = element('select', { 'aria-label': option.name, 'data-gp-kind': 'option', 'data-gp-option': index, required: '' });
        select.append(element('option', { value: '' }, `Choose ${option.name.toLowerCase()}`));
        option.values.forEach(value => select.append(element('option', { value }, value)));
        select.value = choices[index];
        field.append(select);
      }
      field.append(element('p', { class: 'gp-quick-add-option-error', id: `GPQuickAddOptionError-${index}`, hidden: '' }, `Choose ${option.name.toLowerCase()}.`));
      options.append(field);
    });
    // The existing metafield enables pack selection. Never multiply an actual
    // Shopify "Single/Pair" variant a second time.
    const hasPackOption = product.options.some(packOption);
    if (product.pairs && !hasPackOption) {
      const field = element('fieldset', { class: 'gp-quick-add-field', 'data-gp-purchase-only': '' });
      field.append(element('legend', {}, 'Single or pair'));
      choiceGroup(field, 'gp-pack', [{ value: '1', label: 'Single' }, { value: '2', label: 'Pair' }], String(pack), 'pack');
      options.append(field);
    }
    if (product.plans.length) {
      const field = element('div', { class: 'gp-quick-add-field', 'data-gp-purchase-only': '' });
      const label = element('label', { for: 'GPQuickAddPlan' }, 'Purchase option');
      const select = element('select', { id: 'GPQuickAddPlan', 'data-gp-kind': 'plan' });
      select.append(element('option', { value: '' }, product.requiresSellingPlan ? 'Choose a purchase option' : 'One-time purchase'));
      product.plans.forEach(item => select.append(element('option', { value: item.id }, item.name)));
      field.append(label, select);
      options.append(field);
    }
    const qtyField = element('div', { class: 'gp-quick-add-field', 'data-gp-purchase-only': '' });
    qtyField.append(element('label', { for: 'GPQuickAddQuantity' }, product.labels.quantity));
    const stepper = element('div', { class: 'gp-quick-add-stepper' });
    stepper.append(
      element('button', { type: 'button', 'data-gp-quantity': '-1', 'aria-label': 'Decrease quantity' }, '−'),
      element('input', { id: 'GPQuickAddQuantity', type: 'number', min: '1', step: '1', value: '1', inputmode: 'numeric', 'data-gp-kind': 'quantity', required: '' }),
      element('button', { type: 'button', 'data-gp-quantity': '1', 'aria-label': 'Increase quantity' }, '+')
    );
    qtyField.append(stepper);
    qtyField.append(element('span', { class: 'visually-hidden', role: 'status', 'aria-live': 'polite', 'data-gp-quantity-status': '' }));
    options.append(qtyField);
    createRestock(options);
    const footer = element('div', { class: 'gp-quick-add-footer' });
    footer.append(element('p', { class: 'gp-quick-add-error', 'data-gp-error': '', role: 'alert', hidden: '' }));
    footer.append(element('button', { type: 'submit', class: 'gp-quick-add-submit' }));
    footer.append(element('a', { class: 'gp-quick-add-details-link', href: productURL, 'aria-label': `View details for ${product.title}` }, 'View details'));
    form.append(options, footer);
    content.replaceChildren(form);
    form.addEventListener('change', onChange);
    form.addEventListener('click', event => {
      const button = event.target.closest('[data-gp-quantity]');
      if (!button || busy) return;
      quantity = Math.max(1, quantity + Number(button.dataset.gpQuantity) * quantityLimits().step);
      update();
      const status = form.querySelector('[data-gp-quantity-status]');
      const submitButton = form.querySelector('[type="submit"]');
      if (status) status.textContent = `${product.labels.quantity} ${quantity}${submitButton ? ', ' + submitButton.textContent : ''}`;
    });
    form.addEventListener('submit', submit);
    update();
    form.querySelector('input:not(:disabled), select, button:not(:disabled)')?.focus({ preventScroll: true });
  }

  function renderBundle() {
    form = element('form', { class: 'gp-quick-add-form' });
    const options = element('div', { class: 'gp-quick-add-options' });
    gallery = createGallery(options);
    bundle.parts.forEach((part, partIndex) => {
      const group = element('section', { class: 'gp-bundle-part', 'aria-label': part.title });
      const heading = element('div', { class: 'gp-bundle-heading' });
      heading.append(element('img', { class: 'gp-bundle-image', src: bundle.image(part), alt: '', 'data-gp-part-image': partIndex }));
      const name = element('div');
      name.append(element('h3', { class: 'gp-bundle-name' }, part.title));
      name.append(element('p', { class: 'gp-bundle-count' }, `Quantity: ${part.quantity}`));
      heading.append(name); group.append(heading);
      part.options.forEach((option, optionIndex) => {
        if (option.values.length <= 1) return;

const includedValues = option.values.filter(value =>
  part.variants.some(variant =>
    variant[`option${option.position}`] === value
  )
);

if (!includedValues.length) return;
        const field = element('fieldset', { class: 'gp-quick-add-field' });
        field.append(element('legend', {}, option.name));
        const attrs = { 'data-gp-part': partIndex, 'data-gp-part-option': optionIndex };
if (includedValues.length <= 7) {
            const choices = element('div', { class: 'gp-quick-add-choices' });
          includedValues.forEach(value => {
            const label = element('label', { class: 'gp-quick-add-choice' });
            label.append(element('input', { type: 'radio', name: `gp-bundle-${partIndex}-${optionIndex}`, value, ...attrs }), element('span', {}, value));
            choices.append(label);
          });
          field.append(choices);
        } else {
          const select = element('select', { 'aria-label': `${part.title}: ${option.name}`, ...attrs });
          includedValues.forEach(value => select.append(element('option', { value }, value)));
          field.append(select);
        }
        group.append(field);
      });
      options.append(group);
    });
    createRestock(options);
    const footer = element('div', { class: 'gp-quick-add-footer' });
    footer.append(element('p', { class: 'gp-quick-add-error', role: 'alert', 'data-gp-error': '', hidden: '' }));
    footer.append(element('button', { type: 'submit', class: 'gp-quick-add-submit' }));
    footer.append(element('a', { class: 'gp-quick-add-details-link', href: productURL, 'aria-label': `View details for ${product.title}` }, 'View details'));
    form.append(options, footer);
    content.replaceChildren(form);
    form.addEventListener('change', event => {
      const input = event.target.closest('[data-gp-part]');
      if (!input || busy) return;
      const part = bundle.parts[Number(input.dataset.gpPart)];
      bundle.choose(part, part.options[Number(input.dataset.gpPartOption)], input.value);
      clearError(); updateBundle();
    });
    form.addEventListener('submit', submitBundle);
    updateBundle();
    form.querySelector('input:not(:disabled), select, button:not(:disabled)')?.focus({ preventScroll: true });
  }

  function updateBundle() {
    if (!bundle || !form) return;
    form.querySelectorAll('[data-gp-linked-product]').forEach(button => { button.disabled = busy; });
    form.querySelectorAll('[data-gp-part]').forEach(input => {
      const part = bundle.parts[Number(input.dataset.gpPart)];
      const option = part.options[Number(input.dataset.gpPartOption)];
      const selected = part.selected_variant[`option${option.position}`];
      if (input.tagName === 'SELECT') {
        Array.from(input.options).forEach(value => { value.disabled = bundle.disabled(part, option, value.value); });
        input.value = selected;
        input.disabled = busy;
      } else {
        input.checked = input.value === selected;
        input.disabled = busy || bundle.disabled(part, option, input.value);
      }
    });
    form.querySelectorAll('[data-gp-part-image]').forEach(image => { image.src = bundle.image(bundle.parts[Number(image.dataset.gpPartImage)]); });
    const button = form.querySelector('[type="submit"]');
    const targets = bundle.parts.filter(part => !bundle.partAvailable(part)).map(part => ({
      id: part.selected_variant.id,
      title: selectionTitle(part.title, [part.selected_variant.option1, part.selected_variant.option2, part.selected_variant.option3])
    }));
    updateRestock(targets);
    button.disabled = busy || (targets.length ? restockComplete() : !bundle.available());
    button.textContent = targets.length ? restockButtonText() : busy ? 'Adding…' : !bundle.available() ? product.labels.soldOut : `Add bundle to cart · ${money(bundle.price())}`;
  }

  async function submitBundle(event) {
    event.preventDefault();
    if (busy || !bundle || form.querySelector('[type="submit"]').disabled) return;
    if (restock.targets.length) { await submitRestock(); return; }
    const submittedBundle = bundle;
    const submittedForm = form;
    const submittedTitle = product.title;
    const thisRequest = requestId;
    busy = true; clearError(); updateBundle();
    let result;
    try {
      result = await submittedBundle.add();
    } catch (error) {
      if (thisRequest === requestId && form === submittedForm) {
        const errorNode = form.querySelector('[data-gp-error]');
        errorNode.textContent = error.message || 'The bundle could not be added. Please check your cart before trying again.';
        errorNode.hidden = false;
      } else announce(error.message);
      busy = false; updateBundle(); return;
    }
    busy = false;
    if (thisRequest === requestId) hide(false);
    announce(`${submittedTitle} added to cart.`);
    emit('cart:added', { sectionId: 'gp-quick-add' });
    document.dispatchEvent(new CustomEvent('gp:quick-add:added', { detail: { bundle: true, items: result.items } }));
    try { await refreshCart(result); } catch { window.location.assign(window.routes?.cart_url || `${root}cart`); }
  }

  function createGallery(options) {
    const photos = (product.images || []).filter(photo => photo.preview && photo.src).map(photo => ({
      ...photo,
      zoom: String(photo.alt || '').split(/\s+/).some(token => /-(single|pair)$/i.test(token))
    }));
    const group = element('div', { class: 'gp-quick-add-gallery', 'aria-label': 'Product photos' });
    const info = element('div', { class: 'gp-gallery-info' });
    info.append(element('h3', { class: 'gp-gallery-name' }, product.title));
    if (!photos.length) {
      group.append(info);
      options.append(group);
      return null;
    }
    const main = element('button', { type: 'button', class: 'gp-gallery-main', 'aria-label': 'Enlarge product photo' });
    const image = element('img', { width: '120', height: '120', decoding: 'async' });
    main.append(image);
    const thumbs = element('div', { class: 'gp-gallery-thumbs', 'aria-label': 'Choose product photo' });
    let active = photos.find(photo => String(photo.id) === String(product.featuredImageId)) || photos[0];
    let ordered = [], viewer = null, viewerImage, count, lastSelection = '';
    const buttons = new Map(photos.map((photo, index) => {
      const button = element('button', {
        type: 'button', class: 'gp-gallery-thumb',
        'aria-label': `View photo ${index + 1}: ${photoAlt(photo)}`,
        'aria-pressed': 'false'
      });
      button.append(element('img', {
        src: photo.thumbnail || photo.preview, alt: '', width: '44', height: '44',
        loading: 'lazy', decoding: 'async', class: photo.zoom ? 'gp-gallery-product' : ''
      }));
      button.addEventListener('click', () => select(photo));
      return [photo, button];
    }));
    function select(photo) {
      active = photo;
      image.src = photo.preview;
      image.alt = photoAlt(photo);
      image.className = photo.zoom ? 'gp-gallery-product' : '';
      buttons.forEach((button, item) => button.setAttribute('aria-pressed', String(item === photo)));
      if (viewer) {
        viewerImage.src = photo.src;
        viewerImage.alt = photoAlt(photo);
        count.textContent = `${ordered.indexOf(photo) + 1} / ${photos.length}`;
      }
    }
    function prioritize(photo) {
      ordered = [photo, ...photos.filter(item => item !== photo && !item.variant && !item.zoom),
        ...photos.filter(item => item !== photo && (item.variant || item.zoom))];
      ordered.forEach(item => thumbs.append(buttons.get(item)));
      select(photo);
      thumbs.scrollLeft = 0;
    }
    const closeViewer = () => { if (viewer?.open) viewer.close(); };
    main.addEventListener('click', () => {
      if (viewer?.open) return;
      viewer = element('dialog', { class: 'gp-gallery-viewer', 'aria-label': `Photos of ${product.title}` });
      const close = element('button', { type: 'button', class: 'gp-gallery-viewer-close', 'aria-label': 'Close photo viewer' }, '×');
      viewerImage = element('img', { decoding: 'async' });
      const nav = element('div', { class: 'gp-gallery-viewer-nav' });
      count = element('span', { 'aria-live': 'polite', 'aria-atomic': 'true' });
      const step = offset => select(ordered[(ordered.indexOf(active) + offset + ordered.length) % ordered.length]);
      if (photos.length > 1) {
        const previous = element('button', { type: 'button', 'aria-label': 'Previous photo' }, '←');
        const next = element('button', { type: 'button', 'aria-label': 'Next photo' }, '→');
        previous.addEventListener('click', () => step(-1));
        next.addEventListener('click', () => step(1));
        nav.append(previous, count, next);
      } else nav.append(count);
      close.addEventListener('click', closeViewer);
      viewer.addEventListener('cancel', event => { event.preventDefault(); closeViewer(); });
      const openedViewer = viewer;
      viewer.addEventListener('close', () => {
        openedViewer.remove();
        if (viewer === openedViewer) viewer = null;
        if (dialog.open && main.isConnected) main.focus({ preventScroll: true });
      });
      let outsideStart = false;
      const outsidePhoto = event => {
        const r = viewer.getBoundingClientRect();
        return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
      };
      viewer.addEventListener('pointerdown', event => { outsideStart = event.target === viewer && outsidePhoto(event); });
      viewer.addEventListener('click', event => { if (outsideStart && event.target === viewer && outsidePhoto(event)) closeViewer(); outsideStart = false; });
      viewer.addEventListener('keydown', event => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          step(event.key === 'ArrowLeft' ? -1 : 1);
        }
      });
      viewer.append(close, viewerImage, nav);
      document.body.append(viewer);
      select(active);
      viewer.showModal();
    });
    if (photos.length > 1) info.append(thumbs);
    group.append(main, info);
    options.append(group);
    prioritize(active);
    return {
      closeViewer,
      sync(variant) {
        const key = variant ? `${variant.id}:${pack}` : '';
        if (key === lastSelection) return;
        lastSelection = key;
        if (!variant?.imageId) return;
        let photo = photos.find(item => String(item.id) === String(variant.imageId));
        if (!photo) return;
        // Use the theme's existing Single/Pair image tags when supplied.
        if (product.pairs && !product.options.some(packOption)) {
          const tags = String(photo.alt || '').toLowerCase().split(/\s+/).filter(tag => /-(single|pair)$/.test(tag))
            .map(tag => tag.replace(/-(single|pair)$/, pack === 2 ? '-pair' : '-single'));
          photo = photos.find(item => String(item.alt || '').toLowerCase().split(/\s+/).some(tag => tags.includes(tag))) || photo;
        }
        prioritize(photo);
      }
    };
  }

  const currentVariant = () => product?.variants.find(variant => variant.options.every((value, index) => value === choices[index]));
  // A real sold-out variant remains selectable so shoppers can request its restock.
  // Impossible option combinations still stay disabled.
  const matchesOption = (variant, index, value) => variant.options[index] === value && choices.every((choice, i) => i >= index || !choice || choice === variant.options[i]);
  const possible = (index, value) => product.variants.some(variant => matchesOption(variant, index, value));
  const optionSoldOut = (index, value) => possible(index, value) && !product.variants.some(variant => variant.available && matchesOption(variant, index, value));
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  // Product image alt text doubles as variant tags (e.g. "2mm-gold-single gold-2mm-single"); don't read those out.
  function photoAlt(photo) {
    const alt = String(photo.alt || '').trim();
    const words = alt.replace(/\bhide-unless-selected\b/g, '').trim().split(/\s+/).filter(Boolean);
    return !words.length || words.every(word => /[-_]/.test(word)) ? product.title : alt;
  }

  function quantityLimits() {
    const variant = currentVariant();
    const increment = variant?.increment || 1;
    const step = increment / gcd(increment, pack);
    const min = Math.ceil((variant?.min || 1) / pack / step) * step;
    const max = variant?.max ? Math.floor(variant.max / pack / step) * step : Infinity;
    return { min, max, step };
  }
  function onChange(event) {
    if (busy) return;
    const input = event.target;
    const kind = input.dataset.gpKind;
    if (kind === 'option') {
      const index = Number(input.dataset.gpOption);
      choices[index] = input.value;
      choices.forEach((value, i) => {
        if (i > index && value && !possible(i, value)) choices[i] = '';
      });
      plan = '';
    } else if (kind === 'pack') pack = Number(input.value);
    else if (kind === 'quantity') quantity = Number(input.value);
    else if (kind === 'plan') plan = input.value;
    clearError();
    update();
  }
  const money = cents => {
    try { return new Intl.NumberFormat(product.locale || document.documentElement.lang || 'en', { style: 'currency', currency: product.currency }).format(cents / 100); }
    catch { return (cents / 100).toFixed(2); }
  };
  const clearError = () => { const error = form?.querySelector('[data-gp-error]'); if (error) { error.hidden = true; error.textContent = ''; } };

  function markMissingOption(field, missing) {
    const error = field.querySelector('.gp-quick-add-option-error');
    field.classList.toggle('gp-quick-add-field-missing', missing);
    error.hidden = !missing;
    field.querySelectorAll('[data-gp-option]').forEach(input => {
      if (missing) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', error.id);
      } else {
        input.removeAttribute('aria-invalid');
        input.removeAttribute('aria-describedby');
      }
    });
  }
  function validateRestockSelection() {
    const missing = product.options.map((option, index) => ({ option, index })).filter(({ index }) => !choices[index]);
    form.querySelectorAll('[data-gp-option-field]').forEach(field => {
      markMissingOption(field, missing.some(({ index }) => index === Number(field.dataset.gpOptionField)));
    });
    if (!missing.length && currentVariant() && restock.targets.length) return true;
    const names = missing.map(({ option }) => option.name.toLowerCase());
    const error = form.querySelector('[data-gp-error]');
    error.textContent = names.length ? `Please choose your ${names.join(' and ')} so we can notify you about the right option.` : 'Please choose a valid option combination so we can notify you about the right option.';
    error.hidden = false;
    const field = missing.length ? form.querySelector(`[data-gp-option-field="${missing[0].index}"]`) : form.querySelector('[data-gp-option-field]');
    field?.scrollIntoView({ block: 'nearest' });
    field?.querySelector('input:not(:disabled), select:not(:disabled)')?.focus({ preventScroll: true });
    return false;
  }

  const selectionTitle = (name, values) => {
    const details = values.filter(value => value && value !== 'Default Title').join(' / ');
    return details ? `${name} · ${details}` : name;
  };
  function createRestock(options) {
    const section = element('section', { class: 'gp-restock', hidden: '', 'aria-label': 'Back in stock notification' });
    section.append(element('h3', { class: 'gp-restock-heading' }, 'Want a heads-up?'));
    const description = element('p', { class: 'gp-restock-description', id: 'GPRestockDescription' });
    const selection = element('p', { class: 'gp-restock-selection' });
    const label = element('label', { for: 'GPRestockEmail', class: 'gp-restock-label' }, 'Email address');
    const email = element('input', {
      type: 'email', id: 'GPRestockEmail', class: 'gp-restock-email', autocomplete: 'email',
      inputmode: 'email', placeholder: 'you@example.com', maxlength: '254',
      'aria-describedby': 'GPRestockDescription', disabled: ''
    });
    const status = element('p', { class: 'gp-restock-status', role: 'status', 'aria-live': 'polite', hidden: '' });
    section.append(description, selection, label, email, status);
    options.append(section);
    email.value = restockEmail;
    restock = { section, description, selection, label, email, status, targets: [], successful: restockSuccessful };
    email.addEventListener('input', () => { email.setCustomValidity(''); clearError(); });
  }
  const restockComplete = () => restock.targets.length > 0 && restock.targets.every(target => restock.successful.has(String(target.id)));
  const restockButtonText = () => busy ? 'Signing you up…' : restockComplete() ? 'Notification requested' : 'Notify me when available';
  function updateRestock(targets, showBeforeSelection = false) {
    if (!restock) return;
    // The same component can be listed more than once in a bundle recipe.
    restock.targets = [...new Map(targets.map(target => [String(target.id), target])).values()];
    const visible = restock.targets.length > 0 || showBeforeSelection;
    // Validate choices before email so an empty dropdown cannot hide the prompt.
    // Cart purchases continue to use the browser's normal form validation.
    form.noValidate = visible;
    restock.section.hidden = !visible;
    restock.email.disabled = !visible || busy || restockComplete();
    restock.email.required = visible && !restockComplete();
    restock.description.textContent = !restock.targets.length && showBeforeSelection ? 'All options are sold out. Choose the option you want, and get an email when it is back in stock.' : restock.targets.length > 1 ? 'Get an email when these selected items are back in stock.' : 'Get an email when your selected option is back in stock.';
    restock.selection.textContent = !restock.targets.length && showBeforeSelection ? 'Select your preferred options above to request an alert.' : restock.targets.map(target => target.title).join('; ');
    restock.label.hidden = restock.email.hidden = visible && restockComplete();
    const saved = restock.targets.filter(target => restock.successful.has(String(target.id)));
    restock.status.hidden = !saved.length;
    restock.status.textContent = restockComplete() ? `You're on the list! We'll email you when your selected ${restock.targets.length > 1 ? 'items are' : 'option is'} back.` : `Notification requested for ${saved.map(target => target.title).join('; ')}.`;
  }
  async function submitRestock() {
    if (!bundle && !validateRestockSelection()) return;
    const state = restock;
    if (!state.targets.length) return;
    const email = state.email.value.trim();
    state.email.value = email;
    if (!state.email.reportValidity()) return;
    const thisRequest = requestId;
    const targets = state.targets.filter(target => !state.successful.has(String(target.id)));
    busy = true;
    clearError();
    if (bundle) updateBundle(); else update();
    try {
      if (!restockCompany) throw new Error('Please use View details to request a restock notification.');
      // Request each actual Shopify variant, including components of Rebuy bundles.
      // Retain successful requests if a later component fails, so retry skips them.
      for (const target of targets) {
        const timeoutController = new AbortController();
        const timeout = setTimeout(() => timeoutController.abort(), 15000);
        let response;
        try {
          response = await fetch(`https://a.klaviyo.com/client/back-in-stock-subscriptions/?company_id=${encodeURIComponent(restockCompany)}`, {
            method: 'POST', credentials: 'omit', signal: timeoutController.signal,
            headers: { 'Content-Type': 'application/json', revision: '2026-07-15' },
            body: JSON.stringify({ data: {
              type: 'back-in-stock-subscription',
              attributes: { profile: { data: { type: 'profile', attributes: { email } } }, channels: ['EMAIL'] },
              relationships: { variant: { data: { type: 'catalog-variant', id: `$shopify:::$default:::${target.id}` } } }
            } })
          });
        } finally { clearTimeout(timeout); }
        // Klaviyo accepts a signup with HTTP 202 and an empty body.
        if (response.status !== 202) {
          let errors = [];
          try { errors = (await response.json()).errors || []; } catch { /* Keep a readable error. */ }
          const invalidEmail = errors.some(error => /email/i.test(`${error.source?.pointer || ''} ${error.detail || ''}`));
          throw new Error(invalidEmail ? 'Please enter a valid email address.' : response.status === 429 ? 'Too many attempts. Please wait a moment and try again.' : 'We could not save your notification request. Please try again or use View details.');
        }
        state.successful.add(String(target.id));
        if (thisRequest !== requestId || restock !== state) break;
      }
      if (thisRequest === requestId && restock === state) announce('Your back in stock notification request has been saved.');
    } catch (error) {
      if (thisRequest === requestId && restock === state) {
        const errorNode = form.querySelector('[data-gp-error]');
        errorNode.textContent = error.name === 'AbortError' || error instanceof TypeError ? 'We could not confirm your notification request. Please try again.' : error.message;
        errorNode.hidden = false;
      }
    } finally {
      busy = false;
      if (thisRequest === requestId && restock === state) { if (bundle) updateBundle(); else update(); }
    }
  }

  function update() {
    if (!form || !product) return;
    form.querySelectorAll('[data-gp-linked-product]').forEach(button => { button.disabled = busy; });
    const variant = currentVariant();
    gallery?.sync(variant);
    form.querySelectorAll('[data-gp-option-field]').forEach(field => {
      if (choices[Number(field.dataset.gpOptionField)]) markMissingOption(field, false);
    });
    form.querySelectorAll('[data-gp-option]').forEach(input => {
      const index = Number(input.dataset.gpOption);
      if (input.tagName === 'SELECT') {
        Array.from(input.options).forEach(option => {
          option.disabled = !!option.value && !possible(index, option.value);
          if (option.value) option.textContent = option.value + (optionSoldOut(index, option.value) ? ' · Sold out' : '');
        });
        input.value = choices[index];
      } else {
        input.disabled = busy || !possible(index, input.value);
        input.checked = choices[index] === input.value;
        const soldOut = optionSoldOut(index, input.value);
        input.parentElement.classList.toggle('gp-choice-sold-out', soldOut);
        input.nextElementSibling.textContent = input.value + (soldOut ? ' · Sold out' : '');
      }
    });
    const planSelect = form.querySelector('[data-gp-kind="plan"]');
    if (planSelect) {
      Array.from(planSelect.options).forEach(option => {
        option.disabled = !!option.value && !!variant && !variant.plans.some(item => String(item.id) === option.value);
      });
      if (variant && plan && !variant.plans.some(item => String(item.id) === plan)) plan = '';
      planSelect.value = plan;
    }
    const limits = quantityLimits();
    quantity = Number.isFinite(quantity) ? Math.max(limits.min, Math.min(limits.max, Math.round(quantity / limits.step) * limits.step)) : limits.min;
    const qty = form.querySelector('#GPQuickAddQuantity');
    qty.min = limits.min;
    qty.step = limits.step;
    qty.value = quantity;
    if (Number.isFinite(limits.max)) qty.max = limits.max; else qty.removeAttribute('max');
    form.querySelector('[data-gp-quantity="-1"]').disabled = busy || quantity <= limits.min;
    form.querySelector('[data-gp-quantity="1"]').disabled = busy || quantity >= limits.max;
    const button = form.querySelector('[type="submit"]');
    const allSoldOut = product.variants.length > 0 && !product.variants.some(item => item.available);
    const soldOut = allSoldOut || (!!variant && !variant.available);
    form.querySelectorAll('[data-gp-purchase-only]').forEach(field => { field.hidden = soldOut; });
    updateRestock(variant && !variant.available ? [{ id: variant.id, title: selectionTitle(product.title, variant.options) }] : [], soldOut);
    const complete = !!variant && (!product.requiresSellingPlan || !!plan) && (!plan || variant.plans.some(item => String(item.id) === plan));
    button.disabled = busy || (soldOut ? restockComplete() : !complete || !variant.available || limits.max < limits.min);
    const price = plan ? variant?.plans.find(item => String(item.id) === plan)?.price : variant?.price;
    button.textContent = soldOut ? restockButtonText() : busy ? 'Adding…' : `${product.preorder ? product.labels.preorder : product.labels.add}${complete && price !== undefined ? ' · ' + money(price * pack * quantity) : ''}`;
    form.querySelectorAll('select, [data-gp-kind="pack"], #GPQuickAddQuantity').forEach(input => { input.disabled = busy || (soldOut && input.dataset.gpKind !== 'option'); });
    if (soldOut) form.querySelectorAll('[data-gp-quantity]').forEach(input => { input.disabled = true; });
  }

  async function refreshCart(result) {
    const drawer = document.querySelector('cart-drawer');
    if (drawer && !result.sections?.['cart-drawer']) {
      try {
        const response = await fetch(`${root}?sections=cart-drawer`, { credentials: 'same-origin' });
        if (response.ok) result.sections = await response.json();
      } catch { /* An added item must not be resubmitted after a render failure. */ }
    }
    emit('update:cart:drawer', result);
    try {
      const response = await fetch(`${root}cart.js`, { credentials: 'same-origin' });
      if (response.ok) {
        const cart = await response.json();
        if (window.wetheme?.updateCartCount) window.wetheme.updateCartCount(cart);
        else document.querySelectorAll('[data-cart-count-indicator]').forEach(node => { node.textContent = cart.item_count; });
      }
    } catch { /* The add succeeded; count can refresh with the next cart action. */ }
    const smartCart = window.Rebuy?.SmartCart;
    if (smartCart?.status === 'ready' && typeof smartCart.show === 'function') {
      // Rebuy maintains a separate cart snapshot. Refresh it after the native add.
      try { window.Rebuy.Cart?.fetchCart?.(); } catch { /* Native cart remains available. */ }
      smartCart.show();
    } else if (drawer && window.eventBus && result.sections?.['cart-drawer']) {
      emit('open:cart:drawer', { scrollToTop: true });
    } else {
      window.location.assign(window.routes?.cart_url || `${root}cart`);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (busy || !form || form.querySelector('[type="submit"]').disabled) return;
    if (!restock.section.hidden) { await submitRestock(); return; }
    const variant = currentVariant();
    const submittedForm = form;
    const submittedTitle = product.title;
    const thisRequest = requestId;
    const item = { id: variant.id, quantity: quantity * pack };
    if (plan) item.selling_plan = Number(plan);
    const payload = { items: [item], sections: 'cart-drawer', sections_url: window.location.pathname + window.location.search };
    busy = true;
    clearError();
    update();
    let result;
    try {
      const response = await fetch(`${root}cart/add.js`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify(payload)
      });
      result = await response.json();
      if (!response.ok || result.status) {
        const error = new Error(result.description || result.message || 'This item could not be added. Please try again.');
        error.status = response.status;
        throw error;
      }
    } catch (error) {
      // Inventory can change between loading options and submitting the cart.
      // Recheck a rejected add before offering a signup; quantity errors alone
      // do not mean the selected variant is sold out.
      if (error.status === 422 && thisRequest === requestId && form === submittedForm) {
        try {
          const url = new URL(productURL, window.location.origin);
          url.searchParams.set('section_id', 'gp-quick-add');
          const response = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
          if (response.ok) {
            const data = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('[data-gp-product]');
            const fresh = data && JSON.parse(data.dataset.gpProduct);
            if (fresh && fresh.id === product?.id && thisRequest === requestId && form === submittedForm) {
              product.variants = fresh.variants;
              product.available = fresh.available;
            }
          }
        } catch { /* Keep the original add error if inventory cannot be checked. */ }
      }
      const failure = error instanceof TypeError ? 'Connection lost. Please check your cart before trying again.' : error.message || 'The item could not be added.';
      if (thisRequest === requestId && form === submittedForm) {
        const messageNode = form.querySelector('[data-gp-error]');
        messageNode.textContent = failure;
        messageNode.hidden = false;
      } else announce(failure);
      busy = false;
      update();
      return;
    }
    busy = false;
    if (thisRequest === requestId) hide(false);
    announce(`${submittedTitle} added to cart.`);
    emit('cart:added', { sectionId: 'gp-quick-add' });
    document.dispatchEvent(new CustomEvent('gp:quick-add:added', { detail: { variantId: item.id, quantity: item.quantity } }));
    // Treat cart rendering separately from adding, so an update failure never
    // invites the shopper to add the same selection a second time.
    try { await refreshCart(result); } catch { window.location.assign(window.routes?.cart_url || `${root}cart`); }
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-gp-quick-add]');
    if (!trigger || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    open(trigger);
  });
  dialog.querySelector('[data-gp-close]').addEventListener('click', () => hide(false));
  dialog.querySelector('[data-gp-minimize]').addEventListener('click', () => hide(true));
  dock.querySelector('[data-gp-resume]').addEventListener('click', present);
  dock.querySelector('[data-gp-dismiss]').addEventListener('click', () => hide(false));
  dialog.addEventListener('cancel', event => { event.preventDefault(); hide(false); });
  const outside = event => {
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };
  dialog.addEventListener('pointerdown', event => { backdropStart = event.target === dialog && outside(event); });
  dialog.addEventListener('click', event => { if (backdropStart && event.target === dialog && outside(event)) hide(false); backdropStart = false; });
})();
