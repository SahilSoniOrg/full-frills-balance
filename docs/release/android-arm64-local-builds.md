# Local Android Builds on Linux ARM64 (`aarch64`)

This guide documents the **opt-in** native `linux/arm64` build helper. Default
Gradle, EAS, CI, macOS, Windows, and Linux `x86_64` builds are unaffected.

## Usage

```bash
# Preview APK (default, arm64-v8a only)
bun run android:build:arm64 preview

# Build and upload straight to Telegram Saved Messages via tdl
bun run android:build:arm64 preview -- --send-tg
```

Also supports `release` and `debug`:

```bash
bash scripts/android-build-arm64.sh release
bash scripts/android-build-arm64.sh debug
```

## Expected Host Tool Layout

All native host tools live outside the repository under
`${ANDROID_ARM64_TOOLS_DIR:-$HOME/android-arm64-tools}`:

| Component | Default path | Source |
| --- | --- | --- |
| NDK `r27c` (`27.2.12479018`) | `~/android-arm64-tools/ndk-r27c` | `HomuHomu833/android-ndk-custom` (`android-ndk-r27c-aarch64-linux-gnu.tar.xz`) |
| `build-tools/37.0.0` (`aapt2`, `zipalign`, `aidl`, `aapt`, `dexdump`, `split-select`) | `~/android-arm64-tools/sdk-tools-37/build-tools/` | `lzhiyong/android-sdk-tools` (`android-sdk-tools-static-aarch64.zip`) |
| `hermesc` | `~/android-arm64-tools/hermes/build/bin/hermesc` | Built from source at the tag in `node_modules/react-native/sdks/.hermesv1version` |
| `cmake` `3.22.1` & `ninja` `1.10.1` | `/usr/bin/cmake`, `/usr/bin/ninja` | Ubuntu system packages, symlinked into `~/Android/Sdk/cmake/3.22.1/bin/` |

The helper passes `scripts/gradle/native-arm64.init.gradle` via `-I` and
`-Pandroid.aapt2FromMavenOverride=<native aapt2>` so Gradle does not download or
run `x86_64` host tools. It also checks `file -L` on the core binaries and
verifies `hermes`'s checked-out git tag matches React Native's
`.hermesv1version`.

## Rebuilding `hermesc` After a React Native Upgrade

The script will stop with a mismatch error when React Native updates Hermes.
To rebuild `hermesc` natively:

```bash
TAG=$(tr -d '[:space:]' < node_modules/react-native/sdks/.hermesv1version)
git -C ~/android-arm64-tools/hermes fetch --depth 1 origin "refs/tags/$TAG:refs/tags/$TAG"
git -C ~/android-arm64-tools/hermes checkout "$TAG"
rm -rf ~/android-arm64-tools/hermes/build
cmake -S ~/android-arm64-tools/hermes -B ~/android-arm64-tools/hermes/build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build ~/android-arm64-tools/hermes/build --target hermesc -j"$(nproc)"
```

Requires `libicu-dev` and `zlib1g-dev`.

## Uploading to Telegram Saved Messages

`--send-tg` expects `tdl` on `PATH` or at `~/.local/bin/tdl` (override with
`TDL_BIN`). Leave chat unset so `tdl` uploads to Saved Messages. Log in once
interactively with `tdl login -T code` (or `-T qr`).

## Related Repo Patch

`patches/@nozbe%2Fwatermelondb@0.28.1-0.patch` makes `native/android-jsi`
honor `-PreactNativeArchitectures`, preventing unwanted `armeabi-v7a`, `x86`,
and `x86_64` target builds on all hosts.
