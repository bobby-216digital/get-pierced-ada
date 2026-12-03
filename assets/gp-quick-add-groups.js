/* Reads FD Product Groups' rendered PDP choices; never executes app scripts. */
(() => {
  const cache = new Map();
  const productId = value => String(value || '').split('/').pop();
  const productURL = (value, base) => {
    try {
      const url = new URL(value, base);
      if (url.origin !== window.location.origin || !/\/products\/[^/]+\/?$/.test(url.pathname)) return null;
      url.search = ''; url.hash = '';
      return url.href;
    } catch { return null; }
  };
  function parse(page, url, product) {
    const groups = new Map();
    page.querySelectorAll('.fd-product-groups-app-block--product-group .pg-products-container[data-props]').forEach(container => {
      try {
        const props = JSON.parse(container.dataset.props);
        const group = props.productGroup;
        if (!group || group.status !== 'ACTIVE' || productId(props.shopifyProductId) !== String(product.id)) return;
        const products = new Map((group.products || []).map(item => [item.shopifyProduct?.handle, item]));
        const items = new Map();
        // Reuse the links FD renders, including its publication and visibility rules.
        container.querySelectorAll('a.pg-product[href]').forEach(link => {
          if (link.closest('[hidden], [aria-hidden="true"]')) return;
          const href = productURL(link.getAttribute('href'), url);
          if (!href) return;
          const handle = decodeURIComponent(new URL(href).pathname.split('/').filter(Boolean).pop());
          const item = products.get(handle);
          const source = item?.shopifyProduct;
          if (!source || source.status !== 'ACTIVE') return;
          const image = link.querySelector('img')?.getAttribute('src') || source.featuredImage?.url;
          let imageURL = '';
          if (image) {
            const parsed = new URL(image, url);
            if (/^https?:$/.test(parsed.protocol)) imageURL = parsed.href;
          }
          items.set(href, {
            id: productId(item.shopifyProductId || source.id), url: href,
            label: item.groupTypeValue || (item.selectedOptions || []).map(option => option.value).filter(Boolean).join(' / ') || source.title,
            image: imageURL, soldOut: source.outOfStock === true
          });
        });
        if (items.size > 1 && [...items.values()].some(item => item.id === String(product.id))) {
          groups.set(group.id, { id: group.id, name: group.typeName || 'More options', items: [...items.values()] });
        }
      } catch { /* An unsupported group must not affect the product's purchase form. */ }
    });
    return [...groups.values()];
  }
  window.GPQuickAddGroups = {
    async load(product, href, signal) {
      const url = productURL(href, window.location.href);
      if (!url) return [];
      const key = `${product.id}:${url}`;
      if (cache.has(key)) return cache.get(key);
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      const timeout = setTimeout(abort, 12000);
      try {
        const response = await fetch(url, { signal: controller.signal, credentials: 'same-origin' });
        if (!response.ok) throw new Error('Linked product choices could not be loaded.');
        const page = document.createElement('template');
        page.innerHTML = await response.text();
        const groups = parse(page.content, url, product);
        cache.set(key, groups);
        return groups;
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
      }
    }
  };
})();
