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
| 2026-12-01 | `081e6c5c4` | 1.0.1 | `export-hbc` | android | production | 15.30 MB (16,036,541 B) | 26 files / 22.2 KB | 15.32 MB (16,061,078 B) |

Archive and installed measurements are not recorded yet — see the next levers.

## Largest verified contributors (2026-12-01, `export-js`)

Ranked by source-map attribution of the minified JS bundle. Sizes are attributed uncompressed bytes, so they overstate shipped weight but rank contributors correctly.

| Contributor | Attributed size | Status |
| --- | --- | --- |
| `public/canvaskit.wasm` (exported verbatim) | 6.77 MB | **Unreferenced** — removed 2026-12-01, see bounded reductions |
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
| 2026-12-01 | Deleted `public/canvaskit.wasm` (7,094,511 B, unreferenced; no `wasm` reference in `src/`, no Skia/CanvasKit dependency, added accidentally in `091bc2045`) | `export-hbc` android production | 23,151,190 B (22.08 MB) | 16,061,078 B (15.32 MB) | **−7,090,112 B (−6.76 MB, −30.6%)** |

The JS bundle moved 16,033,929 B → 16,036,541 B (+2,612 B). That is Hermes bytecode build noise, not a regression: removing a public asset cannot change app code, and it was reproduced on a clean re-export.

Archive impact is smaller than the raw file. Android deflates assets in the APK, and the file compresses 7,094,511 B → 2,841,139 B (2.71 MB), so expect roughly a 2.7 MB download reduction rather than 6.8 MB. Record the real number from the next `aab`/`apk` build.

## Next levers

1. **Audit Sentry integrations.** Confirm `Sentry.init` does not need `@sentry/replay`, `@sentry/feedback` or the full conventions table, and import narrowly where it does.
2. **Record the first archive measurement.** `aab`/`apk` is what users download; the JS-export baseline cannot substitute for it. It is also the only way to verify the canvaskit removal's real download delta.
3. **Keep `public/` free of large unreferenced files.** Anything in `public/` is copied into every export without tree-shaking, so it ships on native too.

## Guardrails

- Keep required fonts, native features and offline behaviour intact. Size work must not strip assets the app loads at runtime.
- Do not compare across variants, ABIs, platforms or measurement types.
- Every reduction needs a before/after pair from the same configuration.
