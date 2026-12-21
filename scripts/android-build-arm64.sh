#!/usr/bin/env bash
# Opt-in native linux/arm64 (aarch64) local Android build helper.
# Uses zero x86 host tools, zero x86 target ABIs, and zero QEMU emulation.
# Does not alter default Gradle, EAS, CI, macOS, or x86_64 builds.
#
# Usage:
#   bash scripts/android-build-arm64.sh [preview|release|debug] [--send-tg]
#
# Environment overrides:
#   ANDROID_ARM64_TOOLS_DIR  Base directory for native tools (default: $HOME/android-arm64-tools)
#   NATIVE_NDK_DIR           Override NDK directory (default: $ANDROID_ARM64_TOOLS_DIR/ndk-r27c)
#   NATIVE_AAPT2_PATH        Override aapt2 binary (default: $ANDROID_ARM64_TOOLS_DIR/sdk-tools-37/build-tools/aapt2)
#   NATIVE_HERMESC_PATH      Override hermesc binary (default: $ANDROID_ARM64_TOOLS_DIR/hermes/build/bin/hermesc)
#   ANDROID_ABIS             Target ABIs (default: arm64-v8a)
#   TDL_BIN                  Path to tdl binary for --send-tg

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

VARIANT="preview"
SEND_TG=0

for arg in "$@"; do
  case "$arg" in
    preview|release|debug)
      VARIANT="$arg"
      ;;
    --send-tg)
      SEND_TG=1
      ;;
    -h|--help)
      sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg (expected preview|release|debug or --send-tg)" >&2
      exit 2
      ;;
  esac
done

if [[ "$(uname -s)" != "Linux" || "$(uname -m)" != "aarch64" ]]; then
  echo "This helper is only for native linux/arm64 (aarch64) hosts (got $(uname -s)/$(uname -m))." >&2
  exit 1
fi

if [[ -z "${JAVA_HOME:-}" && -d /usr/lib/jvm/java-21-openjdk-arm64 ]]; then
  export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-arm64
fi

# shellcheck source=scripts/android-env.sh
source "$SCRIPT_DIR/android-env.sh"

TOOLS_DIR="${ANDROID_ARM64_TOOLS_DIR:-$HOME/android-arm64-tools}"
NATIVE_NDK_DIR="${NATIVE_NDK_DIR:-$TOOLS_DIR/ndk-r27c}"
NATIVE_AAPT2_PATH="${NATIVE_AAPT2_PATH:-$TOOLS_DIR/sdk-tools-37/build-tools/aapt2}"
NATIVE_HERMESC_PATH="${NATIVE_HERMESC_PATH:-$TOOLS_DIR/hermes/build/bin/hermesc}"
HERMES_SRC_DIR="$(cd "$(dirname "$NATIVE_HERMESC_PATH")/../.." && pwd)"
ANDROID_ABIS="${ANDROID_ABIS:-arm64-v8a}"

if [[ ! -f "$NATIVE_NDK_DIR/source.properties" ]]; then
  echo "Missing native NDK at $NATIVE_NDK_DIR (see docs/release/android-arm64-local-builds.md)." >&2
  exit 1
fi
NATIVE_NDK_VERSION="${NATIVE_NDK_VERSION:-$(awk -F= '/^Pkg\.Revision/{gsub(/[[:space:]]/,"",$2); print $2}' "$NATIVE_NDK_DIR/source.properties")}"
if [[ -z "$NATIVE_NDK_VERSION" ]]; then
  echo "Could not determine Pkg.Revision from $NATIVE_NDK_DIR/source.properties" >&2
  exit 1
fi

if [[ ! -x "$NATIVE_AAPT2_PATH" ]]; then
  echo "Missing executable native aapt2 at $NATIVE_AAPT2_PATH (see docs/release/android-arm64-local-builds.md)." >&2
  exit 1
fi
if [[ ! -x "$NATIVE_HERMESC_PATH" ]]; then
  echo "Missing executable native hermesc at $NATIVE_HERMESC_PATH (see docs/release/android-arm64-local-builds.md)." >&2
  exit 1
fi

# Guard against stale x86_64 binaries sneaking in.
if command -v file >/dev/null 2>&1; then
  for bin in \
    "$NATIVE_NDK_DIR/toolchains/llvm/prebuilt/linux-arm64/bin/clang" \
    "$NATIVE_AAPT2_PATH" \
    "$NATIVE_HERMESC_PATH" \
    "${ANDROID_HOME}/cmake/3.22.1/bin/cmake" \
    "${ANDROID_HOME}/cmake/3.22.1/bin/ninja"; do
    if [[ -e "$bin" ]] && ! file -L "$bin" | grep -qi "aarch64"; then
      echo "Expected native aarch64 binary at $bin, got: $(file -L "$bin")" >&2
      exit 1
    fi
  done
fi

# Ensure Gradle finds the native NDK under ANDROID_HOME/ndk/<revision>.
if [[ ! -e "$ANDROID_HOME/ndk/$NATIVE_NDK_VERSION" ]]; then
  mkdir -p "$ANDROID_HOME/ndk"
  ln -sfn "$NATIVE_NDK_DIR" "$ANDROID_HOME/ndk/$NATIVE_NDK_VERSION"
fi

# Ensure compiled hermesc matches the Hermes version pinned by React Native.
RN_HERMES_TAG_FILE="$PROJECT_ROOT/node_modules/react-native/sdks/.hermesv1version"
if [[ -f "$RN_HERMES_TAG_FILE" && -d "$HERMES_SRC_DIR/.git" ]]; then
  EXPECTED_HERMES_TAG="$(tr -d '[:space:]' < "$RN_HERMES_TAG_FILE")"
  ACTUAL_HERMES_TAG="$(git -C "$HERMES_SRC_DIR" describe --tags --exact-match 2>/dev/null || true)"
  if [[ -n "$EXPECTED_HERMES_TAG" && "$ACTUAL_HERMES_TAG" != "$EXPECTED_HERMES_TAG" ]]; then
    echo "Native hermesc tag mismatch: built '${ACTUAL_HERMES_TAG:-unknown}', React Native expects '$EXPECTED_HERMES_TAG'." >&2
    echo "Rebuild hermesc first — see docs/release/android-arm64-local-builds.md." >&2
    exit 1
  fi
fi

case "$VARIANT" in
  preview)
    export APP_VARIANT="${APP_VARIANT:-preview}"
    export SENTRY_DISABLE_AUTO_UPLOAD="${SENTRY_DISABLE_AUTO_UPLOAD:-true}"
    GRADLE_TASK=":app:assemblePreview"
    ;;
  release)
    export APP_VARIANT="${APP_VARIANT:-production}"
    GRADLE_TASK=":app:assembleRelease"
    ;;
  debug)
    export APP_VARIANT="${APP_VARIANT:-development}"
    export SENTRY_DISABLE_AUTO_UPLOAD="${SENTRY_DISABLE_AUTO_UPLOAD:-true}"
    GRADLE_TASK=":app:assembleDebug"
    ;;
esac

export NATIVE_NDK_VERSION
export NATIVE_HERMESC_PATH

echo "Building $GRADLE_TASK ($ANDROID_ABIS) with native aarch64 NDK $NATIVE_NDK_VERSION..."
(
  cd "$PROJECT_ROOT/android"
  ./gradlew \
    -I "$SCRIPT_DIR/gradle/native-arm64.init.gradle" \
    -Pandroid.aapt2FromMavenOverride="$NATIVE_AAPT2_PATH" \
    -PreactNativeArchitectures="$ANDROID_ABIS" \
    "$GRADLE_TASK"
)

APK_PATH="$PROJECT_ROOT/android/app/build/outputs/apk/$VARIANT/app-$VARIANT.apk"
if [[ ! -f "$APK_PATH" ]]; then
  echo "Build succeeded but expected APK not found at $APK_PATH" >&2
  exit 1
fi

SHA256="$(sha256sum "$APK_PATH" | awk '{print $1}')"
SIZE="$(du -h "$APK_PATH" | awk '{print $1}')"
COMMIT="$(git -C "$PROJECT_ROOT" rev-parse --short HEAD)"
BUILT_ABIS="$(unzip -l "$APK_PATH" | awk '$4 ~ /^lib\// { split($4, p, "/"); print p[2] }' | sort -u | tr '\n' ' ')"

echo "APK: $APK_PATH ($SIZE)"
echo "Commit: $COMMIT"
echo "ABIs: $BUILT_ABIS"
echo "SHA-256: $SHA256"

if [[ "$SEND_TG" -eq 1 ]]; then
  TDL_BIN="${TDL_BIN:-$(command -v tdl || echo "$HOME/.local/bin/tdl")}"
  if [[ ! -x "$TDL_BIN" ]]; then
    echo "tdl not found at $TDL_BIN; skipping Telegram upload." >&2
    exit 1
  fi
  UPLOAD_DIR="${TMPDIR:-/tmp}/ffb-arm64-upload"
  mkdir -p "$UPLOAD_DIR"
  UPLOAD_PATH="$UPLOAD_DIR/full-frills-balance-$VARIANT-$COMMIT-arm64.apk"
  cp "$APK_PATH" "$UPLOAD_PATH"
  "$TDL_BIN" upload --disable-progress-ps -p "$UPLOAD_PATH" \
    --caption "\"Full Frills Balance ($VARIANT) — $COMMIT (native aarch64, ${BUILT_ABIS% }, SHA-256: ${SHA256:0:16})\""
  rm -f "$UPLOAD_PATH"
fi
