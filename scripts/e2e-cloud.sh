#!/usr/bin/env bash
# Detox reinstalls Balance and clears its data. Use a disposable QA device.
set -euo pipefail
cd "$(dirname "$0")/.."

case "${2:-account}" in
  account) tests=(e2e/specs/sync -t 'profile.name.choice\|restores.a.cloud.space\|opts.in.from.Space.settings\|reviews.unsynced.work') ;;
  recovery) tests=(e2e/specs/sync/workplace-sync.e2e.ts -t 'exchanges.edits\|warns.about.pending.edits\|surfaces.pending.cloud.deletion\|handles.expired') ;;
  all) tests=(e2e/specs/sync) ;;
  *) echo "Usage: bash scripts/e2e-cloud.sh ios|android [account|recovery|all]" >&2; exit 2 ;;
esac

read -r url anon service port < <(supabase status -o json | node -e '
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const api = new URL(API_URL);
  if (!["127.0.0.1", "localhost"].includes(api.hostname) || !api.port || !ANON_KEY || !SERVICE_ROLE_KEY)
    throw Error("Expected a local Supabase stack with test credentials");
  console.log(api.origin, ANON_KEY, SERVICE_ROLE_KEY, api.port);
')

case "${1:-}" in
  ios)
    : "${DETOX_IOS_SIMULATOR_UDID:?Select a disposable, booted iOS simulator}"
    config=ios.sim.release
    prefs=(xcrun simctl spawn "$DETOX_IOS_SIMULATOR_UDID" defaults)
    # The system Save Password prompt covers the sync disclosure after sign-in.
    previous=$("${prefs[@]}" read com.apple.WebUI AutoFillPasswords 2>/dev/null || true)
    restore_autofill() {
      if [[ -z "$previous" ]]; then
        "${prefs[@]}" delete com.apple.WebUI AutoFillPasswords
      else
        "${prefs[@]}" write com.apple.WebUI AutoFillPasswords -bool "$previous"
      fi
    }
    if [[ "$previous" != 0 ]]; then
      "${prefs[@]}" write com.apple.WebUI AutoFillPasswords -bool NO
      trap restore_autofill EXIT
    fi
    ;;
  android)
    source scripts/android-env.sh
    : "${DETOX_ANDROID_DEVICE_ID:?Select a disposable, booted Android emulator}"
    [[ "$DETOX_ANDROID_DEVICE_ID" =~ ^emulator-[0-9]+$ ]] || exit 2
    config=android.device.release
    reverse=(adb -s "$DETOX_ANDROID_DEVICE_ID" reverse)
    if ! "${reverse[@]}" --list | grep -Eq " tcp:$port tcp:$port[[:space:]]*$"; then
      "${reverse[@]}" --no-rebind "tcp:$port" "tcp:$port"
      trap '"${reverse[@]}" --remove "tcp:$port"' EXIT
    fi
    ;;
  *) echo "Usage: bash scripts/e2e-cloud.sh ios|android" >&2; exit 2 ;;
esac

EXPO_PUBLIC_E2E=1 E2E_SUPABASE_URL="$url" E2E_SUPABASE_ANON_KEY="$anon" \
  E2E_SUPABASE_SERVICE_ROLE_KEY="$service" \
  node_modules/.bin/detox test -c "$config" --runInBand \
  --take-screenshots none --record-videos none --record-logs none \
  "${tests[@]}"
