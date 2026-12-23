#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod document;
mod identity;
mod pdf_export;
mod placement;
mod probe;
mod registry;
mod registry_commands;
mod save_dialog;
mod shell;
mod storage;
mod trigger_runtime;

use std::path::PathBuf;

use fastmd_contracts::shell_v2::{
    AcceptedAck, LaunchKind, LayoutAck, OpenNestedAck, PinAck, SaveCopyAck, ShellErrorCode,
    ShellReply,
};
use fastmd_contracts::wire::{Fingerprint, OpenVia, SaveResult};
use fastmd_platform::{
    acquire_single_instance_or_forward, is_accepted_local_markdown_path, parse_cli_preview_paths,
    SingleInstanceAcquire,
};
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
use fastmd_platform::{try_acquire_trigger_mutex, SHARED_TRIGGER_MUTEX_NAME};
use registry::{OpenedWindowPlan, WindowRegistry};
use save_dialog::prompt_save_copy_destination;
use serde_json::{json, Value};
use shell::{
    BootstrapPayloadDto, CloseRequestDto, BRIDGE_MESSAGE_EVENT, CLOSE_REQUESTED_EVENT,
    HOST_CAPABILITIES_EVENT, SHELL_STATE_EVENT,
};
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, State, WebviewUrl,
    WebviewWindowBuilder, Window, WindowEvent,
};
use trigger_runtime::{start_platform_runtime, sync_trigger_visibility, RuntimeBridgeState};

fn monitor_work_area_logical(monitor: &tauri::Monitor) -> placement::LogicalRect {
    let scale = monitor.scale_factor().max(1.0);
    let area = monitor.work_area();
    placement::LogicalRect {
        x: area.position.x as f64 / scale,
        y: area.position.y as f64 / scale,
        width: area.size.width as f64 / scale,
        height: area.size.height as f64 / scale,
    }
}

pub(crate) fn spawn_or_show_window(
    app: &AppHandle,
    plan: &OpenedWindowPlan,
    anchor_parent: Option<&Window>,
    should_focus: bool,
) -> Result<(), ShellErrorCode> {
    let target = EventTarget::webview_window(&plan.label);
    let win = if let Some(existing) = app.get_webview_window(&plan.label) {
        existing
    } else {
        let requested_width = plan
            .bootstrap
            .shell_state
            .width_tiers
            .get(plan.bootstrap.shell_state.selected_width_tier_index)
            .copied()
            .unwrap_or(960) as f64;
        let fallback_work = placement::LogicalRect {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        };
        let work_area = anchor_parent
            .and_then(|parent| parent.current_monitor().ok().flatten())
            .or_else(|| app.primary_monitor().ok().flatten())
            .map(|m| monitor_work_area_logical(&m))
            .unwrap_or(fallback_work);
        let optical = placement::optical_preview_rect(work_area, requested_width);
        let mut builder =
            WebviewWindowBuilder::new(app, &plan.label, WebviewUrl::App("index.html".into()))
                .title(&plan.bootstrap.shell_state.document_title)
                .inner_size(optical.width, optical.height)
                .visible(false)
                .decorations(false)
                .resizable(true)
                .always_on_top(false);

        if let Some(parent) = anchor_parent {
            if let Ok(pos) = parent.outer_position() {
                let scale = parent.scale_factor().unwrap_or(1.0).max(1.0);
                let logical_x = (pos.x as f64 / scale) + 28.0;
                let logical_y = (pos.y as f64 / scale) + 28.0;
                builder = builder.position(logical_x, logical_y);
            } else {
                builder = builder.position(optical.x, optical.y);
            }
        } else {
            builder = builder.position(optical.x, optical.y);
        }

        builder.build().map_err(|_| ShellErrorCode::Io)?
    };

    let _ = app.emit_to(target.clone(), SHELL_STATE_EVENT, &plan.bootstrap.shell_state);
    let _ = app.emit_to(
        target.clone(),
        HOST_CAPABILITIES_EVENT,
        &plan.bootstrap.host_capabilities,
    );
    if let Some(ref evt) = plan.bridge_event {
        let _ = app.emit_to(target, BRIDGE_MESSAGE_EVENT, evt);
    }
    let _ = win.show();
    if should_focus {
        let _ = win.set_focus();
    }
    Ok(())
}

#[tauri::command]
fn bootstrap_shell(window: Window, state: State<'_, WindowRegistry>) -> BootstrapPayloadDto {
    state.bootstrap_for(window.label())
}

#[tauri::command]
fn reader_ready(
    window: Window,
    request: Value,
    state: State<'_, WindowRegistry>,
) -> ShellReply<AcceptedAck> {
    state.reader_ready(window.label(), &request)
}

#[tauri::command]
fn set_editing_state(
    window: Window,
    request: Value,
    state: State<'_, WindowRegistry>,
    runtime: State<'_, RuntimeBridgeState>,
) -> ShellReply<AcceptedAck> {
    let reply = state.set_editing_state(window.label(), &request);
    let editing = request
        .get("editing")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    runtime.mark_preview_editing(editing);
    sync_trigger_visibility(&state, &runtime);
    reply
}

#[tauri::command]
fn adjust_width_tier(
    window: Window,
    request: Value,
    state: State<'_, WindowRegistry>,
) -> ShellReply<LayoutAck> {
    let reply = state.adjust_width_tier(window.label(), &request);
    if let ShellReply::Ok { ref value, .. } = reply {
        let requested_width = f64::from(value.actual_width);
        let scale = window.scale_factor().unwrap_or(1.0).max(1.0);
        let work_area = window
            .current_monitor()
            .ok()
            .flatten()
            .map(|m| monitor_work_area_logical(&m))
            .unwrap_or(placement::LogicalRect {
                x: 0.0,
                y: 0.0,
                width: 1440.0,
                height: 900.0,
            });
        let current = match (window.outer_position(), window.inner_size()) {
            (Ok(pos), Ok(size)) => placement::LogicalRect {
                x: pos.x as f64 / scale,
                y: pos.y as f64 / scale,
                width: size.width as f64 / scale,
                height: size.height as f64 / scale,
            },
            _ => placement::optical_preview_rect(work_area, requested_width),
        };
        let next = placement::centered_resize_rect(current, requested_width, work_area);
        let _ = window.set_size(LogicalSize::new(next.width, next.height));
        let _ = window.set_position(LogicalPosition::new(next.x, next.y));
    }
    reply
}

#[tauri::command]
fn toggle_background_mode(
    window: Window,
    request: Value,
    state: State<'_, WindowRegistry>,
) -> ShellReply<LayoutAck> {
    state.toggle_background_mode(window.label(), &request)
}

#[tauri::command]
fn set_pinned(
    window: Window,
    request: Value,
    state: State<'_, WindowRegistry>,
    runtime: State<'_, RuntimeBridgeState>,
) -> ShellReply<PinAck> {
    let label = window.label().to_string();
    let reply = state.set_pinned(&label, &request, |desired, prev| {
        if window.set_always_on_top(desired).is_err() {
            let _ = window.set_always_on_top(prev);
            return Err(ShellErrorCode::Unsupported);
        }
        if !desired {
            // Once the window manager accepts unpinning, do not fail on asynchronous property lag.
            return Ok(false);
        }
        match window.is_always_on_top() {
            Ok(true) => Ok(true),
            _ => {
                let _ = window.set_always_on_top(prev);
                Err(ShellErrorCode::Unsupported)
            }
        }
    });
    sync_trigger_visibility(&state, &runtime);
    reply
}

#[tauri::command]
fn open_nested_markdown(
    app: AppHandle,
    window: Window,
    request: Value,
    state: State<'_, WindowRegistry>,
) -> ShellReply<OpenNestedAck> {
    let label = window.label().to_string();
    state.open_nested_markdown(&label, &request, |plan| {
        spawn_or_show_window(&app, plan, Some(&window), true)
    })
}

#[tauri::command]
fn save_copy(
    window: Window,
    request: Value,
    state: State<'_, WindowRegistry>,
) -> ShellReply<SaveCopyAck> {
    let label = window.label().to_string();
    state.save_copy(&label, &request, |suggested_name, media_type, initial_dir| {
        prompt_save_copy_destination(&window, suggested_name, media_type, initial_dir)
    })
}

#[tauri::command]
fn export_pdf(
    window: Window,
    html: String,
    suggested_name: String,
    state: State<'_, WindowRegistry>,
) -> Value {
    let label = window.label();
    let source = state.document_path_for(label);
    let initial_dir = state.document_dir_for(label);
    pdf_export::export_html_to_pdf(
        &window,
        &html,
        &suggested_name,
        initial_dir.as_deref(),
        source.as_deref(),
    )
}

#[tauri::command]
fn read_local_asset(
    window: Window,
    relative_path: String,
    limit: Option<usize>,
    state: State<'_, WindowRegistry>,
) -> Value {
    let Some(dir) = state.document_dir_for(window.label()) else {
        return json!({ "ok": false });
    };
    pdf_export::read_local_asset_for_dir(&dir, &relative_path, limit.unwrap_or(2_000_001))
}

#[tauri::command]
fn reveal_in_file_manager(path: String) -> Value {
    pdf_export::reveal_path_in_file_manager(&path)
}

#[tauri::command]
fn request_preview_close(
    app: AppHandle,
    window: Window,
    request: Value,
    state: State<'_, WindowRegistry>,
    runtime: State<'_, RuntimeBridgeState>,
) -> ShellReply<AcceptedAck> {
    let label = window.label().to_string();
    let (reply, should_close, reason) = state.request_preview_close(&label, &request);
    if should_close {
        let target = EventTarget::webview_window(&label);
        if let Some(r) = reason {
            let _ = app.emit_to(
                target,
                CLOSE_REQUESTED_EVENT,
                CloseRequestDto {
                    reason: r.as_str().to_string(),
                },
            );
        }
        if label == "preview" {
            let _ = window.hide();
        } else {
            let _ = window.close();
        }
        sync_trigger_visibility(&state, &runtime);
    }
    reply
}

#[tauri::command]
fn start_preview_window_drag(window: Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
fn fastmd_bridge_message(
    app: AppHandle,
    window: Window,
    message: Value,
    state: State<'_, WindowRegistry>,
) -> Result<Value, String> {
    let label = window.label().to_string();
    let reply = state.handle_bridge_message(&label, &message)?;
    if message.get("type").and_then(Value::as_str) == Some("saveDocument")
        && reply.pointer("/payload/status").and_then(Value::as_str) == Some("saved")
    {
        if let Some(shell_state) = state.shell_state_for(&label) {
            let _ = app.emit_to(EventTarget::webview_window(&label), SHELL_STATE_EVENT, &shell_state);
        }
    }
    Ok(reply)
}

#[tauri::command]
fn apply_diagram_patch(
    app: AppHandle,
    window: Window,
    document_id: String,
    expected_fingerprint: Fingerprint,
    patch: Value,
    state: State<'_, WindowRegistry>,
) -> Result<SaveResult, String> {
    let label = window.label().to_string();
    let res = state.apply_diagram_patch(&label, &document_id, expected_fingerprint, &patch)?;
    if res.status == fastmd_contracts::wire::SaveStatus::Saved {
        if let Some(shell_state) = state.shell_state_for(&label) {
            let _ = app.emit_to(EventTarget::webview_window(&label), SHELL_STATE_EVENT, &shell_state);
        }
    }
    Ok(res)
}

#[tauri::command]
fn open_recent_entry(
    app: AppHandle,
    window: Window,
    entry_id: String,
    state: State<'_, WindowRegistry>,
) -> Result<BootstrapPayloadDto, String> {
    let plan = state.open_recent_entry(&entry_id)?;
    let _ = spawn_or_show_window(&app, &plan, Some(&window), true);
    Ok(plan.bootstrap)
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
    let registry = WindowRegistry::new(&smoke_dir);
    let result = registry.open_root(
        Some("preview"),
        &path,
        OpenVia::ExplicitPath,
        LaunchKind::Explicit,
    );
    let code = match result {
        Ok(plan) => {
            let boot = plan.bootstrap;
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
                        .and_then(|patch| registry.apply_diagram_patch(&plan.label, doc_id, fp, &patch))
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
    let registry = WindowRegistry::new(&data_dir);

    let mut initial_plan = None;
    for path in cli_paths {
        if is_accepted_local_markdown_path(&path) {
            if let Ok(plan) = registry.open_root(
                Some("preview"),
                &path,
                OpenVia::ExplicitPath,
                LaunchKind::Explicit,
            ) {
                initial_plan = Some(plan);
                break;
            }
        }
    }

    let runtime_dir_for_setup = runtime_dir.clone();
    let app = tauri::Builder::default()
        .manage(registry)
        .manage(RuntimeBridgeState::default())
        .on_window_event(|window, event| {
            let label = window.label();
            let reg = window.state::<WindowRegistry>();
            let runtime = window.state::<RuntimeBridgeState>();
            match event {
                WindowEvent::Focused(true) => {
                    reg.on_window_focused(label);
                }
                WindowEvent::CloseRequested { api, .. } => {
                    if !reg.can_close_window(label) {
                        api.prevent_close();
                    }
                }
                WindowEvent::Destroyed => {
                    reg.on_window_destroyed(label);
                    sync_trigger_visibility(&reg, &runtime);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap_shell,
            reader_ready,
            set_editing_state,
            adjust_width_tier,
            toggle_background_mode,
            set_pinned,
            open_nested_markdown,
            save_copy,
            export_pdf,
            read_local_asset,
            reveal_in_file_manager,
            request_preview_close,
            start_preview_window_drag,
            fastmd_bridge_message,
            apply_diagram_patch,
            open_recent_entry,
        ])
        .setup(move |app| {
            if let Some(plan) = initial_plan {
                let _ = spawn_or_show_window(app.handle(), &plan, None, true);
            } else {
                let reg = app.state::<WindowRegistry>();
                let boot = reg.bootstrap_for("preview");
                let target = EventTarget::webview_window("preview");
                let _ = app.emit_to(target.clone(), SHELL_STATE_EVENT, &boot.shell_state);
                let _ = app.emit_to(target, HOST_CAPABILITIES_EVENT, &boot.host_capabilities);
            }
            start_platform_runtime(app.handle(), runtime_dir_for_setup, primary_instance);
            Ok(())
        })
        .build(context)
        .expect("build tauri shell");

    app.run(|_, _| {});
}
