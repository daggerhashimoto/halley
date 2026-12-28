# Velorum

A dark celestial prototype of Elastic’s Stellar vault. The demo runs in one HTML file with embedded art, scripts and fonts. Open `Velorum.html` directly in a browser after building.

Everything here is local to the current tab. The example balances, prices and receipts are illustrative. No wallet, account or network connection is required to use it. No transactions go to Stellar. Reload or choose **Reset demo** to restore the initial state.

## Try it

1. Focus a reserve row or hover it. Follow that asset’s path to the gold coin. Switch to **Redeem** to reverse the flow.
2. Mint 100 eUSD and confirm. Open **Activity** to see the receipt again. Select **Wrap** and use the swap button to switch directions.
3. Open Apple in the reserve and choose **Simulate a price change**. From the starting wallet, a 20% fall at 12% weight takes the reserve from $12,500 to $12,200. Apply the rebase to see the liquid token count change while the wrapped share count stays fixed.
4. In **Risk split**, try a 40% decline. The separate $150 example ends at $90. xBASKET absorbs the first $50 loss and sUSD absorbs the remaining $10. This example assumes a fixed $100 senior claim and excludes epoch accrual.

Use arrow keys, Home or End to change trade tabs. Enter opens a valid quote for review. Escape closes the current dialog or returns from review. The sky is decorative and ignores input. The interface respects the system’s reduced motion preference.

## Build

Use Node.js, npm and Python 3. In the project directory, run

```sh
npm ci
npm run build
npm test
```

The build creates `Velorum.html`. The test suite exercises balances, receipt history, each asset’s price scenarios and the risk illustration. This preview uses JavaScript numbers for the model. A production integration would need contract arithmetic and real wallet reads.

## Browser checks

Install the browsers once, then run the checks with network access disabled inside each test page.

```sh
npx playwright install chromium webkit firefox
npm run test:ui
npm run test:ui -- webkit
npm run test:ui -- firefox
```

Run `node shots.cjs 1440x900 1366x768 390x844 320x640` to capture reduced motion layouts. Use `node inspect.cjs` for the active trade path, wallet, empty state, receipt and risk chart. `node states.cjs 1366 390` captures each step. These scripts write to `qa/`.

## Project map

- `app.jsx` manages navigation and local state. `vault.js` contains the model.
- `trade.jsx`, `reserve.jsx`, `labs.jsx` and `sheets.jsx` implement the views.
- `marks.jsx` contains the wordmark emblem, icons and token controls.
- `components/ui/sky.jsx` and `components/ui/constellation.jsx` draw the stars, galactic orbits and trade paths. The distant sky stays still. The four projected star belts move independently.
- `styles/` loads in filename order. `build.py` bundles the files with esbuild, embeds the WebP and WOFF2 assets, and appends license notices.

## Credits

The galactic panorama, deep-space background and enamel compass token were generated for this study. The brand, dial, star paths and linework are drawn in SVG. Newsreader and Instrument Sans are self-hosted with their license files in `art/`. Company and asset marks identify the simulated reserve constituents.

The interface adapts components from [Aceternity UI](https://ui.aceternity.com/), including [Background Beams](https://ui.aceternity.com/components/background-beams), [Glowing Effect](https://ui.aceternity.com/components/glowing-effect), [Noise Background](https://ui.aceternity.com/components/noise-background), the [noise texture](https://assets.aceternity.com/noise.webp), [Moving Border](https://ui.aceternity.com/components/moving-border), [Animated Modal](https://ui.aceternity.com/components/animated-modal), [Card Hover Effect](https://ui.aceternity.com/components/card-hover-effect) and [Animated Tooltip](https://ui.aceternity.com/components/animated-tooltip). The trade tabs, stateful buttons, shooting stars and receipt typography use related Aceternity motion patterns.
