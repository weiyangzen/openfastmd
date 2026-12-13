use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicPtr, AtomicU32, Ordering};
use std::thread::{self, JoinHandle};

use fastmd_contracts::ScreenPoint;
use windows::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, GetLastError, HANDLE, HINSTANCE,
    HWND, LPARAM, LRESULT, RECT, WPARAM,
};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow};
use windows::Win32::Security::{GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation};
use windows::Win32::System::Com::{
    CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
    CoTaskMemFree, CoUninitialize, IServiceProvider,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::SystemServices::{SFGAO_FILESYSTEM, SFGAO_FOLDER};
use windows::Win32::System::Threading::{
    CreateMutexW, GetCurrentProcess, GetCurrentThreadId, OpenProcess, OpenProcessToken,
    PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_CONTROL, VK_ESCAPE, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU,
    VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT, VK_SPACE,
};
use windows::Win32::UI::Shell::{
    IFolderView, IShellBrowser, IShellItemArray, IShellWindows, IWebBrowserApp,
    SID_STopLevelBrowser, SIGDN_FILESYSPATH, SVGIO_SELECTION, ShellWindows,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, EVENT_OBJECT_FOCUS, EVENT_OBJECT_SELECTION,
    EVENT_OBJECT_SELECTIONADD, EVENT_OBJECT_SELECTIONREMOVE, EVENT_OBJECT_SELECTIONWITHIN,
    EVENT_SYSTEM_FOREGROUND, GUITHREADINFO, GetClassNameW, GetForegroundWindow, GetGUIThreadInfo,
    GetMessageW, GetWindowRect, GetWindowThreadProcessId, HC_ACTION, KBDLLHOOKSTRUCT,
    LLKHF_ALTDOWN, MSG, PostThreadMessageW, SetWindowsHookExW, TranslateMessage,
    UnhookWindowsHookEx, WH_KEYBOARD_LL, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS,
    WM_KEYDOWN, WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN, WM_SYSKEYUP,
};
use windows::core::{Interface, PWSTR, w};

use crate::frontmost::{EXPLORER_APP_IDENTIFIER, EXPLORER_WINDOW_CLASSES};
use crate::hook_policy::{
    HookEventProcessor, HookKeyEvent, HookKeyKind, KeyTransition, MOD_ALT, MOD_CONTROL, MOD_SHIFT,
    MOD_WIN,
};
use crate::selection_cache::{
    CachedSelectionItem, ExplorerSelectionCache, ExplorerSelectionSnapshot,
};

#[derive(Debug)]
struct HookRuntimeSlot {
    cache: Arc<ExplorerSelectionCache>,
    processor: Arc<HookEventProcessor>,
}

static ACTIVE_HOOK_SLOT: AtomicPtr<HookRuntimeSlot> = AtomicPtr::new(std::ptr::null_mut());
static ACTIVE_SHELL_CACHE: AtomicPtr<ExplorerSelectionCache> =
    AtomicPtr::new(std::ptr::null_mut());

#[derive(Debug)]
pub struct CrossEditionWin32Mutex {
    handle: HANDLE,
}

unsafe impl Send for CrossEditionWin32Mutex {}
unsafe impl Sync for CrossEditionWin32Mutex {}

impl Drop for CrossEditionWin32Mutex {
    fn drop(&mut self) {
        if !self.handle.is_invalid() {
            unsafe {
                let _ = CloseHandle(self.handle);
            }
        }
    }
}

impl CrossEditionWin32Mutex {
    pub fn try_acquire() -> Result<Option<Self>, String> {
        let handle = unsafe { CreateMutexW(None, false, w!("Local\\fastmd.trigger.v1")) }
            .map_err(|err| format!("CreateMutexW failed: {err}"))?;
        let already_exists = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
        if already_exists {
            unsafe {
                let _ = CloseHandle(handle);
            }
            return Ok(None);
        }
        Ok(Some(Self { handle }))
    }
}

#[derive(Debug)]
pub struct Win32TriggerSession {
    _mutex: Option<CrossEditionWin32Mutex>,
    _hook_slot: Option<Box<HookRuntimeSlot>>,
    shell_thread_id: Arc<AtomicU32>,
    hook_thread_id: Arc<AtomicU32>,
    shell_thread: Option<JoinHandle<()>>,
    hook_thread: Option<JoinHandle<()>>,
}

impl Win32TriggerSession {
    pub fn start(
        cache: Arc<ExplorerSelectionCache>,
        processor: Arc<HookEventProcessor>,
    ) -> Result<(Self, bool), String> {
        let mutex = CrossEditionWin32Mutex::try_acquire()?;
        let trigger_installed = mutex.is_some();
        cache.set_trigger_installed(trigger_installed);

        let shell_thread_id = Arc::new(AtomicU32::new(0));
        let hook_thread_id = Arc::new(AtomicU32::new(0));

        let shell_cache = Arc::clone(&cache);
        let shell_tid = Arc::clone(&shell_thread_id);
        let shell_thread = thread::Builder::new()
            .name("fastmd-win32-shell-events".to_string())
            .spawn(move || run_shell_event_loop(shell_cache, shell_tid))
            .map_err(|err| format!("spawn shell event thread failed: {err}"))?;

        let (hook_slot, hook_thread) = if trigger_installed {
            let slot = Box::new(HookRuntimeSlot {
                cache: Arc::clone(&cache),
                processor: Arc::clone(&processor),
            });
            let slot_ptr = (&*slot as *const HookRuntimeSlot).cast_mut();
            ACTIVE_HOOK_SLOT.store(slot_ptr, Ordering::Release);

            let h_tid = Arc::clone(&hook_thread_id);
            let handle = thread::Builder::new()
                .name("fastmd-win32-ll-hook".to_string())
                .spawn(move || run_ll_keyboard_hook_loop(h_tid))
                .map_err(|err| format!("spawn LL keyboard hook thread failed: {err}"))?;
            (Some(slot), Some(handle))
        } else {
            (None, None)
        };

        Ok((
            Self {
                _mutex: mutex,
                _hook_slot: hook_slot,
                shell_thread_id,
                hook_thread_id,
                shell_thread: Some(shell_thread),
                hook_thread,
            },
            trigger_installed,
        ))
    }
}

impl Drop for Win32TriggerSession {
    fn drop(&mut self) {
        let h_tid = self.hook_thread_id.load(Ordering::Acquire);
        if h_tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(h_tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
        if let Some(handle) = self.hook_thread.take() {
            let _ = handle.join();
        }
        ACTIVE_HOOK_SLOT.store(std::ptr::null_mut(), Ordering::Release);

        let s_tid = self.shell_thread_id.load(Ordering::Acquire);
        if s_tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(s_tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
        if let Some(handle) = self.shell_thread.take() {
            let _ = handle.join();
        }
        ACTIVE_SHELL_CACHE.store(std::ptr::null_mut(), Ordering::Release);
    }
}

pub fn foreground_explorer_anchor() -> Option<ScreenPoint> {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return None;
    }
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) }.is_ok() {
        return Some(ScreenPoint::new(
            f64::from(rect.left + 48),
            f64::from(rect.top + 48),
        ));
    }
    let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    if !monitor.is_invalid() {
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if unsafe { GetMonitorInfoW(monitor, &mut info) }.as_bool() {
            return Some(ScreenPoint::new(
                f64::from(info.rcWork.left + 64),
                f64::from(info.rcWork.top + 64),
            ));
        }
    }
    None
}

fn run_ll_keyboard_hook_loop(tid_out: Arc<AtomicU32>) {
    let tid = unsafe { GetCurrentThreadId() };
    tid_out.store(tid, Ordering::Release);

    let hmod: Option<HINSTANCE> = unsafe { GetModuleHandleW(None) }
        .ok()
        .map(|m| HINSTANCE(m.0));
    let Ok(hook) = (unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(ll_keyboard_proc), hmod, 0) })
    else {
        return;
    };

    let mut msg = MSG::default();
    while unsafe { GetMessageW(&mut msg, None, 0, 0) }.as_bool() {
        unsafe {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }

    let _ = unsafe { UnhookWindowsHookEx(hook) };
}

unsafe extern "system" fn ll_keyboard_proc(
    code: i32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if code < 0 || code as u32 != HC_ACTION {
        return unsafe { CallNextHookEx(None, code, wparam, lparam) };
    }
    let slot_ptr = ACTIVE_HOOK_SLOT.load(Ordering::Acquire);
    if slot_ptr.is_null() {
        return unsafe { CallNextHookEx(None, code, wparam, lparam) };
    }
    let slot = unsafe { &*slot_ptr };
    let kb = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };

    let transition = match wparam.0 as u32 {
        WM_KEYDOWN | WM_SYSKEYDOWN => KeyTransition::Press,
        WM_KEYUP | WM_SYSKEYUP => KeyTransition::Release,
        _ => return unsafe { CallNextHookEx(None, code, wparam, lparam) },
    };

    let vk = kb.vkCode as u16;
    let key = if vk == VK_SPACE.0 {
        HookKeyKind::Space
    } else if vk == VK_ESCAPE.0 {
        HookKeyKind::Escape
    } else if vk == VK_SHIFT.0 || vk == VK_LSHIFT.0 || vk == VK_RSHIFT.0 {
        HookKeyKind::Modifier(MOD_SHIFT)
    } else if vk == VK_CONTROL.0 || vk == VK_LCONTROL.0 || vk == VK_RCONTROL.0 {
        HookKeyKind::Modifier(MOD_CONTROL)
    } else if vk == VK_MENU.0 || vk == VK_LMENU.0 || vk == VK_RMENU.0 {
        HookKeyKind::Modifier(MOD_ALT)
    } else if vk == VK_LWIN.0 || vk == VK_RWIN.0 {
        HookKeyKind::Modifier(MOD_WIN)
    } else {
        HookKeyKind::Other
    };

    let alt_flag = (kb.flags.0 & LLKHF_ALTDOWN.0) != 0;
    let async_mods = current_async_modifiers();
    if matches!(key, HookKeyKind::Space | HookKeyKind::Escape) {
        slot.processor.sync_held_modifiers(async_mods);
    }
    let outcome = if matches!(key, HookKeyKind::Space | HookKeyKind::Escape)
        && transition == KeyTransition::Press
        && async_mods != 0
    {
        slot.processor.process_event(
            &slot.cache,
            HookKeyEvent {
                key,
                transition,
                modifiers: async_mods,
                repeat: false,
            },
        )
    } else {
        slot.processor
            .process_raw_ll_key(&slot.cache, key, transition, alt_flag)
    };

    if outcome.consumes_key() {
        LRESULT(1)
    } else {
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }
}

fn current_async_modifiers() -> u8 {
    let down = |vk: u16| -> bool { (unsafe { GetAsyncKeyState(i32::from(vk)) } as u16 & 0x8000) != 0 };
    let mut mods = 0;
    if down(VK_SHIFT.0) || down(VK_LSHIFT.0) || down(VK_RSHIFT.0) {
        mods |= MOD_SHIFT;
    }
    if down(VK_CONTROL.0) || down(VK_LCONTROL.0) || down(VK_RCONTROL.0) {
        mods |= MOD_CONTROL;
    }
    if down(VK_MENU.0) || down(VK_LMENU.0) || down(VK_RMENU.0) {
        mods |= MOD_ALT;
    }
    if down(VK_LWIN.0) || down(VK_RWIN.0) {
        mods |= MOD_WIN;
    }
    mods
}

fn run_shell_event_loop(cache: Arc<ExplorerSelectionCache>, tid_out: Arc<AtomicU32>) {
    let tid = unsafe { GetCurrentThreadId() };
    tid_out.store(tid, Ordering::Release);
    let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    ACTIVE_SHELL_CACHE.store(Arc::as_ptr(&cache).cast_mut(), Ordering::Release);

    refresh_selection_cache(&cache);

    let flags = WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS;
    let hooks = [
        unsafe { SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(win_event_proc), 0, 0, WINEVENT_OUTOFCONTEXT) },
        unsafe { SetWinEventHook(EVENT_OBJECT_FOCUS, EVENT_OBJECT_FOCUS, None, Some(win_event_proc), 0, 0, flags) },
        unsafe { SetWinEventHook(EVENT_OBJECT_SELECTION, EVENT_OBJECT_SELECTIONWITHIN, None, Some(win_event_proc), 0, 0, flags) },
    ];

    let mut msg = MSG::default();
    while unsafe { GetMessageW(&mut msg, None, 0, 0) }.as_bool() {
        unsafe {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }

    for hook in hooks {
        if !hook.is_invalid() {
            let _ = unsafe { UnhookWinEvent(hook) };
        }
    }
    ACTIVE_SHELL_CACHE.store(std::ptr::null_mut(), Ordering::Release);
    unsafe { CoUninitialize() };
}

unsafe extern "system" fn win_event_proc(
    _hook: HWINEVENTHOOK,
    event: u32,
    _hwnd: HWND,
    _id_object: i32,
    _id_child: i32,
    _event_thread: u32,
    _event_time: u32,
) {
    if !matches!(
        event,
        EVENT_SYSTEM_FOREGROUND
            | EVENT_OBJECT_FOCUS
            | EVENT_OBJECT_SELECTION
            | EVENT_OBJECT_SELECTIONADD
            | EVENT_OBJECT_SELECTIONREMOVE
            | EVENT_OBJECT_SELECTIONWITHIN
    ) {
        return;
    }
    let ptr = ACTIVE_SHELL_CACHE.load(Ordering::Acquire);
    if ptr.is_null() {
        return;
    }
    let cache = unsafe { &*ptr };
    refresh_selection_cache(cache);
}

fn refresh_selection_cache(cache: &ExplorerSelectionCache) {
    cache.mark_unknown();
    let (snapshot, fg_is_self) = probe_explorer_selection_snapshot_with_self();
    cache.set_foreground_self_preview(fg_is_self);
    let Some(snapshot) = snapshot else {
        cache.update_from_snapshot(ExplorerSelectionSnapshot {
            foreground_is_explorer: false,
            elevated_unhookable: false,
            editing_text: false,
            items: Vec::new(),
        });
        return;
    };
    cache.update_from_snapshot(snapshot);
}

fn probe_explorer_selection_snapshot_with_self() -> (Option<ExplorerSelectionSnapshot>, bool) {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return (Some(ExplorerSelectionSnapshot::default()), false);
    }

    let mut pid = 0u32;
    let tid = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == 0 || tid == 0 {
        return (Some(ExplorerSelectionSnapshot::default()), false);
    }
    if pid == std::process::id() {
        return (Some(ExplorerSelectionSnapshot::default()), true);
    }

    if is_process_elevated_above_self(pid) {
        return (
            Some(ExplorerSelectionSnapshot {
                foreground_is_explorer: false,
                elevated_unhookable: true,
                editing_text: false,
                items: Vec::new(),
            }),
            false,
        );
    }

    let class_name = window_class_name(hwnd);
    let is_explorer_class = EXPLORER_WINDOW_CLASSES
        .iter()
        .any(|c| class_name.eq_ignore_ascii_case(c));
    let image_name = process_image_name(pid).unwrap_or_default();
    let exe_base = image_name.rsplit(['\\', '/']).next().unwrap_or("");
    let is_explorer_exe = exe_base.eq_ignore_ascii_case(EXPLORER_APP_IDENTIFIER);
    if !is_explorer_class || !is_explorer_exe {
        return (Some(ExplorerSelectionSnapshot::default()), false);
    }

    let editing_text = is_gui_thread_editing_text(tid);
    let items = if editing_text {
        Vec::new()
    } else {
        match query_explorer_selection_items(hwnd) {
            Some(items) => items,
            None => return (None, false),
        }
    };

    (
        Some(ExplorerSelectionSnapshot {
            foreground_is_explorer: true,
            elevated_unhookable: false,
            editing_text,
            items,
        }),
        false,
    )
}

fn window_class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) };
    if len <= 0 {
        String::new()
    } else {
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

fn process_image_name(pid: u32) -> Option<String> {
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = [0u16; 1024];
    let mut size = buf.len() as u32;
    let ok = unsafe {
        QueryFullProcessImageNameW(
            handle,
            Default::default(),
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
    }
    .is_ok();
    let _ = unsafe { CloseHandle(handle) };
    if ok {
        Some(String::from_utf16_lossy(&buf[..size as usize]))
    } else {
        None
    }
}

fn is_process_elevated_above_self(pid: u32) -> bool {
    let self_elevated = token_is_elevated(unsafe { GetCurrentProcess() }).unwrap_or(false);
    let Ok(proc_handle) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) })
    else {
        return unsafe { GetLastError() } == ERROR_ACCESS_DENIED;
    };
    let target_elevated = token_is_elevated(proc_handle);
    let _ = unsafe { CloseHandle(proc_handle) };
    match target_elevated {
        Some(elev) => elev && !self_elevated,
        None => unsafe { GetLastError() == ERROR_ACCESS_DENIED },
    }
}

fn token_is_elevated(proc_handle: HANDLE) -> Option<bool> {
    let mut token = HANDLE::default();
    unsafe { OpenProcessToken(proc_handle, TOKEN_QUERY, &mut token) }.ok()?;
    let mut elev = TOKEN_ELEVATION::default();
    let mut out_len = 0u32;
    let ok = unsafe {
        GetTokenInformation(
            token,
            TokenElevation,
            Some((&mut elev as *mut TOKEN_ELEVATION).cast()),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut out_len,
        )
    }
    .is_ok();
    let _ = unsafe { CloseHandle(token) };
    ok.then_some(elev.TokenIsElevated != 0)
}

fn is_gui_thread_editing_text(tid: u32) -> bool {
    let mut info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetGUIThreadInfo(tid, &mut info) }.is_err() {
        return false;
    }
    if !info.hwndCaret.0.is_null() {
        return true;
    }
    if info.hwndFocus.0.is_null() {
        return false;
    }
    let focus_class = window_class_name(info.hwndFocus).to_ascii_lowercase();
    focus_class == "edit"
        || focus_class.contains("richedit")
        || focus_class.contains("combobox")
        || focus_class.contains("searchedit")
        || focus_class.contains("textbox")
        || focus_class.contains("inputsite")
        || focus_class.contains("desktopchildsitebridge")
        || focus_class.contains("xaml")
}

/// Enumerates ShellWindows selection metadata without opening or reading any file contents.
fn query_explorer_selection_items(target_hwnd: HWND) -> Option<Vec<CachedSelectionItem>> {
    let shell_windows: IShellWindows =
        unsafe { CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER) }.ok()?;
    let count = unsafe { shell_windows.Count() }.ok()?;
    for idx in 0..count {
        let index = VARIANT::from(idx);
        let Ok(disp) = (unsafe { shell_windows.Item(&index) }) else {
            continue;
        };
        let Ok(browser) = disp.cast::<IWebBrowserApp>() else {
            continue;
        };
        let Ok(hwnd_ptr) = (unsafe { browser.HWND() }) else {
            continue;
        };
        if hwnd_ptr.0 != target_hwnd.0 as isize {
            continue;
        }
        let Ok(sp) = browser.cast::<IServiceProvider>() else {
            return None;
        };
        let Ok(shell_browser) =
            (unsafe { sp.QueryService::<IShellBrowser>(&SID_STopLevelBrowser) })
        else {
            return None;
        };
        let Ok(shell_view) = (unsafe { shell_browser.QueryActiveShellView() }) else {
            return None;
        };
        let Ok(folder_view) = shell_view.cast::<IFolderView>() else {
            return None;
        };
        let Ok(items_arr) = (unsafe { folder_view.Items::<IShellItemArray>(SVGIO_SELECTION) })
        else {
            return Some(Vec::new());
        };
        let item_count = unsafe { items_arr.GetCount() }.ok()?;
        if item_count == 0 {
            return Some(Vec::new());
        }
        if item_count > 1 {
            return Some(vec![
                CachedSelectionItem::new("multiple-selection-0", true, true),
                CachedSelectionItem::new("multiple-selection-1", true, true),
            ]);
        }
        let item = unsafe { items_arr.GetItemAt(0) }.ok()?;
        let attrs = unsafe { item.GetAttributes(SFGAO_FOLDER | SFGAO_FILESYSTEM) }.ok()?;
        let is_folder = (attrs.0 & SFGAO_FOLDER.0) != 0;
        let is_fs = (attrs.0 & SFGAO_FILESYSTEM.0) != 0;
        let Ok(pwstr) = (unsafe { item.GetDisplayName(SIGDN_FILESYSPATH) }) else {
            return Some(vec![CachedSelectionItem::new("", !is_folder, false)]);
        };
        let path_str = unsafe { pwstr.to_string() }.unwrap_or_default();
        unsafe { CoTaskMemFree(Some(pwstr.0.cast())) };
        return Some(vec![CachedSelectionItem::new(
            PathBuf::from(path_str),
            !is_folder,
            is_fs,
        )]);
    }
    None
}
