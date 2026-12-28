#!/usr/bin/env bash
# Starts the headless Android emulator with virtual Bluetooth (Netsim) and waits until it has booted.
# Needs an AVD named "pillion":
#   avdmanager create avd -n pillion -k "system-images;android-34;google_apis;x86_64" -d pixel_6
set -euo pipefail

sdk="${ANDROID_HOME:-$HOME/Android/Sdk}"
port="${PILLION_EMULATOR_PORT:-5580}"
serial="emulator-$port"
log="${PILLION_EMULATOR_LOG:-/tmp/pillion-emulator-$(id -u).log}"

# On a machine without root, missing system libraries can be unpacked here.
extra="$HOME/.local/opt/emulator-libs/root/usr/lib/x86_64-linux-gnu"
if [ -d "$extra" ]; then
  export LD_LIBRARY_PATH="$extra:$extra/pulseaudio${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi

if ! "$sdk/platform-tools/adb" devices | grep -q "^$serial"; then
  nohup "$sdk/emulator/emulator" -avd pillion -port "$port" \
    -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics -gpu swiftshader_indirect \
    -packet-streamer-endpoint default >"$log" 2>&1 &
fi

timeout 300 "$sdk/platform-tools/adb" -s "$serial" wait-for-device shell \
  'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done'
echo "$serial"
