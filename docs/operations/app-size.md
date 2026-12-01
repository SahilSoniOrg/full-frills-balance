# App size: baseline and measurement history

Tracks release app size for [FUL-86](https://linear.app/full-frills-balance/issue/FUL-86/track-release-app-size-and-reduce-measured-unused-weight).

Bundle size, APK/AAB size and installed size are **different measurements**. Never compare one against another. Every row below records its measurement type, variant, platform and commit.

## Measurement types

| Type | What it covers | How it is produced |
| --- | --- | --- |
| `export-hbc` | Hermes bytecode JS bundle + exported assets | `bun run size:export` |
| `export-js` | Minified JS bundle + exported assets (source maps on) | `bun run size:analyze` |
| `aab` / `apk` | Signed archive from a release build | `eas build` / `./gradlew bundleRelease` |
| `installed` | On-device footprint | Manual, per device and OS version |

`export-*` is the reproducible half: it needs no signing or device, so it is the baseline used for before/after comparisons of JS and asset changes. Archive and installed sizes move with native dependencies, ABI splits and platform packaging, which `export-*` does not see.

## Reproduce the baseline

```bash
bun run size:export   # production variant, Android, default ABI-independent export
bun run size:report   # prints the markdown report below
```

Requirements: same variant (`APP_VARIANT=production`), same platform, same exporter version, clean checkout at a recorded commit. Run `bun run size:report --top 20` for a longer asset list.

`size:report` reads either a `.hbc` or a `.js` bundle, so it works for chunked Hermes exports while `chunkIds: 'native'` keeps them byte-comparable.

## Baseline history

| Date | Commit | Version | Type | Platform | Variant | JS bundle | Assets | Export total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-01 | `be79a2900` | 1.0.1 | `export-hbc` | android | production | 15.29 MB (16,033,929 B) | 26 files / 22.2 KB | 22.08 MB |
| 2026-12-01 | `be79a2900` | 1.0.1 | `export-js` | android | production | 10.23 MB min / 2.70 MB gzip | 26 files / 22.2 KB | 17.02 MB |

Archive and installed measurements are not recorded yet — see the next levers.

## Largest verified contributors (2026-12-01, `export-js`)

Ranked by source-map attribution of the minified JS bundle. Sizes are attributed uncompressed bytes, so they overstate shipped weight but rank contributors correctly.

| Contributor | Attributed size | Status |
| --- | --- | --- |
| `public/canvaskit.wasm` (exported verbatim) | 6.77 MB | **Unreferenced** — no `wasm` reference in `src/`; added 2026-02-03 in `091bc2045` |
| `@sentry/conventions` `attributes.mjs` | 341 KB | Semantic-convention tables; audit import |
| `@sentry/replay` | 124 KB | Web replay; native app has no replay surface |
| `@sentry/feedback` | 48 KB | Feedback widget; not exposed in the app |
| `@sentry/core` (`index` + `browser`) | 107 KB | Expected |
| React Fabric renderer | 130 KB | Expected |
| `posthog-react-native` + `@posthog/core` | 104 KB | Expected |
| `expo/virtual/streams.js` | 61 KB | Expected |
| `react-native-quick-crypto` `subtle.ts` | 57 KB | Expected (crypto) |
| `d3-shape` | 28 KB | Chart geometry; confirm both chart surfaces use it |
| `framer-motion`, `rxjs`, `underscore` | 21 / 20 / 19 KB | Transitive; not direct dependencies |

## Bounded reductions

Record one row per change, measured with the same configuration immediately before and after.

| Date | Change | Measurement | Before | After | Delta |
| --- | --- | --- | --- | --- | --- |
| — | — | — | — | — | — |

## Next levers

1. **Delete `public/canvaskit.wasm` (6.77 MB).** No reference in `src/`, no Skia/CanvasKit dependency, and it is copied into every export. Verify no runtime fetch by URL, then remove.
2. **Audit Sentry integrations.** Confirm `Sentry.init` does not need `@sentry/replay`, `@sentry/feedback` or the full conventions table, and import narrowly where it does.
3. **Record the first archive measurement.** `aab`/`apk` is what users download; the JS-export baseline cannot substitute for it.

## Guardrails

- Keep required fonts, native features and offline behaviour intact. Size work must not strip assets the app loads at runtime.
- Do not compare across variants, ABIs, platforms or measurement types.
- Every reduction needs a before/after pair from the same configuration.
