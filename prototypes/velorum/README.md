# Velorum prototype

The original design study: one offline HTML file with made-up balances. The [live app](../../frontend/README.md)
is separate.

```sh
npm ci
npm run build    # writes Velorum.html; needs Python 3
npm test
npx playwright install chromium webkit firefox && npm run test:ui
```

## Credits

The interface adapts components from [Aceternity UI](https://ui.aceternity.com/): [Background Beams](https://ui.aceternity.com/components/background-beams), [Glowing Effect](https://ui.aceternity.com/components/glowing-effect), [Noise Background](https://ui.aceternity.com/components/noise-background), the [noise texture](https://assets.aceternity.com/noise.webp), [Moving Border](https://ui.aceternity.com/components/moving-border), [Animated Modal](https://ui.aceternity.com/components/animated-modal), [Card Hover Effect](https://ui.aceternity.com/components/card-hover-effect) and [Animated Tooltip](https://ui.aceternity.com/components/animated-tooltip).

The background art and compass token were generated for this study. Newsreader and Instrument Sans
ship with their licenses in `art/`.
