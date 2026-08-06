// Tauri-Binary-Einstiegspunkt. Ruft die App-Logik aus der Lib auf.
// (Standard-Tauri-Struktur: main.rs ist dünn, die Logik liegt in lib.rs.)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    sweb_tauri_lib::run()
}
