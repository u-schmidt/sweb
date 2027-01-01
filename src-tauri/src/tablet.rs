//! Connects the tablet server (sweb::tablet) to the app: what it reads and writes, and the
//! commands of its settings section.
use crate::{ensure_story_repo, git_versioning_enabled, invalidate_entity_cache, load_settings, patch_entity_cache, read_entities, AppState};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use sweb::parser::LoadedEntity;
use sweb::tablet::{Host, Status, Tablet};
use tauri::{Emitter, Manager, State};

struct AppHost(tauri::AppHandle);

impl Host for AppHost {
    fn story(&self) -> Option<PathBuf> {
        self.0.state::<AppState>().story_path.lock().unwrap().clone()
    }

    fn entities(&self, root: &Path) -> Vec<LoadedEntity> {
        read_entities(&self.0.state::<AppState>(), root)
    }

    fn language(&self) -> Option<String> {
        load_settings(self.0.clone()).ok()?.language
    }

    fn checkpoint(&self, root: &Path) -> Result<(), String> {
        let state = self.0.state::<AppState>();
        let _guard = state.git_lock.lock().unwrap();
        let failed = |error: sweb::versioning::GitError| serde_json::to_string(&error).unwrap_or_default();
        if !git_versioning_enabled(self.0.clone()).map_err(failed)? {
            return Ok(());
        }
        ensure_story_repo(root).map_err(failed)?;
        let message = match self.language().as_deref() {
            Some("en") => "Before corrections on the tablet",
            _ => "Vor Korrekturen auf dem Tablet",
        };
        let mut cache = state.git_status_cache.lock().unwrap();
        sweb::versioning::commit_snapshot_cached(root, message, &mut cache).map(|_| ())
    }

    fn written(&self, root: &Path, file: Option<&Path>) {
        let state = self.0.state::<AppState>();
        match file {
            Some(file) => patch_entity_cache(&state, root, &[file.to_path_buf()]),
            None => invalidate_entity_cache(&state),
        }
    }

    fn asset(&self, path: &str) -> Option<(Vec<u8>, String)> {
        self.0.asset_resolver().get(path.into()).map(|asset| (asset.bytes, asset.mime_type))
    }

    fn status_changed(&self) {
        let _ = self.0.emit("tablet-status-changed", ());
    }
}

/// Sets the server up, and starts it if it was left switched on.
pub fn setup(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_config_dir()?;
    std::fs::create_dir_all(&dir)?;
    let tablet = Tablet::new(dir.join("tablet.json"), Tablet::default_address(), Arc::new(AppHost(app.clone())));
    app.manage(tablet.clone());
    tauri::async_runtime::spawn(async move { tablet.apply().await });
    Ok(())
}

/// The open story, or which one is open, has changed.
pub fn story_changed(app: &tauri::AppHandle) {
    if let Some(tablet) = app.try_state::<Arc<Tablet>>() {
        tablet.story_changed();
    }
}

#[derive(Serialize)]
pub struct TabletError {
    code: &'static str,
    detail: String,
}

fn failed(detail: String) -> TabletError {
    TabletError { code: "tablet_failed", detail }
}

#[derive(Serialize)]
pub struct TabletStatus {
    #[serde(flatten)]
    status: Status,
    addresses: Vec<String>,
}

// The address this computer has in the local network. Connecting a UDP socket sends nothing;
// it only makes the system choose the interface.
fn local_ip() -> Option<std::net::IpAddr> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    Some(socket.local_addr().ok()?.ip()).filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
}

// The name stays the same when the router hands out another address, but not every tablet
// finds it.
#[cfg(target_os = "macos")]
fn local_name() -> Option<String> {
    let output = std::process::Command::new("/usr/sbin/scutil").args(["--get", "LocalHostName"]).output().ok()?;
    let name = String::from_utf8(output.stdout).ok()?.trim().to_string();
    (output.status.success() && !name.is_empty()).then(|| format!("{name}.local"))
}
#[cfg(not(target_os = "macos"))]
fn local_name() -> Option<String> {
    None
}

#[tauri::command(async)]
pub fn tablet_status(tablet: State<'_, Arc<Tablet>>) -> TabletStatus {
    let status = tablet.status();
    let addresses = if status.running {
        let hosts = local_ip().map(|ip| ip.to_string()).into_iter().chain(local_name());
        hosts.map(|host| format!("http://{host}:{}", status.port)).collect()
    } else {
        Vec::new()
    };
    TabletStatus { status, addresses }
}

#[tauri::command]
pub async fn tablet_enable(tablet: State<'_, Arc<Tablet>>, enabled: bool) -> Result<(), TabletError> {
    tablet.set_enabled(enabled).await.map_err(failed)
}

#[tauri::command]
pub fn tablet_new_code(tablet: State<'_, Arc<Tablet>>) -> Result<(), TabletError> {
    tablet.new_code().map_err(failed)
}

#[tauri::command]
pub fn tablet_cancel_code(tablet: State<'_, Arc<Tablet>>) {
    tablet.cancel_code();
}

#[tauri::command]
pub fn tablet_remove_device(tablet: State<'_, Arc<Tablet>>, id: String) -> Result<(), TabletError> {
    tablet.remove_device(&id).map_err(failed)
}
