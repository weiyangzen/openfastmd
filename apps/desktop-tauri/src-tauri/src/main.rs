#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod document;
mod identity;
mod probe;
mod shell;
mod storage;

use fastmd_contracts::wire::{Fingerprint, OpenVia, SaveResult};
use fastmd_platform::{
    acquire_single_instance_or_forward, is_accepted_local_markdown_path, parse_cli_preview_paths,
    try_acquire_trigger_mutex, SingleInstanceAcquire, SHARED_TRIGGER_MUTEX_NAME,
};
use serde_json::Value;
use shell::{
    BootstrapPayloadDto, CloseRequestDto, DesktopShellState, ShellStateDto,
    BRIDGE_MESSAGE_EVENT, CLOSE_REQUESTED_EVENT, HOST_CAPABILITIES_EVENT, SHELL_STATE_EVENT,
};
use tauri::{Emitter, Manager, State, Window};

#[tauri::command]
fn bootstrap_shell(state: State<'_, DesktopShellState>) -> BootstrapPayloadDto {
    state.bootstrap()
}

#[tauri::command]
fn set_editing_state(editing: bool, state: State<'_, DesktopShellState>) {
    state.set_editing(editing);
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
) {
    if state.request_close() {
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

fn main() {
    let runtime_dir = identity::default_runtime_dir();
    let cli_paths = parse_cli_preview_paths(std::env::args());

    let Ok(SingleInstanceAcquire::Primary(_instance_guard)) =
        acquire_single_instance_or_forward(&runtime_dir, "fastmd-desktop-tauri", &cli_paths)
    else {
        return;
    };

    let _trigger_mutex =
        try_acquire_trigger_mutex(&runtime_dir, SHARED_TRIGGER_MUTEX_NAME).ok().flatten();

    let data_dir = identity::default_app_data_dir("fastmd");
    let shell_state = DesktopShellState::new(&data_dir);

    for path in cli_paths {
        if is_accepted_local_markdown_path(&path) {
            let _ = shell_state.open_document(&path, OpenVia::ExplicitPath);
            break;
        }
    }

    let app = tauri::Builder::default()
        .manage(shell_state)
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
        .setup(|app| {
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
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("build tauri shell");

    app.run(|_, _| {});
}
