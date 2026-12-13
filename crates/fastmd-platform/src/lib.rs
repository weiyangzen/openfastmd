use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use fastmd_contracts::{
    CloseReason, FrontSurface, HostCapabilities, HostError, MonitorMetadata, PreviewWindowRequest,
    ResolvedDocument, ScreenPoint,
};
use serde::{Deserialize, Serialize};

pub const SHARED_TRIGGER_MUTEX_NAME: &str = "fastmd.trigger.v1";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TriggerSourceKind {
    CliArgument,
    FileAssociation,
    SingleInstanceForward,
    FileManagerSelection,
}

/// Platform-agnostic trigger events: adapters may only request previewing a path or closing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TriggerEvent {
    PreviewRequest(PathBuf),
    Close,
}

pub trait TriggerSource {
    fn source_kind(&self) -> TriggerSourceKind;
    fn capabilities(&self) -> HostCapabilities;
    fn frontmost_surface(&self) -> Result<FrontSurface, HostError>;
    fn monitors(&self) -> Result<Vec<MonitorMetadata>, HostError>;
    fn poll_event(&mut self) -> Result<Option<TriggerEvent>, HostError>;
    fn placement_anchor(&self) -> Result<ScreenPoint, HostError>;
    fn open_preview_window(&self, request: &PreviewWindowRequest) -> Result<(), HostError>;
    fn hide_preview_window(&self, reason: CloseReason) -> Result<(), HostError>;
    fn save_markdown(
        &self,
        document: &ResolvedDocument,
        replacement_markdown: &str,
    ) -> Result<(), HostError>;
}

fn is_windows_drive_path(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/')
}

/// Normalize a raw CLI argument or file-association URI into a local path candidate.
pub fn normalize_entry_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("file://") {
        let decoded = percent_decode(rest);
        if let Some(after_host) = decoded.strip_prefix("localhost/") {
            if is_windows_drive_path(after_host) {
                return Some(PathBuf::from(after_host));
            }
            return Some(PathBuf::from(format!("/{after_host}")));
        }
        if let Some(after_slash) = decoded.strip_prefix('/') {
            if is_windows_drive_path(after_slash) {
                return Some(PathBuf::from(after_slash));
            }
            return Some(PathBuf::from(decoded));
        }
        if is_windows_drive_path(&decoded) {
            return Some(PathBuf::from(decoded));
        }
        return None;
    }
    if trimmed.contains("://") {
        return None;
    }
    Some(PathBuf::from(trimmed))
}

/// Parse positional file arguments passed via CLI invocation or OS file open.
pub fn parse_cli_preview_paths<I, S>(args: I) -> Vec<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut after_double_dash = false;
    let mut paths = Vec::new();
    for arg in args.into_iter().skip(1) {
        let s = arg.as_ref();
        if !after_double_dash && s == "--" {
            after_double_dash = true;
            continue;
        }
        if !after_double_dash && s.starts_with('-') {
            continue;
        }
        if let Some(path) = normalize_entry_path(s) {
            paths.push(path);
        }
    }
    paths
}

pub fn is_accepted_local_markdown_path(path: &Path) -> bool {
    path.is_absolute()
        && path.is_file()
        && path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("md"))
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Shared cross-version / cross-edition trigger mutex backed by an exclusive lock file.
#[derive(Debug)]
pub struct TriggerMutexGuard {
    lock_path: PathBuf,
    _file: File,
}

impl Drop for TriggerMutexGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.lock_path);
    }
}

pub fn try_acquire_trigger_mutex(
    runtime_dir: &Path,
    mutex_name: &str,
) -> Result<Option<TriggerMutexGuard>, std::io::Error> {
    fs::create_dir_all(runtime_dir)?;
    let sanitized = sanitize_token(mutex_name);
    let lock_path = runtime_dir.join(format!("{sanitized}.lock"));
    match OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&lock_path)
    {
        Ok(mut file) => {
            let _ = writeln!(file, "pid={}", std::process::id());
            Ok(Some(TriggerMutexGuard {
                lock_path,
                _file: file,
            }))
        }
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => Ok(None),
        Err(err) => Err(err),
    }
}

/// Single-instance coordinator forwarding CLI/file-association launches to the active primary.
#[derive(Debug)]
pub struct SingleInstancePrimary {
    lock_path: PathBuf,
    inbox_path: PathBuf,
    _lock_file: File,
}

#[derive(Debug)]
pub enum SingleInstanceAcquire {
    Primary(SingleInstancePrimary),
    ForwardedToExisting,
}

impl Drop for SingleInstancePrimary {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.inbox_path);
        let _ = fs::remove_file(&self.lock_path);
    }
}

impl SingleInstancePrimary {
    pub fn drain_forwarded_events(&self) -> Vec<TriggerEvent> {
        let Ok(contents) = fs::read_to_string(&self.inbox_path) else {
            return Vec::new();
        };
        if contents.is_empty() {
            return Vec::new();
        }
        let _ = fs::write(&self.inbox_path, b"");
        contents
            .lines()
            .filter_map(normalize_entry_path)
            .map(TriggerEvent::PreviewRequest)
            .collect()
    }
}

pub fn acquire_single_instance_or_forward(
    runtime_dir: &Path,
    instance_key: &str,
    launch_paths: &[PathBuf],
) -> Result<SingleInstanceAcquire, std::io::Error> {
    fs::create_dir_all(runtime_dir)?;
    let key = sanitize_token(instance_key);
    let lock_path = runtime_dir.join(format!("{key}.instance.lock"));
    let inbox_path = runtime_dir.join(format!("{key}.instance.inbox"));

    match OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&lock_path)
    {
        Ok(mut lock_file) => {
            let _ = writeln!(lock_file, "pid={}", std::process::id());
            Ok(SingleInstanceAcquire::Primary(SingleInstancePrimary {
                lock_path,
                inbox_path,
                _lock_file: lock_file,
            }))
        }
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
            if !launch_paths.is_empty() {
                let mut inbox = OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&inbox_path)?;
                for path in launch_paths {
                    writeln!(inbox, "{}", path.to_string_lossy())?;
                }
            }
            Ok(SingleInstanceAcquire::ForwardedToExisting)
        }
        Err(err) => Err(err),
    }
}

fn sanitize_token(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerScenario {
    pub name: String,
    #[serde(default)]
    pub other_edition_holds_trigger: bool,
    pub steps: Vec<TriggerScenarioStep>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum TriggerScenarioStep {
    Selection {
        selection: SelectionStepInput,
    },
    Key {
        key: KeyStepInput,
    },
    PreviewRequest {
        #[serde(rename = "previewRequest")]
        preview_request: PreviewRequestStepInput,
    },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum SelectionStepInput {
    Unknown {
        state: String,
    },
    Known {
        foreground: String,
        #[serde(rename = "editingText")]
        editing_text: bool,
        items: Vec<SelectionItemInput>,
    },
}

#[derive(Debug, Clone, Deserialize)]
pub struct SelectionItemInput {
    pub path: String,
    pub kind: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct KeyStepInput {
    pub key: String,
    #[serde(default)]
    pub modifiers: Vec<String>,
    #[serde(default)]
    pub repeat: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PreviewRequestStepInput {
    pub uris: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioStepDecision {
    pub step: usize,
    pub outcome: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TriggerScenarioReport {
    pub name: String,
    pub trigger_installed: bool,
    pub file_reads: usize,
    pub decisions: Vec<ScenarioStepDecision>,
}

#[derive(Debug, Default)]
pub struct TriggerDecisionEngine {
    trigger_installed: bool,
    preview_visible: bool,
    selection: Option<(String, bool, Vec<SelectionItemInput>)>,
    pub file_reads: usize,
}

impl TriggerDecisionEngine {
    pub fn new(other_edition_holds_trigger: bool) -> Self {
        Self {
            trigger_installed: !other_edition_holds_trigger,
            preview_visible: false,
            selection: None,
            file_reads: 0,
        }
    }

    pub fn trigger_installed(&self) -> bool {
        self.trigger_installed
    }

    pub fn step(&mut self, step: &TriggerScenarioStep) -> &'static str {
        match step {
            TriggerScenarioStep::Selection { selection } => {
                self.selection = match selection {
                    SelectionStepInput::Unknown { .. } => None,
                    SelectionStepInput::Known {
                        foreground,
                        editing_text,
                        items,
                    } => Some((foreground.clone(), *editing_text, items.clone())),
                };
                "none"
            }
            TriggerScenarioStep::Key { key } => self.handle_key(key),
            TriggerScenarioStep::PreviewRequest { preview_request } => {
                self.handle_preview_request(preview_request)
            }
        }
    }

    fn handle_key(&mut self, key: &KeyStepInput) -> &'static str {
        if !self.trigger_installed {
            return "pass";
        }
        if !key.key.eq_ignore_ascii_case("space") || !key.modifiers.is_empty() || key.repeat {
            return "pass";
        }
        let Some((ref foreground, editing_text, ref items)) = self.selection else {
            return "pass";
        };
        if foreground != "file-manager" || editing_text || items.len() != 1 {
            return "pass";
        }
        let item = &items[0];
        if item.kind != "file"
            || !Path::new(&item.path)
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("md"))
        {
            return "pass";
        }
        if self.preview_visible {
            self.preview_visible = false;
            "close"
        } else {
            self.preview_visible = true;
            "preview"
        }
    }

    fn handle_preview_request(&mut self, req: &PreviewRequestStepInput) -> &'static str {
        if !self.trigger_installed || req.uris.len() != 1 {
            return "forward";
        }
        let Some(local_path) = normalize_entry_path(&req.uris[0]) else {
            return "forward";
        };
        let is_md = local_path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("md"));
        if is_md {
            self.preview_visible = true;
            "preview"
        } else {
            "forward"
        }
    }
}

pub fn evaluate_trigger_scenarios(scenarios: &[TriggerScenario]) -> Vec<TriggerScenarioReport> {
    scenarios
        .iter()
        .map(|scenario| {
            let mut engine = TriggerDecisionEngine::new(scenario.other_edition_holds_trigger);
            let decisions = scenario
                .steps
                .iter()
                .enumerate()
                .map(|(step, item)| ScenarioStepDecision {
                    step,
                    outcome: engine.step(item),
                })
                .collect();
            TriggerScenarioReport {
                name: scenario.name.clone(),
                trigger_installed: engine.trigger_installed(),
                file_reads: engine.file_reads,
                decisions,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::*;

    static SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(label: &str) -> PathBuf {
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "fastmd-platform-{label}-{}-{seq}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[derive(Deserialize)]
    struct ProbeInput {
        op: String,
        #[serde(default)]
        scenarios: Vec<TriggerScenario>,
    }

    #[test]
    fn fastmd_probe() {
        let Ok(in_path) = std::env::var("FASTMD_PROBE_IN") else {
            return;
        };
        let out_path = std::env::var("FASTMD_PROBE_OUT").expect("FASTMD_PROBE_OUT must be set");
        let raw = fs::read_to_string(&in_path).expect("read FASTMD_PROBE_IN");
        let input: ProbeInput = serde_json::from_str(&raw).expect("parse probe input");
        assert_eq!(input.op, "trigger");
        let payload = serde_json::json!({
            "scenarios": evaluate_trigger_scenarios(&input.scenarios),
        });
        fs::write(&out_path, serde_json::to_vec(&payload).expect("serialize probe output"))
            .expect("write FASTMD_PROBE_OUT");
    }

    #[test]
    fn parses_cli_paths_and_file_uris() {
        let args = [
            "fastmd",
            "--verbose",
            "file:///srv/notes/Read%20Me.md",
            "file:///C:/notes/Win%20Doc.md",
            "/srv/notes/plain.md",
        ];
        let parsed = parse_cli_preview_paths(args);
        assert_eq!(
            parsed,
            vec![
                PathBuf::from("/srv/notes/Read Me.md"),
                PathBuf::from("C:/notes/Win Doc.md"),
                PathBuf::from("/srv/notes/plain.md"),
            ]
        );
    }

    #[test]
    fn single_instance_forwards_secondary_paths_and_mutex_excludes_peer() {
        let dir = temp_dir("coord");
        let guard = try_acquire_trigger_mutex(&dir, SHARED_TRIGGER_MUTEX_NAME)
            .expect("mutex io")
            .expect("first holder acquires trigger mutex");
        assert!(try_acquire_trigger_mutex(&dir, SHARED_TRIGGER_MUTEX_NAME)
            .expect("mutex io")
            .is_none());
        drop(guard);
        assert!(try_acquire_trigger_mutex(&dir, SHARED_TRIGGER_MUTEX_NAME)
            .expect("mutex io")
            .is_some());

        let primary = match acquire_single_instance_or_forward(&dir, "fastmd", &[]).expect("primary") {
            SingleInstanceAcquire::Primary(p) => p,
            SingleInstanceAcquire::ForwardedToExisting => panic!("expected primary"),
        };
        let second = acquire_single_instance_or_forward(
            &dir,
            "fastmd",
            &[PathBuf::from("/srv/notes/forwarded.md")],
        )
        .expect("forward");
        assert!(matches!(second, SingleInstanceAcquire::ForwardedToExisting));
        assert_eq!(
            primary.drain_forwarded_events(),
            vec![TriggerEvent::PreviewRequest(PathBuf::from(
                "/srv/notes/forwarded.md"
            ))]
        );
        drop(primary);
        let _ = fs::remove_dir_all(&dir);
    }
}
