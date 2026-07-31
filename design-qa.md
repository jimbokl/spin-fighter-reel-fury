# Design QA — Spin Fighter 2.1

## Evidence

- Source visual truth: `/Users/dmitrij/Downloads/Снимок экрана 2026—07—31 в 10.29.44 AM.png`
- Final implementation screenshot: `/Users/dmitrij/.codex/visualizations/2026/07/30/019fb44f-9926-7613-af2a-e4140bd12192/release-2.1-qa/15-final-battle-390x844.png`
- Full-view comparison: `/Users/dmitrij/.codex/visualizations/2026/07/30/019fb44f-9926-7613-af2a-e4140bd12192/release-2.1-qa/16-final-source-vs-implementation.png`
- Focused top comparison: `/Users/dmitrij/.codex/visualizations/2026/07/30/019fb44f-9926-7613-af2a-e4140bd12192/release-2.1-qa/17-final-top-comparison.png`
- Focused bottom comparison: `/Users/dmitrij/.codex/visualizations/2026/07/30/019fb44f-9926-7613-af2a-e4140bd12192/release-2.1-qa/18-final-bottom-comparison.png`
- Post-fight AdCombo placement: `/Users/dmitrij/.codex/visualizations/2026/07/30/019fb44f-9926-7613-af2a-e4140bd12192/release-2.1-qa/13-win-loot-offer-390x844.png`

## Normalization

- Source pixels: 944 × 2048; normalized to 390 × 844 for the comparison.
- Implementation pixels and CSS viewport: 390 × 844 at deviceScaleFactor 1.
- State: battle 1, round 1, prepare phase, portrait.
- The source includes Telegram-owned status/header chrome. The implementation capture contains only app-owned content; in standard Telegram mode that chrome sits outside the WebView instead of over the fighter panels.
- Enemy values, player display name, and reel outcomes are dynamic product data, not fidelity targets.

## Findings

No actionable P0/P1/P2 visual differences remain for the requested change.

- Typography: the existing Segoe/system stack, weights, letter spacing, truncation, and hierarchy are preserved. Fighter names remain readable without Telegram controls covering them.
- Spacing and layout: the app fits 390 × 844 with no document overflow. The header starts at the app viewport edge and both control rows finish inside the viewport. Result content also fits at this size.
- Colors and tokens: the casino palette, gold CTAs, semantic HP/Guard colors, borders, and elevation remain consistent with the source.
- Image quality: all 32 existing WebP game assets remain in use. The offer uses the real AdCombo Congelum material referenced by the official AdCombo article; no placeholder product art was introduced.
- Copy: the offer is explicitly labelled `ДЕМО · РЕКЛАМА · ADCOMBO · ES`, makes no payout claim, and says that availability, GEO, and traffic source must be confirmed.

## Comparison History

1. Initial source — P1: Telegram fullscreen controls covered both fighter names. P1: the lower navigation sat against/under system chrome.
2. Fix — removed automatic `requestFullscreen`, `lockOrientation`, `exitFullscreen`, and `unlockOrientation`; retained only standard-window `expand()`.
3. Fix — body height now follows the live Telegram viewport and `#stage` applies Telegram content-safe-area plus iOS safe-area fallbacks on all four sides.
4. Post-fix evidence — the top comparison shows unobstructed fighter panels; the bottom comparison shows complete stance, spin, reel, nudge, hold, and resolve controls.
5. Interaction QA — first-run guide opened and closed; a full battle completed; win/loss/draw result states rendered; loot salvage enabled the next fight; the AdCombo CTA navigated to offer 39629 with the configured UTM parameters.

## Browser Checks

- Primary interactions tested in the Codex in-app browser: start, guide, 25 total combat rounds across multiple runs, resolve, win/loss/draw, loot salvage, offer view, and offer CTA.
- Console warnings/errors: none.
- Build verification: source contract, production build, relative GitHub Pages paths, manifest, and all 32 WebP assets passed.

## Follow-up Polish

- P3: confirm one final screenshot in the native Telegram iOS client after GitHub Pages cache refresh; app-owned layout and Telegram API behavior are already covered, but the host header itself is not rendered by the local browser.

final result: passed
