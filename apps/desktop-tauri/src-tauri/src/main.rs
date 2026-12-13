#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod document;
mod identity;
mod probe;
mod shell;
mod storage;
mod trigger_runtime;

use std::path::PathBuf;

use fastmd_contracts::wire::{Fingerprint, OpenVia, SaveResult};
use fastmd_platform::{
    acquire_single_instance_or_forward, is_accepted_local_markdown_path, parse_cli_preview_paths,
    SingleInstanceAcquire,
};
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
use fastmd_platform::{try_acquire_trigger_mutex, SHARED_TRIGGER_MUTEX_NAME};
use serde_json::{json, Value};
use shell::{
    BootstrapPayloadDto, CloseRequestDto, DesktopShellState, ShellStateDto, BRIDGE_MESSAGE_EVENT,
    CLOSE_REQUESTED_EVENT, HOST_CAPABILITIES_EVENT, SHELL_STATE_EVENT,
};
use tauri::{Emitter, Manager, State, Window};
use trigger_runtime::{start_platform_runtime, RuntimeBridgeState};

#[tauri::command]
fn bootstrap_shell(state: State<'_, DesktopShellState>) -> BootstrapPayloadDto {
    state.bootstrap()
}

#[tauri::command]
fn set_editing_state(
    editing: bool,
    state: State<'_, DesktopShellState>,
    runtime: State<'_, RuntimeBridgeState>,
) {
    state.set_editing(editing);
    runtime.mark_preview_editing(editing);
}

#[tauri::command]
fn adjust_width_tier(
    delta: i8,
    window: Window,
    state: State<'_, DesktopShellState>,
) -> Option<ShellStateDto> {
    let next = state.adjust_width_tier(delta)?;
    let _ = window.emit(SHELL_STATE_EVENT, &next);
    Some(next)
}

#[tauri::command]
fn toggle_background_mode(
    window: Window,
    state: State<'_, DesktopShellState>,
) -> Option<ShellStateDto> {
    let next = state.toggle_background_mode()?;
    let _ = window.emit(SHELL_STATE_EVENT, &next);
    Some(next)
}

#[tauri::command]
fn request_preview_close(
    reason: String,
    window: Window,
    state: State<'_, DesktopShellState>,
    runtime: State<'_, RuntimeBridgeState>,
) {
    if state.request_close() {
        runtime.mark_preview_hidden();
        let _ = window.hide();
        let _ = window.emit(CLOSE_REQUESTED_EVENT, CloseRequestDto { reason });
    }
}

#[tauri::command]
fn start_preview_window_drag(window: Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn fastmd_bridge_message(
    message: Value,
    state: State<'_, DesktopShellState>,
) -> Result<Value, String> {
    let mut inner = state.0.lock().map_err(|_| "shell state poisoned".to_string())?;
    inner.bridge.dispatch_message(&message)
}

#[tauri::command]
fn apply_diagram_patch(
    document_id: String,
    expected_fingerprint: Fingerprint,
    patch: Value,
    state: State<'_, DesktopShellState>,
) -> Result<SaveResult, String> {
    state.apply_diagram_patch(&document_id, expected_fingerprint, &patch)
}

#[tauri::command]
fn open_recent_entry(
    entry_id: String,
    window: Window,
    state: State<'_, DesktopShellState>,
) -> Result<BootstrapPayloadDto, String> {
    let payload = state.open_recent_entry(&entry_id)?;
    let _ = window.emit(SHELL_STATE_EVENT, &payload.shell_state);
    if let Ok(inner) = state.0.lock() {
        if let Some(ref evt) = inner.last_opened_bridge_event {
            let _ = window.emit(BRIDGE_MESSAGE_EVENT, evt);
        }
    }
    Ok(payload)
}

fn maybe_run_smoke_check(
    args: &[String],
    product_name: &str,
    identifier: &str,
    version: &str,
) -> Option<i32> {
    let pos = args.iter().position(|a| a == "--smoke-check")?;
    let target = args.get(pos + 1).map(PathBuf::from);
    let Some(path) = target else {
        eprintln!("--smoke-check requires a markdown file path");
        return Some(2);
    };
    let smoke_dir = std::env::temp_dir().join(format!(
        "fastmd-smoke-{}-{}",
        std::process::id(),
        identity::host_platform_key()
    ));
    let _ = std::fs::remove_dir_all(&smoke_dir);
    let _ = std::fs::create_dir_all(&smoke_dir);
    let shell_state = DesktopShellState::new(&smoke_dir);
    let result = shell_state.open_document(&path, OpenVia::ExplicitPath);
    let code = match result {
        Ok(boot) => {
            let mut report = json!({
                "ok": true,
                "productName": product_name,
                "identifier": identifier,
                "version": version,
                "platform": identity::host_platform_key(),
                "documentId": boot.shell_state.document_id,
                "title": boot.shell_state.document_title,
                "bytes": boot.shell_state.markdown.len(),
                "fingerprint": boot.shell_state.fingerprint,
                "canPersistPreviewEdits": boot.host_capabilities.can_persist_preview_edits,
            });
            if let Some(patch_pos) = args.iter().position(|a| a == "--smoke-patch-json") {
                if let (Some(patch_json), Some(doc_id), Some(fp)) = (
                    args.get(patch_pos + 1),
                    boot.shell_state.document_id.as_deref(),
                    boot.shell_state.fingerprint,
                ) {
                    match serde_json::from_str::<Value>(patch_json)
                        .map_err(|e| e.to_string())
                        .and_then(|patch| shell_state.apply_diagram_patch(doc_id, fp, &patch))
                    {
                        Ok(save) => {
                            report["patchStatus"] = json!(save.status);
                            report["patchFingerprint"] = json!(save.fingerprint);
                        }
                        Err(err) => {
                            report["ok"] = json!(false);
                            report["patchError"] = json!(err);
                        }
                    }
                }
            }
            println!("{}", serde_json::to_string(&report).unwrap_or_default());
            if report["ok"].as_bool() == Some(true) {
                0
            } else {
                1
            }
        }
        Err(err) => {
            eprintln!("smoke-check open failed: {err}");
            1
        }
    };
    let _ = std::fs::remove_dir_all(&smoke_dir);
    Some(code)
}

fn main() {
    let context = tauri::generate_context!();
    let product_name = context
        .config()
        .product_name
        .clone()
        .unwrap_or_else(|| "FastMD".to_string());
    let identifier = context.config().identifier.clone();
    let version = context
        .config()
        .version
        .clone()
        .unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_string());

    let raw_args: Vec<String> = std::env::args().collect();
    if let Some(code) = maybe_run_smoke_check(&raw_args, &product_name, &identifier, &version) {
        std::process::exit(code);
    }

    let runtime_dir = identity::default_runtime_dir();
    let cli_paths = parse_cli_preview_paths(raw_args.iter());
    let instance_key = format!("fastmd-instance-{identifier}");

    let Ok(SingleInstanceAcquire::Primary(primary_instance)) =
        acquire_single_instance_or_forward(&runtime_dir, &instance_key, &cli_paths)
    else {
        return;
    };

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    let _trigger_mutex =
        try_acquire_trigger_mutex(&runtime_dir, SHARED_TRIGGER_MUTEX_NAME)
            .ok()
            .flatten();

    let data_dir = identity::default_app_data_dir(&product_name);
    let shell_state = DesktopShellState::new(&data_dir);

    for path in cli_paths {
        if is_accepted_local_markdown_path(&path) {
            let _ = shell_state.open_document(&path, OpenVia::ExplicitPath);
            break;
        }
    }

    let runtime_dir_for_setup = runtime_dir.clone();
    let app = tauri::Builder::default()
        .manage(shell_state)
        .manage(RuntimeBridgeState::default())
        .invoke_handler(tauri::generate_handler![
            bootstrap_shell,
            set_editing_state,
            adjust_width_tier,
            toggle_background_mode,
            request_preview_close,
            start_preview_window_drag,
            fastmd_bridge_message,
            apply_diagram_patch,
            open_recent_entry,
        ])
        .setup(move |app| {
            let shell = app.state::<DesktopShellState>();
            let (visible, shell_dto, caps_dto, bridge_evt) = {
                let guard = shell.0.lock().expect("shell state");
                (
                    guard.visible,
                    guard.shell_state.clone(),
                    guard.capabilities.clone(),
                    guard.last_opened_bridge_event.clone(),
                )
            };
            if let Some(window) = app.get_webview_window("preview") {
                let _ = window.emit(SHELL_STATE_EVENT, &shell_dto);
                let _ = window.emit(HOST_CAPABILITIES_EVENT, &caps_dto);
                if let Some(evt) = bridge_evt {
                    let _ = window.emit(BRIDGE_MESSAGE_EVENT, &evt);
                }
                if visible {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            start_platform_runtime(app.handle(), runtime_dir_for_setup, primary_instance);
            Ok(())
        })
        .build(context)
        .expect("build tauri shell");

    app.run(|_, _| {});
}
