/* Uses the store's existing Rebuy recipe and cart method. Never adds a bundle shell. */
(() => {
  const owned = new Set();
  const widgets = () => window.Rebuy?.widgets || [];

  const destroy = record => {
    const widget = widgets().find(
      item => item.element === record.mount
    );

    if (widget?.requestQueueStatus === 'working') {
      setTimeout(() => destroy(record), 150);
      return;
    }

    try {
      widget?.destroy?.();
    } catch {
      /* The detached mount remains inert. */
    }

    record.mount.remove();
    owned.delete(record);
  };

  const cancelled = () =>
    new DOMException('Cancelled', 'AbortError');

  const safeRecipe = (widget, product) => {
    const parts = widget.data?.products;

    return (
      widget.data?.config?.type === 'dynamic_bundle' &&
      parts?.length &&
      parts.every(part =>
        String(part.id) !== String(product.id) &&
        part.selected_variant &&
        part.quantity > 0 &&
        !part.subscription &&
        !part.requires_selling_plan
      ) &&
      typeof widget.View?.vue?.selectVariantByOption === 'function'
    );
  };

  /*
   * Check the exact option combination within this bundle item.
   * Keep all other selected options fixed.
   */
  const disabledOption = (widget, part, option, value) => {
    const variants = Array.isArray(part.variants)
      ? part.variants
      : [];

    const options = Array.isArray(part.options)
      ? part.options
      : [];

    const selected = part.selected_variant;

    if (!selected || !options.length) {
      return true;
    }

    return !variants.some(variant =>
      options.every(other => {
        const key = `option${other.position}`;

        const expected =
          String(other.position) === String(option.position)
            ? value
            : selected[key];

        return variant[key] === expected;
      }) &&
      widget.variantAvailable(variant)
    );
  };

  window.GPQuickAddBundles = {
    async load(product, signal) {
      for (const record of owned) {
        destroy(record);
      }

      const configured = new Set(
        (product.bundleWidgetIds || [])
          .map(String)
          .filter(id => /^\d+$/.test(id))
      );

      // Only use bundle widgets installed on this product's own PDP.
      const url = new URL(
        product.url,
        window.location.origin
      );

      if (url.origin !== window.location.origin) {
        throw new Error('Invalid product URL.');
      }

      const response = await fetch(url, {
        signal,
        credentials: 'same-origin'
      });

      if (!response.ok) {
        throw new Error(
          'Bundle options are available on the product page.'
        );
      }

      const page = new DOMParser().parseFromString(
        await response.text(),
        'text/html'
      );

      const matchingMounts = Array.from(
        page.querySelectorAll(
          '[data-rebuy-id][data-rebuy-shopify-product-ids]'
        )
      ).filter(mount =>
        mount.dataset.rebuyShopifyProductIds
          .split(',')
          .map(id => id.trim())
          .includes(String(product.id))
      );

      const discoveredIds = matchingMounts
        .map(mount => String(mount.dataset.rebuyId || ''))
        .filter(Boolean);

      /*
       * Prefer explicitly configured bundle widget IDs.
       * Otherwise use widgets actually found on this PDP.
       */
      const configuredMatches = discoveredIds.filter(
        id => configured.has(id)
      );

      const ids = [
        ...new Set(
          configuredMatches.length
            ? configuredMatches
            : discoveredIds
        )
      ];

      if (!ids.length) {
        throw new Error(
          'No Rebuy bundle widget was found for this product.'
        );
      }

      const records = [];
      const started = Date.now();
      let initialized = false;

      return new Promise((resolve, reject) => {
        let timer;

        const clean = keep => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);

          records
            .filter(record => record !== keep)
            .forEach(destroy);
        };

        const abort = () => {
          clean();
          reject(cancelled());
        };

        signal?.addEventListener('abort', abort, {
          once: true
        });

        const poll = () => {
          if (signal?.aborted) {
            return abort();
          }

          if (Date.now() - started > 15000) {
            clean();

            reject(new Error(
              'Bundle options are available on the product page.'
            ));

            return;
          }

          if (
            !initialized &&
            typeof window.Rebuy?.init === 'function'
          ) {
            // Do not replace widgets belonging to the PDP or another app.
            const usable = ids.filter(id =>
              !widgets().some(widget =>
                String(widget.id) === id
              )
            );

            if (!usable.length) {
              clean();

              reject(new Error(
                'Bundle options are available on the product page.'
              ));

              return;
            }

            usable.forEach(id => {
              const mount = document.createElement('div');

              mount.className = 'gp-bundle-engine';
              mount.hidden = true;
              mount.inert = true;
              mount.setAttribute('aria-hidden', 'true');
              mount.dataset.rebuyId = id;
              mount.dataset.rebuyShopifyProductIds =
                String(product.id);

              document.body.append(mount);

              const record = { mount, id };

              records.push(record);
              owned.add(record);
            });

            initialized = true;

            try {
              window.Rebuy.init();
            } catch {
              clean();

              reject(new Error(
                'Bundle options are available on the product page.'
              ));

              return;
            }
          }

          for (const record of records) {
            const widget = widgets().find(
              item => item.element === record.mount
            );

            if (
              widget?.status !== 'ready' ||
              !safeRecipe(widget, product)
            ) {
              continue;
            }

            clean(record);

            widget.data.products.forEach(part => {
              part.selected = true;
            });

            // Keep Rebuy's native recipe and cart attribution.
            widget.data.config.redirect = '';

            const api = {
              parts: widget.data.products,

              price: () => widget.subtotal(),

              available: () =>
                api.parts.every(part =>
                  widget.variantAvailable(part.selected_variant)
                ) &&
                !widget.isBundleIncomplete(),

              partAvailable: part =>
                widget.variantAvailable(part.selected_variant),

              image: part =>
                widget.View.vue.itemImage(
                  part,
                  part.selected_variant
                ),

              disabled: (part, option, value) =>
                disabledOption(widget, part, option, value),

              choose(part, option, value) {
                widget.View.vue.selectVariantByOption(
                  part,
                  option.name,
                  value
                );
              },

              release: () => destroy(record),

              add() {
                if (
                  !safeRecipe(widget, product) ||
                  !api.available()
                ) {
                  return Promise.reject(new Error(
                    'Please choose available options for every item.'
                  ));
                }

                return new Promise((done, failed) => {
                  widget.addSelectedProductsToCart(
                    null,
                    items => done({ items }),
                    error => {
                      failed(new Error(
                        error?.description ||
                        'The bundle could not be added. Please check your cart before trying again.'
                      ));
                    }
                  );
                });
              }
            };

            resolve(api);
            return;
          }

          timer = setTimeout(poll, 100);
        };

        poll();
      });
    }
  };
})(); 