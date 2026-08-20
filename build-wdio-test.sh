#!/usr/bin/env bash
# Builds Sweb WITH the embedded WebDriver server enabled, for use by
# groundwork-th's own test runs only. Never use this recipe for a build that
# ships to real users — the wdio-test feature exists specifically so a plain
# `cargo build` / `cargo tauri dev` / `cargo tauri build` (no flags) never
# links tauri-plugin-wdio-webdriver in and never opens its port. See the
# [features] comment in src-tauri/Cargo.toml for why.
#
# Uses `cargo tauri build` rather than a raw `cargo build --release` —
# the latter skips tauri.conf.json's beforeBuildCommand (the frontend
# build), which leaves the app with stale/no UI content to serve.
set -euo pipefail
cd "$(dirname "$0")"

export TAURI_CONFIG='{"app":{"security":{"capabilities":["default",{"identifier":"wdio-test","windows":["main"],"permissions":["wdio-webdriver:default"]}]}}}'
cargo tauri build --features wdio-test
