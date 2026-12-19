# Retailer integrations

Every retailer integration lives in `app/renderer/retailers.js` as a plain description in the `RETAILERS` list. There is no per-retailer code, so one integration can be added, changed or switched off without touching the others. One page-side reader, `readRetailer(spec, generic)`, understands every description and runs inside the task's page.

## How a reading works

1. `retailerFor(url, hint)` picks the integration by host (`hosts`, exact host or a subdomain of it), or by what the page said about itself on its last load (`hint`, for example `'shopify'`), or falls back to `GENERIC`.
2. `ui.js` (`readProd`) runs `readRetailer` in the page with that description and the generic reader (`MSM.readProduct` in `lib.js`: JSON-LD, meta tags, then the visible page).
3. The description's sources are tried in order: `shopify`, `state`, `sel`. Each fills only the fields that are still empty. Fields the integration supplied are listed in `got`.
4. Anything still empty is filled by the generic reader.
5. `health(spec, reading)` says `ok` (the integration supplied price or stock), `fallback` (it supplied neither, so the generic reader did the work: the site's layout has probably changed) or `none`. The app shows this in Analytics and Settings → Retailers, and notifies once per session when an integration falls back.

A reading is `{ name, price, currency, avail: 'in' | 'out' | '', sizes: [{ v, in, sku, price }], sku, src, got, retailer, hint, confidence, issues }`. `confidence` is `high`, `medium`, `low` or empty; `issues` records disagreements between the retailer source and the generic reader, or embedded product data that could not be matched to the page. Stock, price, size and SKU changes go through the same alert rules as every other task (`MSM.productAlerts`), so a new integration gets restock and price notifications for free. When a task specifies a variant, those rules judge stock and price by that variant when the reading lists it.

## Description fields

| Field | Meaning |
|---|---|
| `id`, `name` | Unique id and the name shown to users. |
| `hosts` | Hostnames without `www.`. Subdomains match; look-alike domains don't. |
| `detect` | Matches by page hint instead of host (only `'shopify'` today). |
| `minEvery` | Minimum seconds between checks for any task on this site. Users can raise it, not lower it below this. |
| `strict` | Marks a site that blocks people who open many sessions. |
| `sessions` | The site's own limit on sessions per shopper (Pokémon Center: 2). The app never blocks tasks for it; it warns when more of the site's tasks are running at once, and shows it under Settings → Retailers and in the New task form. |
| `shopify: true` | Read `<product path>.js`, Shopify's documented public product JSON (title, variants with `available`, `sku`, `price` in cents). |
| `state: { script, paths }` | A JSON blob the page embeds, found with the CSS selector `script` (for example `#__NEXT_DATA__`). `paths` maps fields (`name`, `price`, `currency`, `avail`, `sku`) to dotted paths in it. A path `'*:name,price'` collects objects that have all those keys and scores them against the page identity (SKU/id in the address, heading and title), because embedded state often contains recommendations too. If several objects are plausible and none matches the page, that source is skipped and the reading is marked low-confidence. |
| `sel: { name, price, sku, buy, buyAttr, soldOut }` | CSS selectors on the visible page. `buy` is the add-to-cart button: present and enabled means in stock. `buyAttr: [attribute, value]` must also match (Best Buy's `data-button-state="ADD_TO_CART"`). A visible `soldOut` element means out of stock. |

## Adding or fixing an integration

1. Open the product page in a normal browser and look for, in order of reliability: a public product JSON endpoint, an embedded JSON blob (`__NEXT_DATA__`, `__PRELOADED_STATE__`), stable `data-test` / `data-testid` attributes, then class names.
2. Add or edit the description in `RETAILERS`. Keep `minEvery` gentle (30 seconds or more for large retailers).
3. Add a simulated page to `app/test/retail-sim.js` that copies the structure (not the content) of the real page, and its host to `HOSTS`.
4. Add assertions to `app/test/retailers.test.js` (name, price, SKU, stock, and a restock).
5. Run `cd app && npm test`.
6. Push. Integrations are part of the live screen, so users get them on their next restart.


## Status of the built-in integrations

All were written from each site's known page structure and tested against the simulated pages in `app/test/retail-sim.js`. None could be tested against the live sites from the build environment, so the first real-world readings are the real test: watch Analytics → Retailer integrations after first use.

| Integration | Source |
|---|---|
| Pokémon Center | `__NEXT_DATA__` (object search for name and price), then page selectors. Strict site: 2 tasks, 60 s minimum. |
| Target | `data-test` attributes (`product-title`, `product-price`, `shippingButton`, `soldOutBlock`). |
| Walmart | `__NEXT_DATA__` → `props.pageProps.initialData.data.product` (`priceInfo.currentPrice.price`, `availabilityStatus`, `usItemId`). |
| Best Buy | `.sku-value`, `.priceView-customer-price`, `.add-to-cart-button[data-button-state]`. |
| GameStop | `.product-name`, `.actual-price`, `[data-pid]`, `.add-to-cart`. |
| Shopify stores | `/products/<handle>.js`, detected from `window.Shopify` or Shopify's CDN on the page. |
| Generic | JSON-LD Product/ProductGroup, meta tags, microdata, then visible price, size menus and sold-out text. |
