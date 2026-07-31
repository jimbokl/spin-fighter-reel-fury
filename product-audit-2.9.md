# Spin Fighter v2.9 — performance product audit

Date: 2026-07-31

Scope: Telegram mobile thermal behavior, reel interaction, restored reward flow, and reusable Mini App harness.

Browsers: Codex in-app browser only; external Chrome was not touched.

## Outcome

Health: **green for release**. No P0/P1 functional or visual regressions were found in the audited route. The v2.9 change is intentionally bounded: it reduces work inside the hottest reel-rendering path and strengthens the starter harness without changing combat RNG, balance, loot, campaign checkpoints, or the visible design.

## Audited journey

1. **Restore a settled win — healthy.** The start screen exposes the saved fight, route `1/6`, credited reward, and one primary action `ЗАБРАТЬ ТРОФЕЙ`. No duplicate reward was observed.
2. **Choose loot — healthy.** The result screen keeps the trophy decision ahead of healing, progression, and the demo offer. Equipping `Кинетическая гарда` updates the loadout and enables `БОЙ 2/6`.
3. **Enter fight 2 — healthy.** Carried HP/guard/ULT and the equipped trophy remain visible. The standard Telegram-sized layout keeps the main SPIN action and controls inside the viewport.
4. **Run SPIN and reach correction — healthy.** The phase advances to `Коррекция`, the primary slot becomes `РАЗРЕШИТЬ`, and the forecast remains readable.
5. **Compact 320×568 — healthy.** All combat controls remain visible; the forecast collapses secondary matchup rows while preserving the actionable warning. Existing intentional fighter-name truncation remains unchanged.
6. **Background/offscreen contract — healthy by deterministic harness.** The starter now gates video/canvas/animation resources by both Telegram/page lifecycle and `IntersectionObserver`, and disconnects observers on cleanup.

## Performance evidence

- The earlier v2.5 mobile trace recorded 1,888 mutation records during the active spin, including 1,828 attribute mutations. This identified reel metadata writes as the highest-confidence remaining hot path.
- `scripts/verify-reel-dom.mjs` executes the production `ReelView` in a fake DOM and verifies:
  - build: 10 class writes and one role write;
  - first five-cell render: 5 class writes, 5 image `src` writes, one accessible label;
  - adjacent center: only 2 changed classes, 3 changed image sources, one label;
  - repeated center: zero metadata writes;
  - every lite render: zero hidden-cell `title` rewrites.
- Full `npm run verify` passed: source, result intelligence, profile/product flow, checkpoint lifecycle, audio lifecycle, reel DOM, modern/legacy build, distribution budgets, 10,800 exact-runtime balance fights, 4,800 campaign runs, and generated-harness smoke.
- Build ceilings remain within budget: 596,243 B modern and 715,664 B legacy cold paths.

Evidence limit: these checks prove reduced DOM work and preserved behavior. They do not claim a measured phone-temperature delta; a controlled 10-minute real-device soak is still required for a thermal number.

## Harness changes grounded in official guidance

- Telegram Android `LOW/AVERAGE/HIGH`, `activated/deactivated`, stable viewport, and content safe area remain first-class inputs.
- WebKit's recommendation to stop continuously animating invisible content is implemented as `registerViewportResource()`.
- Modern and legacy initial request paths are budgeted separately because one client downloads one path, not their combined total.
- Literal images require explicit dimensions, alt text, `loading`, and `decoding`; lazy plus high fetch priority is rejected. Audio/video require conservative preload.
- Mixed-content and loopback production asset references are rejected.

## Screenshots

Before, v2.8 fight 2 at 390×844:

![v2.8 fight 2](release-evidence/v2.9/before-v28-fight2-390x844.png)

After, v2.9 restored reward at 390×844:

![v2.9 restored reward](release-evidence/v2.9/after-v29-resume-390x844.jpg)

After, v2.9 fight 2 at 390×844:

![v2.9 fight 2](release-evidence/v2.9/after-v29-fight2-390x844.jpg)

After, v2.9 correction at 320×568:

![v2.9 compact correction](release-evidence/v2.9/after-v29-correction-320x568.jpg)

## Findings

- **P0:** none.
- **P1:** none remaining in the audited scope.
- **P2:** real-device temperature and battery delta are not yet quantified; desktop/WebView simulation cannot replace a controlled device soak.
- **P3:** compact fighter names remain truncated, but portrait, bars, route, phase, forecast, and primary action preserve identification and task completion.

## Exact next action

Run one controlled 10-minute Telegram Android soak on the same phone and scenario, comparing v2.8 versus v2.9 battery percentage and peak surface temperature.
