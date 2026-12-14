use std::path::PathBuf;

use tauri::Window;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SaveDialogChoice {
    Selected(PathBuf),
    Cancelled,
    Unsupported,
}

/// Presents a native save dialog parented to the invoking Tauri window.
pub fn prompt_save_copy_destination(
    window: &Window,
    suggested_filename: &str,
    media_type: &str,
) -> SaveDialogChoice {
    #[cfg(target_os = "windows")]
    {
        prompt_windows_save_dialog(window, suggested_filename, media_type)
    }
    #[cfg(target_os = "linux")]
    {
        prompt_linux_save_dialog(window, suggested_filename, media_type)
    }
    #[cfg(target_os = "macos")]
    {
        let _ = window;
        prompt_macos_save_dialog(suggested_filename, media_type)
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        let _ = (window, suggested_filename, media_type);
        SaveDialogChoice::Unsupported
    }
}

#[cfg(target_os = "windows")]
fn prompt_windows_save_dialog(
    window: &Window,
    suggested_filename: &str,
    media_type: &str,
) -> SaveDialogChoice {
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};

    #[repr(C)]
    struct OpenFileNameW {
        l_struct_size: u32,
        hwnd_owner: isize,
        h_instance: isize,
        lpstr_filter: *const u16,
        lpstr_custom_filter: *mut u16,
        n_max_cust_filter: u32,
        n_filter_index: u32,
        lpstr_file: *mut u16,
        n_max_file: u32,
        lpstr_file_title: *mut u16,
        n_max_file_title: u32,
        lpstr_initial_dir: *const u16,
        lpstr_title: *const u16,
        flags: u32,
        n_file_offset: u16,
        n_file_extension: u16,
        lpstr_def_ext: *const u16,
        l_cust_data: isize,
        lpfn_hook: isize,
        lp_template_name: *const u16,
        pv_reserved: *mut core::ffi::c_void,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    extern "system" {
        fn GetSaveFileNameW(lpofn: *mut OpenFileNameW) -> i32;
    }

    const OFN_OVERWRITEPROMPT: u32 = 0x0000_0002;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;

    let hwnd_owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    let mut file_buf = vec![0u16; 4096];
    let suggested_wide: Vec<u16> = OsString::from(suggested_filename)
        .encode_wide()
        .take(file_buf.len() - 1)
        .collect();
    file_buf[..suggested_wide.len()].copy_from_slice(&suggested_wide);

    let (filter_str, def_ext_str) = match media_type.to_ascii_lowercase().as_str() {
        "text/html" => ("HTML Files (*.html)\0*.html\0All Files (*.*)\0*.*\0\0", "html\0"),
        "text/markdown" => ("Markdown Files (*.md)\0*.md\0All Files (*.*)\0*.*\0\0", "md\0"),
        _ => ("All Files (*.*)\0*.*\0\0", "\0"),
    };
    let filter_wide: Vec<u16> = filter_str.encode_utf16().collect();
    let def_ext_wide: Vec<u16> = def_ext_str.encode_utf16().collect();
    let title_wide: Vec<u16> = "Save Copy\0".encode_utf16().collect();

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner,
        h_instance: 0,
        lpstr_filter: filter_wide.as_ptr(),
        lpstr_custom_filter: std::ptr::null_mut(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: file_buf.len() as u32,
        lpstr_file_title: std::ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: std::ptr::null(),
        lpstr_title: title_wide.as_ptr(),
        flags: OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: if def_ext_wide.len() > 1 {
            def_ext_wide.as_ptr()
        } else {
            std::ptr::null()
        },
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    let ok = unsafe { GetSaveFileNameW(&mut ofn) };
    if ok == 0 {
        return SaveDialogChoice::Cancelled;
    }
    let nul_pos = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    let chosen = OsString::from_wide(&file_buf[..nul_pos]);
    if chosen.is_empty() {
        SaveDialogChoice::Cancelled
    } else {
        SaveDialogChoice::Selected(PathBuf::from(chosen))
    }
}

#[cfg(target_os = "linux")]
fn prompt_linux_save_dialog(
    _window: &Window,
    suggested_filename: &str,
    media_type: &str,
) -> SaveDialogChoice {
    use std::process::Command;

    let filter = match media_type.to_ascii_lowercase().as_str() {
        "text/html" => "HTML files | *.html",
        "text/markdown" => "Markdown files | *.md",
        _ => "All files | *",
    };
    let output = Command::new("zenity")
        .args([
            "--file-selection",
            "--save",
            "--confirm-overwrite",
            "--title=Save Copy",
            &format!("--filename={suggested_filename}"),
            &format!("--file-filter={filter}"),
        ])
        .output();

    match output {
        Ok(out) if out.status.success() => {
            let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if path.is_empty() {
                SaveDialogChoice::Cancelled
            } else {
                SaveDialogChoice::Selected(PathBuf::from(path))
            }
        }
        Ok(_) => SaveDialogChoice::Cancelled,
        Err(_) => SaveDialogChoice::Unsupported,
    }
}

#[cfg(target_os = "macos")]
fn prompt_macos_save_dialog(suggested_filename: &str, _media_type: &str) -> SaveDialogChoice {
    use std::process::Command;

    let escaped = suggested_filename.replace('\\', "\\\\").replace('"', "\\\"");
    let script = format!(
        "POSIX path of (choose file name with prompt \"Save Copy\" default name \"{escaped}\")"
    );
    match Command::new("osascript").args(["-e", &script]).output() {
        Ok(out) if out.status.success() => {
            let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if path.is_empty() {
                SaveDialogChoice::Cancelled
            } else {
                SaveDialogChoice::Selected(PathBuf::from(path))
            }
        }
        Ok(_) => SaveDialogChoice::Cancelled,
        Err(_) => SaveDialogChoice::Unsupported,
    }
}
