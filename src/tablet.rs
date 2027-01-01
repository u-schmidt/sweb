//! Reading on a tablet: a small web server inside the running app. It serves one page, the
//! chapters of the open story, and takes corrections to a scene's text. Nothing else of Sweb
//! can be reached through it.
//!
//! It is off until switched on, answers only the local network, and knows a device by a token
//! that the device received for a code shown in the app. The connection is plain HTTP.
use crate::{
    graph,
    model::Entity,
    parser::LoadedEntity,
    revision::{self, RevisionContent},
    scene_format,
};
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, Path as UrlPath, Query, Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::watch;

pub const PORT: u16 = 8290;
const CODE_LIFETIME: Duration = Duration::from_secs(10 * 60);
const CODE_ATTEMPTS: u8 = 5;
// How long a request for changes waits before it answers that there are none.
const CHANGE_WAIT: Duration = Duration::from_secs(25);
// Corrections closer together than this belong to one sitting, with one checkpoint before it.
const SITTING: Duration = Duration::from_secs(30 * 60);

/// What the server needs from the app around it. Called from worker threads.
pub trait Host: Send + Sync + 'static {
    /// The story open in the app.
    fn story(&self) -> Option<PathBuf>;
    fn entities(&self, root: &Path) -> Vec<LoadedEntity>;
    /// The language setting, as the UI stores it.
    fn language(&self) -> Option<String>;
    /// Saves the story's state before the first correction of a sitting.
    fn checkpoint(&self, root: &Path) -> Result<(), String>;
    /// A scene's file was written, or a save was refused (`None`).
    fn written(&self, root: &Path, file: Option<&Path>);
    /// A file of the built UI, with its media type.
    fn asset(&self, path: &str) -> Option<(Vec<u8>, String)>;
    /// The status shown in the settings is no longer current.
    fn status_changed(&self);
}

#[derive(Clone, Serialize, Deserialize)]
struct Device {
    id: String,
    name: String,
    paired_at: u64,
    token_hash: String,
}

// Its own file: the settings page writes back the settings as it once read them.
#[derive(Default, Serialize, Deserialize)]
struct Config {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    devices: Vec<Device>,
}

struct Code {
    value: String,
    expires: Instant,
    attempts_left: u8,
}

struct Running {
    stop: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

#[derive(Serialize)]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub paired_at: u64,
}

#[derive(Serialize)]
pub struct Status {
    pub enabled: bool,
    pub running: bool,
    /// Why it is not running although it is switched on.
    pub error: Option<&'static str>,
    pub port: u16,
    pub code: Option<String>,
    pub devices: Vec<DeviceInfo>,
}

pub struct Tablet {
    host: Arc<dyn Host>,
    config_path: PathBuf,
    address: SocketAddr,
    config: Mutex<Config>,
    code: Mutex<Option<Code>>,
    // Only its being different from the last one matters. Starts with the time, so that a page
    // opened before a restart sees a different number too.
    version: watch::Sender<u64>,
    last_save: Mutex<Option<(PathBuf, Instant)>>,
    running: tokio::sync::Mutex<Option<Running>>,
    // `running` in a form that can be read while the server starts or stops.
    state: Mutex<(bool, Option<&'static str>)>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or_default()
}

fn random_bytes<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

impl Tablet {
    /// `address` is normally every IPv4 address with `PORT`.
    pub fn new(config_path: PathBuf, address: SocketAddr, host: Arc<dyn Host>) -> Arc<Self> {
        let config = std::fs::read(&config_path)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default();
        Arc::new(Self {
            host,
            config_path,
            address,
            config: Mutex::new(config),
            code: Mutex::new(None),
            version: watch::channel(now() * 1000).0,
            last_save: Mutex::new(None),
            running: tokio::sync::Mutex::new(None),
            state: Mutex::new((false, None)),
        })
    }

    pub fn default_address() -> SocketAddr {
        (Ipv4Addr::UNSPECIFIED, PORT).into()
    }

    pub fn status(&self) -> Status {
        let config = self.config.lock().unwrap();
        let (running, error) = *self.state.lock().unwrap();
        let code = self.code.lock().unwrap();
        Status {
            enabled: config.enabled,
            running,
            error,
            port: self.address.port(),
            code: code.as_ref().filter(|c| c.expires > Instant::now()).map(|c| c.value.clone()),
            devices: config
                .devices
                .iter()
                .map(|d| DeviceInfo { id: d.id.clone(), name: d.name.clone(), paired_at: d.paired_at })
                .collect(),
        }
    }

    /// The story, or which one is open, has changed.
    pub fn story_changed(&self) {
        self.version.send_modify(|v| *v += 1);
    }

    fn change_config(&self, change: impl FnOnce(&mut Config)) -> Result<(), String> {
        let mut config = self.config.lock().unwrap();
        let mut next = Config { enabled: config.enabled, devices: config.devices.clone() };
        change(&mut next);
        let raw = serde_json::to_vec_pretty(&next).map_err(|e| e.to_string())?;
        std::fs::write(&self.config_path, raw).map_err(|e| e.to_string())?;
        *config = next;
        Ok(())
    }

    pub async fn set_enabled(self: &Arc<Self>, enabled: bool) -> Result<(), String> {
        self.change_config(|c| c.enabled = enabled)?;
        self.apply().await;
        Ok(())
    }

    /// Starts or stops the server, as it is switched on or off.
    pub async fn apply(self: &Arc<Self>) {
        let mut running = self.running.lock().await;
        let enabled = self.config.lock().unwrap().enabled;
        if !enabled {
            self.code.lock().unwrap().take();
            if let Some(Running { stop, mut task }) = running.take() {
                let _ = stop.send(true);
                // A request still under way, such as a save, may finish.
                if tokio::time::timeout(Duration::from_secs(5), &mut task).await.is_err() {
                    task.abort();
                }
            }
            *self.state.lock().unwrap() = (false, None);
        } else if running.is_none() {
            match tokio::net::TcpListener::bind(self.address).await {
                Ok(listener) => {
                    *running = Some(self.serve(listener));
                    *self.state.lock().unwrap() = (true, None);
                }
                Err(error) => {
                    eprintln!("Tablet server on port {}: {error}", self.address.port());
                    let reason = match error.kind() {
                        std::io::ErrorKind::AddrInUse => "port_in_use",
                        _ => "start_failed",
                    };
                    *self.state.lock().unwrap() = (false, Some(reason));
                }
            }
        }
        self.host.status_changed();
    }

    fn serve(self: &Arc<Self>, listener: tokio::net::TcpListener) -> Running {
        let (stop, stopped) = watch::channel(false);
        let app = router(App { tablet: self.clone(), stopped: stopped.clone() })
            .into_make_service_with_connect_info::<SocketAddr>();
        let mut stopped = stopped;
        let task = tokio::spawn(async move {
            let shutdown = async move {
                let _ = stopped.wait_for(|stop| *stop).await;
            };
            if let Err(error) = axum::serve(listener, app).with_graceful_shutdown(shutdown).await {
                eprintln!("Tablet server: {error}");
            }
        });
        Running { stop, task }
    }

    /// Shows a code with which one device can be paired.
    pub fn new_code(&self) -> Result<(), String> {
        let number = u64::from_le_bytes(random_bytes()?) % 1_000_000;
        *self.code.lock().unwrap() = Some(Code {
            value: format!("{number:06}"),
            expires: Instant::now() + CODE_LIFETIME,
            attempts_left: CODE_ATTEMPTS,
        });
        self.host.status_changed();
        Ok(())
    }

    pub fn cancel_code(&self) {
        self.code.lock().unwrap().take();
        self.host.status_changed();
    }

    pub fn remove_device(&self, id: &str) -> Result<(), String> {
        self.change_config(|c| c.devices.retain(|d| d.id != id))?;
        // Wakes a page that is waiting for changes, so that it learns at once.
        self.story_changed();
        self.host.status_changed();
        Ok(())
    }

    fn pair(&self, code: &str, name: &str) -> Result<String, ApiError> {
        {
            let mut slot = self.code.lock().unwrap();
            let Some(current) = slot.as_mut().filter(|c| c.expires > Instant::now()) else {
                return Err(ApiError::new(StatusCode::FORBIDDEN, "no_code"));
            };
            if current.value != code {
                current.attempts_left -= 1;
                let used_up = current.attempts_left == 0;
                if used_up {
                    slot.take();
                }
                drop(slot);
                if used_up {
                    self.host.status_changed();
                }
                return Err(ApiError::new(StatusCode::FORBIDDEN, if used_up { "no_code" } else { "wrong_code" }));
            }
            slot.take();
        }
        let failed = |detail: String| {
            eprintln!("Pairing a tablet: {detail}");
            ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "pairing_failed")
        };
        let token = hex(&random_bytes::<32>().map_err(failed)?);
        let name: String = name.chars().filter(|c| !c.is_control()).take(40).collect();
        let device = Device {
            id: hex(&random_bytes::<8>().map_err(failed)?),
            name: name.trim().to_string(),
            paired_at: now(),
            token_hash: revision::content_revision(token.as_bytes()),
        };
        self.change_config(|c| c.devices.push(device)).map_err(failed)?;
        self.host.status_changed();
        Ok(token)
    }

    fn knows(&self, headers: &HeaderMap) -> bool {
        let token = headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "));
        token.is_some_and(|token| {
            let hash = revision::content_revision(token.as_bytes());
            self.config.lock().unwrap().devices.iter().any(|d| d.token_hash == hash)
        })
    }

    fn story(&self) -> StoryText {
        // Before reading: a change in between is then reported once more, not missed.
        let version = *self.version.borrow();
        let language = self.host.language();
        let Some(root) = self.host.story() else {
            return StoryText { version, language, ..StoryText::default() };
        };
        let loaded = self.host.entities(&root);
        let title = loaded.iter().find_map(|le| match &le.entity {
            Entity::Story(s) => Some(s.common.title.clone()),
            _ => None,
        });
        let needs_migration = scene_format::ensure_current(loaded.iter().map(|le| &le.entity)).is_err();
        let places: HashMap<&str, &String> = loaded
            .iter()
            .filter_map(|le| match &le.entity {
                Entity::Location(l) => Some((l.common.id.as_str(), &l.common.title)),
                _ => None,
            })
            .collect();
        let characters = loaded
            .iter()
            .filter_map(|le| match &le.entity {
                Entity::Character(c) => Some(CharacterName {
                    id: c.common.id.clone(),
                    title: c.common.title.clone(),
                    aliases: c.aliases.clone(),
                }),
                _ => None,
            })
            .collect();
        // The remarks made while reading, which the tablet shows and adds to.
        let mut remarks: HashMap<&str, &LoadedEntity> = HashMap::new();
        for le in &loaded {
            if let Entity::SceneRemarks(text) = &le.entity {
                remarks.entry(&text.scene).or_insert(le);
            }
        }
        let scenes = loaded
            .iter()
            .filter_map(|le| match &le.entity {
                Entity::Scene(s) => Some(SceneText {
                    id: s.common.id.clone(),
                    title: s.common.title.clone(),
                    chapter: s.chapter.clone(),
                    focus: s.focus.clone().filter(|id| !id.is_empty()),
                    characters: s.characters.clone(),
                    place: s.location.as_ref().and_then(|id| places.get(id.as_str())).map(|title| title.to_string()),
                    body: le.body.clone(),
                    revision: le.revision.clone(),
                    remarks: remarks.get(s.common.id.as_str()).map(|le| SideText { body: le.body.clone(), revision: le.revision.clone() }).unwrap_or_default(),
                }),
                _ => None,
            })
            .collect();
        let graph = graph::build_graph(loaded.into_iter().map(|le| le.entity).collect());
        let chapters = graph
            .chapters_sorted()
            .iter()
            .filter_map(|id| {
                graph.entities.iter().find_map(|e| match e {
                    Entity::Chapter(c) if c.common.id == *id => Some(ChapterText {
                        id: id.clone(),
                        title: c.common.title.clone(),
                        order: c.order.clone(),
                    }),
                    _ => None,
                })
            })
            .collect();
        StoryText {
            version,
            language,
            story: Some(story_key(&root)),
            title: title.unwrap_or_default(),
            needs_migration,
            chapters,
            scenes,
            characters,
        }
    }

    // The open story, if it is the one meant, and the scene in it.
    fn scene(&self, scene: &str, request: &SaveRequest) -> Result<(PathBuf, LoadedEntity), ApiError> {
        let root = self
            .host
            .story()
            .filter(|root| story_key(root) == request.story)
            .ok_or(ApiError::new(StatusCode::CONFLICT, "other_story"))?;
        let loaded = self.host.entities(&root);
        scene_format::ensure_current(loaded.iter().map(|le| &le.entity))
            .map_err(|_| ApiError::new(StatusCode::CONFLICT, "needs_migration"))?;
        let target = loaded
            .into_iter()
            .find(|le| matches!(&le.entity, Entity::Scene(s) if s.common.id == scene))
            .ok_or(ApiError::new(StatusCode::NOT_FOUND, "no_scene"))?;
        Ok((root, target))
    }

    fn save(&self, scene: &str, request: &SaveRequest) -> Result<SaveReceipt, ApiError> {
        let (root, target) = self.scene(scene, request)?;

        // Two saves at once must not both take themselves for the first. Held during the write,
        // so the checkpoint is complete before the text changes.
        let mut last_save = self.last_save.lock().unwrap();
        let same_sitting = last_save
            .as_ref()
            .is_some_and(|(story, at)| *story == root && at.elapsed() < SITTING);
        let checkpoint = same_sitting
            || self.host.checkpoint(&root).map_err(|detail| eprintln!("Checkpoint before corrections: {detail}")).is_ok();

        match revision::save_body(&root, &target.entity, &request.body, &request.revision) {
            Ok(receipt) => {
                self.host.written(&root, Some(&target.path));
                if checkpoint {
                    *last_save = Some((root, Instant::now()));
                }
                Ok(SaveReceipt { revision: receipt.revision, checkpoint })
            }
            Err(error) => Err(self.not_saved(&root, error)),
        }
    }

    // Remarks leave the scene's text alone, so they need no checkpoint before them.
    fn save_remarks(&self, scene: &str, request: &SaveRequest) -> Result<SaveReceipt, ApiError> {
        let (root, _) = self.scene(scene, request)?;
        let remarks = Entity::SceneRemarks(crate::model::SceneSideText { scene: scene.to_string() });
        match revision::save_body(&root, &remarks, &request.body, &request.revision) {
            Ok(receipt) => {
                // The file may have just come or gone.
                self.host.written(&root, None);
                Ok(SaveReceipt { revision: receipt.revision, checkpoint: true })
            }
            Err(error) => Err(self.not_saved(&root, error)),
        }
    }

    fn not_saved(&self, root: &Path, error: revision::BodySaveError) -> ApiError {
        self.host.written(root, None);
        match error.current {
            Some(current) => ApiError { status: StatusCode::CONFLICT, code: "conflict", current: Some(current) },
            None => {
                eprintln!("Not saved from the tablet: {}", error.error);
                ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "save_failed")
            }
        }
    }
}

// Tells stories apart without sending their folder.
fn story_key(root: &Path) -> String {
    revision::content_revision(root.to_string_lossy().as_bytes())[..16].to_string()
}

// ============ What goes over the wire ============

#[derive(Default, Serialize)]
struct StoryText {
    version: u64,
    language: Option<String>,
    story: Option<String>,
    title: String,
    needs_migration: bool,
    chapters: Vec<ChapterText>,
    scenes: Vec<SceneText>,
    // Names only, to show whose scene it is; beats name characters by title or alias.
    characters: Vec<CharacterName>,
}

#[derive(Serialize)]
struct CharacterName {
    id: String,
    title: String,
    aliases: Vec<String>,
}

#[derive(Serialize)]
struct ChapterText {
    id: String,
    title: String,
    order: Vec<String>,
}

#[derive(Serialize)]
struct SceneText {
    id: String,
    title: String,
    chapter: Option<String>,
    focus: Option<String>,
    characters: Vec<String>,
    // The location's title.
    place: Option<String>,
    body: String,
    revision: String,
    remarks: SideText,
}

// Both empty while there is no file.
#[derive(Default, Serialize)]
struct SideText {
    body: String,
    revision: String,
}

#[derive(Deserialize)]
struct SaveRequest {
    story: String,
    revision: String,
    body: String,
}

#[derive(Serialize)]
struct SaveReceipt {
    revision: String,
    // False when the story's state could not be saved beforehand.
    checkpoint: bool,
}

#[derive(Deserialize)]
struct PairRequest {
    code: String,
    #[serde(default)]
    device: String,
}

#[derive(Deserialize)]
struct Known {
    version: u64,
}

#[derive(Serialize)]
struct ApiError {
    #[serde(skip)]
    status: StatusCode,
    code: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    current: Option<RevisionContent>,
}

impl ApiError {
    fn new(status: StatusCode, code: &'static str) -> Self {
        Self { status, code, current: None }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(self)).into_response()
    }
}

// ============ Routes ============

#[derive(Clone)]
struct App {
    tablet: Arc<Tablet>,
    stopped: watch::Receiver<bool>,
}

fn router(app: App) -> Router {
    let paired = Router::new()
        .route("/api/story", get(story))
        .route("/api/changes", get(changes))
        .route("/api/scenes/{id}", post(save))
        .route("/api/scenes/{id}/remarks", post(save_remarks))
        .route_layer(middleware::from_fn_with_state(app.clone(), require_device));
    Router::new()
        .route("/", get(|State(app): State<App>| async move { asset(&app, "tablet.html") }))
        .route("/favicon.svg", get(|State(app): State<App>| async move { asset(&app, "favicon.svg") }))
        .route("/assets/{name}", get(|State(app): State<App>, UrlPath(name): UrlPath<String>| async move {
            let plain = name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
            if plain && !name.starts_with('.') {
                asset(&app, &format!("assets/{name}"))
            } else {
                StatusCode::NOT_FOUND.into_response()
            }
        }))
        .route("/api/pair", post(pair))
        .merge(paired)
        .layer(DefaultBodyLimit::max(4 * 1024 * 1024))
        .layer(middleware::from_fn(local_only))
        .with_state(app)
}

fn is_local(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(ip) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
        IpAddr::V6(ip) => ip.is_loopback(),
    }
}

// A page elsewhere could point its own name at this computer and have the browser at home ask
// for it. Names that only the local network resolves, and addresses, cannot be used that way.
// It also keeps a reverse proxy from offering the page under a public name by accident.
fn is_local_host(host: &str) -> bool {
    let name = match host.rsplit_once(':') {
        Some((name, port)) if port.chars().all(|c| c.is_ascii_digit()) => name,
        _ => host,
    };
    if let Ok(ip) = name.parse::<IpAddr>() {
        return is_local(ip);
    }
    let name = name.trim_end_matches('.').to_ascii_lowercase();
    !name.is_empty() && (!name.contains('.') || name.ends_with(".local"))
}

async fn local_only(ConnectInfo(peer): ConnectInfo<SocketAddr>, request: Request, next: Next) -> Response {
    let allowed = {
        let text = |name| request.headers().get(name).and_then(|v: &header::HeaderValue| v.to_str().ok());
        let host = text(header::HOST).unwrap_or_default();
        let same_origin = text(header::ORIGIN).is_none_or(|origin| origin == format!("http://{host}"));
        is_local(peer.ip()) && is_local_host(host) && same_origin
    };
    if !allowed {
        return ApiError::new(StatusCode::FORBIDDEN, "not_local").into_response();
    }
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    for (name, value) in [
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (
            header::CONTENT_SECURITY_POLICY,
            "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; \
             base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        ),
    ] {
        headers.insert(name, header::HeaderValue::from_static(value));
    }
    headers.entry(header::CACHE_CONTROL).or_insert(header::HeaderValue::from_static("no-store"));
    response
}

async fn require_device(State(app): State<App>, request: Request, next: Next) -> Response {
    if app.tablet.knows(request.headers()) {
        next.run(request).await
    } else {
        ApiError::new(StatusCode::UNAUTHORIZED, "not_paired").into_response()
    }
}

fn asset(app: &App, path: &str) -> Response {
    match app.tablet.host.asset(path) {
        Some((bytes, media_type)) => ([(header::CONTENT_TYPE, media_type)], bytes).into_response(),
        None => (StatusCode::NOT_FOUND, "Not found. The user interface has to be built first.").into_response(),
    }
}

// Reading and writing files must not hold up the other requests.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, ApiError> + Send + 'static) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(work)
        .await
        .unwrap_or_else(|_| Err(ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "failed")))
}

async fn pair(State(app): State<App>, Json(request): Json<PairRequest>) -> Result<Response, ApiError> {
    let token = blocking(move || app.tablet.pair(request.code.trim(), &request.device)).await?;
    Ok(Json(serde_json::json!({ "token": token })).into_response())
}

async fn story(State(app): State<App>) -> Result<Json<StoryText>, ApiError> {
    blocking(move || Ok(Json(app.tablet.story()))).await
}

async fn changes(State(app): State<App>, Query(known): Query<Known>) -> Response {
    let mut version = app.tablet.version.subscribe();
    let mut stopped = app.stopped;
    tokio::select! {
        _ = version.wait_for(|v| *v != known.version) => {}
        _ = stopped.wait_for(|stop| *stop) => {}
        _ = tokio::time::sleep(CHANGE_WAIT) => {}
    }
    let version = *app.tablet.version.borrow();
    Json(serde_json::json!({ "version": version })).into_response()
}

async fn save(
    State(app): State<App>,
    UrlPath(scene): UrlPath<String>,
    Json(request): Json<SaveRequest>,
) -> Result<Json<SaveReceipt>, ApiError> {
    blocking(move || app.tablet.save(&scene, &request)).await.map(Json)
}

async fn save_remarks(
    State(app): State<App>,
    UrlPath(scene): UrlPath<String>,
    Json(request): Json<SaveRequest>,
) -> Result<Json<SaveReceipt>, ApiError> {
    blocking(move || app.tablet.save_remarks(&scene, &request)).await.map(Json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parser;
    use std::io::{Read, Write};
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TestHost {
        root: Mutex<Option<PathBuf>>,
        checkpoints: AtomicUsize,
        // What the scene's file held when the checkpoint was taken.
        seen: Mutex<String>,
    }
    impl Host for TestHost {
        fn story(&self) -> Option<PathBuf> { self.root.lock().unwrap().clone() }
        fn entities(&self, root: &Path) -> Vec<LoadedEntity> { parser::load_entities(root) }
        fn language(&self) -> Option<String> { Some("en".into()) }
        fn checkpoint(&self, root: &Path) -> Result<(), String> {
            self.checkpoints.fetch_add(1, Ordering::SeqCst);
            *self.seen.lock().unwrap() = std::fs::read_to_string(root.join("ferry.md")).unwrap();
            Ok(())
        }
        fn written(&self, _: &Path, _: Option<&Path>) {}
        fn asset(&self, path: &str) -> Option<(Vec<u8>, String)> {
            (path == "tablet.html").then(|| (b"<p>page</p>".to_vec(), "text/html".into()))
        }
        fn status_changed(&self) {}
    }

    const FERRY: &str = "---\ntype: scene\nid: ferry\ntitle: The ferry\nchapter: one\nfocus: mara\ncharacters: [mara]\nlocation: pier\nsummary: Secret plan\n---\n%% A beat %%\nFirst.\n\nSecond.\n";

    struct Fixture { dir: PathBuf, host: Arc<TestHost>, tablet: Arc<Tablet>, port: u16 }
    impl Drop for Fixture {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.dir); }
    }

    async fn fixture(name: &str) -> Fixture {
        let dir = std::env::temp_dir().join(format!("sweb-tablet-{name}-{}", std::process::id()));
        let story = dir.join("story");
        std::fs::create_dir_all(&story).unwrap();
        std::fs::write(story.join("story.md"), "---\ntype: story\nid: s\ntitle: The Lantern Watch\n---\n").unwrap();
        std::fs::write(story.join("two.md"), "---\ntype: chapter\nid: two\ntitle: Two\nafter: one\n---\n").unwrap();
        std::fs::write(story.join("one.md"), "---\ntype: chapter\nid: one\ntitle: One\norder: [ferry]\n---\n").unwrap();
        std::fs::write(story.join("mara.md"), "---\ntype: character\nid: mara\ntitle: Mara\nrole: Secret role\n---\nPrivate\n").unwrap();
        std::fs::write(story.join("pier.md"), "---\ntype: location\nid: pier\ntitle: The pier\n---\nPrivate\n").unwrap();
        std::fs::write(story.join("ferry.md"), FERRY).unwrap();
        // A free port, asked for and given back.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let host = Arc::new(TestHost { root: Mutex::new(Some(story)), checkpoints: AtomicUsize::new(0), seen: Mutex::default() });
        let tablet = Tablet::new(dir.join("tablet.json"), (Ipv4Addr::LOCALHOST, port).into(), host.clone());
        tablet.set_enabled(true).await.unwrap();
        assert!(tablet.status().running);
        Fixture { dir, host, tablet, port }
    }

    impl Fixture {
        async fn send(&self, method: &str, path: &str, headers: &str, body: &str) -> (u16, String) {
            let host = if headers.contains("Host:") { String::new() } else { format!("Host: 127.0.0.1:{}\r\n", self.port) };
            let request = format!(
                "{method} {path} HTTP/1.1\r\n{host}{headers}Connection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                body.len(),
            );
            let port = self.port;
            tokio::task::spawn_blocking(move || {
                let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
                stream.write_all(request.as_bytes()).unwrap();
                let mut answer = String::new();
                stream.read_to_string(&mut answer).unwrap();
                let status = answer.split(' ').nth(1).unwrap().parse().unwrap();
                (status, answer.split_once("\r\n\r\n").unwrap().1.to_string())
            }).await.unwrap()
        }
        async fn paired(&self) -> String {
            self.tablet.new_code().unwrap();
            let code = self.tablet.status().code.unwrap();
            let (status, body) = self.send("POST", "/api/pair", "", &format!(r#"{{"code":"{code}","device":"Tab"}}"#)).await;
            assert_eq!(status, 200);
            let token = serde_json::from_str::<serde_json::Value>(&body).unwrap()["token"].as_str().unwrap().to_string();
            format!("Authorization: Bearer {token}\r\n")
        }
        async fn story(&self, auth: &str) -> serde_json::Value {
            let (status, body) = self.send("GET", "/api/story", auth, "").await;
            assert_eq!(status, 200);
            serde_json::from_str(&body).unwrap()
        }
        fn ferry(&self) -> String { std::fs::read_to_string(self.dir.join("story/ferry.md")).unwrap() }
    }
    fn correction(story: &serde_json::Value, body: &str) -> String {
        serde_json::json!({ "story": story["story"], "revision": story["scenes"][0]["revision"], "body": body }).to_string()
    }

    #[tokio::test]
    async fn without_pairing_there_is_only_the_page() {
        let f = fixture("unpaired").await;
        assert_eq!(f.send("GET", "/", "", "").await.0, 200);
        for (method, path) in [("GET", "/api/story"), ("GET", "/api/changes?version=1"), ("POST", "/api/scenes/ferry"), ("POST", "/api/scenes/ferry/remarks")] {
            assert_eq!(f.send(method, path, "", "{}").await.0, 401, "{path}");
            assert_eq!(f.send(method, path, "Authorization: Bearer x\r\n", "{}").await.0, 401, "{path}");
        }
        assert_eq!(f.send("GET", "/assets/..%2Ftablet.html", "", "").await.0, 404);
        let (status, body) = f.send("POST", "/api/pair", "", r#"{"code":""}"#).await;
        assert_eq!((status, body.as_str()), (403, r#"{"code":"no_code"}"#));
    }

    #[tokio::test]
    async fn a_code_pairs_one_device_and_ends_after_wrong_attempts() {
        let f = fixture("pairing").await;
        let auth = f.paired().await;
        assert!(f.tablet.status().code.is_none());
        assert_eq!(f.tablet.status().devices[0].name, "Tab");
        assert!(!std::fs::read_to_string(f.dir.join("tablet.json")).unwrap().contains(auth[22..].trim()));

        f.tablet.new_code().unwrap();
        let code = f.tablet.status().code.unwrap();
        let wrong = if code == "000000" { "111111" } else { "000000" };
        for _ in 0..CODE_ATTEMPTS {
            assert_eq!(f.send("POST", "/api/pair", "", &format!(r#"{{"code":"{wrong}"}}"#)).await.0, 403);
        }
        assert_eq!(f.send("POST", "/api/pair", "", &format!(r#"{{"code":"{code}"}}"#)).await.0, 403);

        f.story(&auth).await;
        f.tablet.remove_device(&f.tablet.status().devices[0].id).unwrap();
        assert_eq!(f.send("GET", "/api/story", &auth, "").await.0, 401);
    }

    #[tokio::test]
    async fn names_and_pages_from_elsewhere_are_refused() {
        let f = fixture("host").await;
        for headers in ["Host: sweb.example.com\r\n", "Host: 8.8.8.8\r\n", "Origin: http://127.0.0.1:1\r\n", "Origin: null\r\n"] {
            assert_eq!(f.send("GET", "/", headers, "").await.0, 403, "{headers}");
        }
        for host in ["macbook.local:8290", "macbook", "192.168.1.5:8290", "localhost:8290"] { assert!(is_local_host(host), "{host}"); }
        for host in ["", "macbook.local.example.com", "1.2.3.4:80"] { assert!(!is_local_host(host), "{host}"); }
        for ip in ["192.168.1.9", "10.0.0.2", "127.0.0.1", "::ffff:192.168.1.9"] { assert!(is_local(ip.parse().unwrap()), "{ip}"); }
        for ip in ["8.8.8.8", "100.64.0.1", "2001:db8::1"] { assert!(!is_local(ip.parse().unwrap()), "{ip}"); }
    }

    #[tokio::test]
    async fn the_story_holds_the_texts_in_order_and_nothing_else() {
        let f = fixture("story").await;
        let auth = f.paired().await;
        let story = f.story(&auth).await;
        assert_eq!(story["title"], "The Lantern Watch");
        assert_eq!([&story["chapters"][0]["id"], &story["chapters"][1]["id"]], ["one", "two"]);
        assert_eq!(story["chapters"][0]["order"][0], "ferry");
        assert_eq!(story["scenes"][0]["body"], "%% A beat %%\nFirst.\n\nSecond.");
        assert_eq!((&story["scenes"][0]["focus"], &story["scenes"][0]["place"]), (&"mara".into(), &"The pier".into()));
        assert_eq!(story["characters"], serde_json::json!([{ "id": "mara", "title": "Mara", "aliases": [] }]));
        let all = story.to_string();
        assert!(!all.contains("Private") && !all.contains("Secret") && !all.contains(f.dir.to_str().unwrap()));
    }

    #[tokio::test]
    async fn a_correction_keeps_the_metadata_and_follows_one_checkpoint() {
        let f = fixture("save").await;
        let auth = f.paired().await;
        for text in ["%% A beat %%\nFirst, corrected.\n\nSecond.\n", "%% A beat %%\nAgain.\n\nSecond.\n"] {
            let story = f.story(&auth).await;
            let (status, body) = f.send("POST", "/api/scenes/ferry", &auth, &correction(&story, text)).await;
            assert_eq!(status, 200, "{body}");
            assert_eq!(f.ferry(), FERRY.replace("%% A beat %%\nFirst.\n\nSecond.\n", text));
        }
        assert_eq!(f.host.checkpoints.load(Ordering::SeqCst), 1);
        assert_eq!(*f.host.seen.lock().unwrap(), FERRY);
    }

    #[tokio::test]
    async fn a_scene_changed_meanwhile_is_not_overwritten() {
        let f = fixture("conflict").await;
        let auth = f.paired().await;
        let story = f.story(&auth).await;
        let changed = FERRY.replace("Second", "Changed on the Mac");
        std::fs::write(f.dir.join("story/ferry.md"), &changed).unwrap();
        let (status, body) = f.send("POST", "/api/scenes/ferry", &auth, &correction(&story, "Mine")).await;
        let answer: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!((status, answer["code"].as_str()), (409, Some("conflict")));
        assert!(answer["current"]["body"].as_str().unwrap().contains("Changed on the Mac"));
        assert_eq!(f.ferry(), changed);

        // Another story was opened on the Mac.
        *f.host.root.lock().unwrap() = Some(f.dir.join("other"));
        let (status, body) = f.send("POST", "/api/scenes/ferry", &auth, &correction(&story, "Mine")).await;
        assert_eq!((status, body.as_str()), (409, r#"{"code":"other_story"}"#));
        assert_eq!(f.ferry(), changed);
    }

    #[tokio::test]
    async fn remarks_have_a_file_of_their_own_while_there_are_any() {
        let f = fixture("remarks").await;
        let auth = f.paired().await;
        let file = f.dir.join("story/Scenes/ferry-remarks.md");
        let send = |story: &serde_json::Value, body: &str| serde_json::json!({
            "story": story["story"], "revision": story["scenes"][0]["remarks"]["revision"], "body": body,
        }).to_string();
        let path = "/api/scenes/ferry/remarks";

        let before = f.story(&auth).await;
        assert_eq!(before["scenes"][0]["remarks"], serde_json::json!({ "body": "", "revision": "" }));
        assert_eq!(f.send("POST", path, &auth, &send(&before, "> First.\n\nbumpy\n")).await.0, 200);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "---\ntype: scene-remarks\nscene: ferry\n---\n> First.\n\nbumpy\n");
        assert_eq!((f.ferry().as_str(), f.host.checkpoints.load(Ordering::SeqCst)), (FERRY, 0));

        // Made without knowing of the first one.
        let (status, body) = f.send("POST", path, &auth, &send(&before, "> Second.\n")).await;
        let answer: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert!(status == 409 && answer["current"]["body"].as_str().unwrap().contains("bumpy"), "{body}");

        let story = f.story(&auth).await;
        assert!(story["scenes"][0]["remarks"]["body"].as_str().unwrap().contains("bumpy"));
        assert_eq!(f.send("POST", path, &auth, &send(&story, "")).await.0, 200);
        assert!(!file.exists());
        assert_eq!(f.send("POST", "/api/scenes/mara/remarks", &auth, &send(&story, "> x")).await.0, 404);
    }

    #[tokio::test]
    async fn a_waiting_page_hears_of_changes_and_of_the_end() {
        let f = fixture("changes").await;
        let auth = f.paired().await;
        let version = f.story(&auth).await["version"].as_u64().unwrap();
        let wait = format!("/api/changes?version={version}");
        let (answer, ()) = tokio::join!(f.send("GET", &wait, &auth, ""), async {
            tokio::time::sleep(Duration::from_millis(100)).await;
            f.tablet.story_changed();
        });
        assert!(answer.1.contains(&(version + 1).to_string()), "{}", answer.1);

        // Switching off does not wait for the page, and frees the port.
        let wait = format!("/api/changes?version={}", version + 1);
        let started = Instant::now();
        let (_, off) = tokio::join!(f.send("GET", &wait, &auth, ""), async {
            tokio::time::sleep(Duration::from_millis(100)).await;
            f.tablet.set_enabled(false).await
        });
        off.unwrap();
        assert!(started.elapsed() < Duration::from_secs(4));
        assert!(!f.tablet.status().running);
        assert!(std::net::TcpStream::connect(("127.0.0.1", f.port)).is_err());
        f.tablet.set_enabled(true).await.unwrap();
        f.story(&auth).await;
    }

    #[tokio::test]
    async fn a_port_in_use_is_reported() {
        let f = fixture("port").await;
        let other = Tablet::new(f.dir.join("other.json"), (Ipv4Addr::LOCALHOST, f.port).into(), f.host.clone());
        other.set_enabled(true).await.unwrap();
        let status = other.status();
        assert_eq!((status.enabled, status.running, status.error), (true, false, Some("port_in_use")));
    }
}
