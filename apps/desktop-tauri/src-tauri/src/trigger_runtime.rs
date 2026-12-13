use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use fastmd_contracts::wire::OpenVia;
use fastmd_platform::{is_accepted_local_markdown_path, SingleInstancePrimary, TriggerEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::shell::{
    CloseRequestDto, DesktopShellState, BRIDGE_MESSAGE_EVENT, CLOSE_REQUESTED_EVENT,
    SHELL_STATE_EVENT,
};

#[cfg(target_os = "windows")]
use fastmd_platform::TriggerSource;
#[cfg(target_os = "windows")]
use fastmd_platform_windows::{ExplorerSelectionCache, WindowsTriggerSource};

#[cfg(target_os = "linux")]
use fastmd_platform_linux_nautilus::{
    DisplayServerKind, LinuxTriggerMode, NautilusTriggerSource, PreviewDispatchOutcome,
    SessionContext, SystemPreviewerProcessForwarder, NAUTILUS_PREVIEWER2_BUS_NAME,
    NAUTILUS_PREVIEWER2_INTERFACE, NAUTILUS_PREVIEWER2_OBJECT_PATH, NAUTILUS_PREVIEWER_BUS_NAME,
    NAUTILUS_PREVIEWER_INTERFACE, NAUTILUS_PREVIEWER_OBJECT_PATH, TARGET_DESKTOP,
    TARGET_DISTRO_NAME, TARGET_DISTRO_VERSION_PREFIX,
};

#[derive(Default)]
pub struct RuntimeBridgeState {
    #[cfg(target_os = "windows")]
    win_cache: Mutex<Option<Arc<ExplorerSelectionCache>>>,
    #[cfg(target_os = "linux")]
    nautilus: Mutex<Option<Arc<Mutex<NautilusTriggerSource<SystemPreviewerProcessForwarder>>>>>,
    #[cfg(target_os = "linux")]
    _dbus_guards: Mutex<Vec<LinuxDbusHandles>>,
}

#[cfg(target_os = "linux")]
struct LinuxDbusHandles {
    _conn: gio::DBusConnection,
    _owner_v1: gio::OwnerId,
    _owner_v2: gio::OwnerId,
    _reg_v1: gio::RegistrationId,
    _reg_v2: gio::RegistrationId,
}

#[cfg(target_os = "linux")]
unsafe impl Send for LinuxDbusHandles {}

impl RuntimeBridgeState {
    pub fn mark_preview_hidden(&self) {
        #[cfg(target_os = "windows")]
        if let Ok(guard) = self.win_cache.lock() {
            if let Some(cache) = guard.as_ref() {
                cache.set_preview_visible(false);
            }
        }
        #[cfg(target_os = "linux")]
        if let Ok(guard) = self.nautilus.lock() {
            if let Some(src) = guard.as_ref() {
                if let Ok(mut nautilus) = src.lock() {
                    nautilus.clear_active_preview();
                }
            }
        }
    }

    pub fn mark_preview_editing(&self, _editing: bool) {
        #[cfg(target_os = "windows")]
        if let Ok(guard) = self.win_cache.lock() {
            if let Some(cache) = guard.as_ref() {
                cache.set_preview_editing(_editing);
            }
        }
    }
}

pub fn dispatch_open_to_window(app: &AppHandle, path: &Path, via: OpenVia) -> bool {
    if !is_accepted_local_markdown_path(path) {
        return false;
    }
    let state = app.state::<DesktopShellState>();
    let Ok(payload) = state.open_document(path, via) else {
        return false;
    };
    let bridge_evt = state
        .0
        .lock()
        .ok()
        .and_then(|inner| inner.last_opened_bridge_event.clone());
    let app_main = app.clone();
    let shell_state = payload.shell_state;
    let should_focus = via != OpenVia::Space;
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = app_main.get_webview_window("preview") {
            let _ = window.emit(SHELL_STATE_EVENT, &shell_state);
            if let Some(evt) = bridge_evt {
                let _ = window.emit(BRIDGE_MESSAGE_EVENT, &evt);
            }
            let _ = window.show();
            if should_focus {
                let _ = window.set_focus();
            }
            #[cfg(target_os = "windows")]
            if let Ok(guard) = app_main.state::<RuntimeBridgeState>().win_cache.lock() {
                if let Some(cache) = guard.as_ref() {
                    cache.set_preview_visible(true);
                    cache.set_foreground_self_preview(should_focus);
                }
            }
        }
    });
    true
}

pub fn dispatch_close_to_window(app: &AppHandle, reason: &str) -> bool {
    let state = app.state::<DesktopShellState>();
    if !state.request_close() {
        return false;
    }
    let app_main = app.clone();
    let reason_owned = reason.to_string();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = app_main.get_webview_window("preview") {
            let _ = window.hide();
            let _ = window.emit(
                CLOSE_REQUESTED_EVENT,
                CloseRequestDto {
                    reason: reason_owned,
                },
            );
        }
    });
    true
}

pub fn start_platform_runtime(
    app: &AppHandle,
    _runtime_dir: PathBuf,
    primary: SingleInstancePrimary,
) {
    #[cfg(target_os = "windows")]
    start_windows_runtime(app, primary);

    #[cfg(target_os = "linux")]
    start_linux_runtime(app, _runtime_dir, primary);

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        spawn_forwarder_pump(app.clone(), primary);
    }
}

fn spawn_forwarder_pump(app: AppHandle, primary: SingleInstancePrimary) {
    let _ = thread::Builder::new()
        .name("fastmd-instance-forwarder".to_string())
        .spawn(move || loop {
            for event in primary.drain_forwarded_events() {
                if let TriggerEvent::PreviewRequest(path) = event {
                    let _ = dispatch_open_to_window(&app, &path, OpenVia::ExplicitPath);
                }
            }
            thread::sleep(Duration::from_millis(50));
        });
}

#[cfg(target_os = "windows")]
fn start_windows_runtime(app: &AppHandle, primary: SingleInstancePrimary) {
    let app_handle = app.clone();
    match WindowsTriggerSource::start_live() {
        Ok(mut trigger) => {
            let cache = trigger.cache_arc();
            if let Ok(mut slot) = app.state::<RuntimeBridgeState>().win_cache.lock() {
                *slot = Some(Arc::clone(&cache));
            }
            let _ = thread::Builder::new()
                .name("fastmd-windows-trigger-pump".to_string())
                .spawn(move || loop {
                    while let Ok(Some(event)) = trigger.poll_event() {
                        match event {
                            TriggerEvent::PreviewRequest(path) => {
                                let opened =
                                    dispatch_open_to_window(&app_handle, &path, OpenVia::Space);
                                cache.set_preview_visible(opened);
                                cache.set_foreground_self_preview(opened);
                            }
                            TriggerEvent::Close => {
                                if dispatch_close_to_window(&app_handle, "space-toggle") {
                                    cache.set_preview_visible(false);
                                }
                            }
                        }
                    }
                    for event in primary.drain_forwarded_events() {
                        if let TriggerEvent::PreviewRequest(path) = event {
                            let opened = dispatch_open_to_window(
                                &app_handle,
                                &path,
                                OpenVia::ExplicitPath,
                            );
                            cache.set_preview_visible(opened);
                        }
                    }
                    thread::sleep(Duration::from_millis(20));
                });
        }
        Err(_) => spawn_forwarder_pump(app_handle, primary),
    }
}

#[cfg(target_os = "linux")]
fn detect_linux_session_context() -> SessionContext {
    let session_type = std::env::var("XDG_SESSION_TYPE").unwrap_or_default();
    let display_server = if session_type.eq_ignore_ascii_case("x11") {
        DisplayServerKind::X11
    } else if session_type.eq_ignore_ascii_case("wayland")
        || std::env::var_os("WAYLAND_DISPLAY").is_some()
    {
        DisplayServerKind::Wayland
    } else {
        DisplayServerKind::X11
    };
    let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_else(|_| TARGET_DESKTOP.to_string());
    SessionContext {
        distro_name: TARGET_DISTRO_NAME.to_string(),
        distro_version: TARGET_DISTRO_VERSION_PREFIX.to_string(),
        desktop,
        display_server,
    }
}

#[cfg(target_os = "linux")]
const PREVIEWER_V1_XML: &str = r#"
<node>
  <interface name="org.gnome.NautilusPreviewer">
    <method name="ShowFile">
      <arg type="s" name="uri" direction="in"/>
      <arg type="i" name="xid" direction="in"/>
      <arg type="b" name="closeIfAlreadyShown" direction="in"/>
    </method>
    <method name="Close"/>
  </interface>
</node>
"#;

#[cfg(target_os = "linux")]
const PREVIEWER_V2_XML: &str = r#"
<node>
  <interface name="org.gnome.NautilusPreviewer2">
    <method name="ShowFile">
      <arg type="s" name="uri" direction="in"/>
      <arg type="s" name="parentHandle" direction="in"/>
      <arg type="b" name="closeIfAlreadyShown" direction="in"/>
    </method>
    <method name="ShowFiles">
      <arg type="as" name="uris" direction="in"/>
      <arg type="b" name="closeIfAlreadyShown" direction="in"/>
    </method>
    <method name="Close"/>
  </interface>
</node>
"#;

#[cfg(target_os = "linux")]
fn apply_nautilus_outcome(app: &AppHandle, outcome: PreviewDispatchOutcome) {
    match outcome {
        PreviewDispatchOutcome::Preview(path) => {
            let _ = dispatch_open_to_window(app, &path, OpenVia::Space);
        }
        PreviewDispatchOutcome::Close => {
            let _ = dispatch_close_to_window(app, "space-toggle");
        }
        PreviewDispatchOutcome::Forward { .. } => {}
    }
}

#[cfg(target_os = "linux")]
fn start_linux_runtime(app: &AppHandle, runtime_dir: PathBuf, primary: SingleInstancePrimary) {
    spawn_forwarder_pump(app.clone(), primary);

    let session = detect_linux_session_context();
    let Ok(trigger) = NautilusTriggerSource::with_runtime_mutex(
        session,
        LinuxTriggerMode::NautilusPreviewer,
        &runtime_dir,
        true,
    ) else {
        return;
    };
    let trigger = Arc::new(Mutex::new(trigger));
    if let Ok(mut slot) = app.state::<RuntimeBridgeState>().nautilus.lock() {
        *slot = Some(Arc::clone(&trigger));
    }

    let Ok(conn) = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE) else {
        return;
    };
    let Ok(node_v1) = gio::DBusNodeInfo::for_xml(PREVIEWER_V1_XML) else {
        return;
    };
    let Ok(node_v2) = gio::DBusNodeInfo::for_xml(PREVIEWER_V2_XML) else {
        return;
    };
    let (Some(iface_v1), Some(iface_v2)) = (
        node_v1.lookup_interface(NAUTILUS_PREVIEWER_INTERFACE),
        node_v2.lookup_interface(NAUTILUS_PREVIEWER2_INTERFACE),
    ) else {
        return;
    };

    let t1 = Arc::clone(&trigger);
    let app1 = app.clone();
    let Ok(reg_v1) = conn.register_object(
        NAUTILUS_PREVIEWER_OBJECT_PATH,
        &iface_v1,
        move |_conn, _sender, _path, _iface, method, params, invocation| {
            let outcome = match method {
                "ShowFile" => {
                    let uri = params.child_value(0).get::<String>().unwrap_or_default();
                    let xid = params.child_value(1).get::<i32>().unwrap_or(0);
                    let close_if = params.child_value(2).get::<bool>().unwrap_or(false);
                    t1.lock()
                        .ok()
                        .map(|mut s| s.handle_dbus_show_file(&uri, xid, close_if))
                }
                "Close" => t1.lock().ok().map(|mut s| s.handle_dbus_close()),
                _ => None,
            };
            if let Some(outcome) = outcome {
                apply_nautilus_outcome(&app1, outcome);
            }
            invocation.return_value(None);
        },
        |_conn, _sender, _path, _iface, _prop| glib::Variant::from(0u32),
        |_conn, _sender, _path, _iface, _prop, _val| false,
    ) else {
        return;
    };

    let t2 = Arc::clone(&trigger);
    let app2 = app.clone();
    let Ok(reg_v2) = conn.register_object(
        NAUTILUS_PREVIEWER2_OBJECT_PATH,
        &iface_v2,
        move |_conn, _sender, _path, _iface, method, params, invocation| {
            let outcome = match method {
                "ShowFile" => {
                    let uri = params.child_value(0).get::<String>().unwrap_or_default();
                    let close_if = params.child_value(2).get::<bool>().unwrap_or(false);
                    t2.lock()
                        .ok()
                        .map(|mut s| s.handle_dbus_show_file(&uri, 0, close_if))
                }
                "ShowFiles" => {
                    let uris = params.child_value(0).get::<Vec<String>>().unwrap_or_default();
                    let close_if = params.child_value(1).get::<bool>().unwrap_or(false);
                    t2.lock()
                        .ok()
                        .map(|mut s| s.handle_dbus_show_files(&uris, close_if))
                }
                "Close" => t2.lock().ok().map(|mut s| s.handle_dbus_close()),
                _ => None,
            };
            if let Some(outcome) = outcome {
                apply_nautilus_outcome(&app2, outcome);
            }
            invocation.return_value(None);
        },
        |_conn, _sender, _path, _iface, _prop| glib::Variant::from(0u32),
        |_conn, _sender, _path, _iface, _prop, _val| false,
    ) else {
        return;
    };

    let owner_v1 = gio::bus_own_name_on_connection(
        &conn,
        NAUTILUS_PREVIEWER_BUS_NAME,
        gio::BusNameOwnerFlags::NONE,
        |_conn, _name| {},
        |_conn, _name| {},
    );
    let owner_v2 = gio::bus_own_name_on_connection(
        &conn,
        NAUTILUS_PREVIEWER2_BUS_NAME,
        gio::BusNameOwnerFlags::NONE,
        |_conn, _name| {},
        |_conn, _name| {},
    );

    if let Ok(mut guards) = app.state::<RuntimeBridgeState>()._dbus_guards.lock() {
        guards.push(LinuxDbusHandles {
            _conn: conn,
            _owner_v1: owner_v1,
            _owner_v2: owner_v2,
            _reg_v1: reg_v1,
            _reg_v2: reg_v2,
        });
    }
}
