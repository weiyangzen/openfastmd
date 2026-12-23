use std::fs;
use std::path::Path;
use std::process::Command;

use fastmd_core::save_copy::{refers_to_same_file, sanitize_copy_filename};
use serde_json::{json, Value};
use tauri::Window;

use crate::save_dialog::{prompt_save_copy_destination, SaveDialogChoice};

const MAX_LOCAL_ASSET_BYTES: usize = 4_000_000;

pub fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn mime_for_ext(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

/// Reads a document-relative image asset strictly confined inside `root_dir`.
pub fn read_local_asset_for_dir(root_dir: &Path, relative_path: &str, limit: usize) -> Value {
    let trimmed = relative_path.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.starts_with('\\')
        || trimmed.contains("..")
        || trimmed.contains(':')
    {
        return json!({ "ok": false });
    }
    let Ok(canonical_root) = fs::canonicalize(root_dir) else {
        return json!({ "ok": false });
    };
    let candidate = canonical_root.join(trimmed.trim_start_matches("./"));
    let Ok(canonical_file) = fs::canonicalize(&candidate) else {
        return json!({ "ok": false });
    };
    if !canonical_file.starts_with(&canonical_root) {
        return json!({ "ok": false });
    }
    let Ok(meta) = fs::metadata(&canonical_file) else {
        return json!({ "ok": false });
    };
    let cap = limit.clamp(1, MAX_LOCAL_ASSET_BYTES) as u64;
    if !meta.is_file() || meta.len() > cap {
        return json!({ "ok": false });
    }
    let Ok(bytes) = fs::read(&canonical_file) else {
        return json!({ "ok": false });
    };
    if bytes.len() as u64 > cap {
        return json!({ "ok": false });
    }
    json!({
        "ok": true,
        "base64": encode_base64(&bytes),
        "mediaType": mime_for_ext(&canonical_file),
    })
}

/// Reveals a saved file in the host platform's native file manager.
pub fn reveal_path_in_file_manager(path_str: &str) -> Value {
    let path = Path::new(path_str);
    if path_str.is_empty() || !path.exists() {
        return json!({ "ok": false });
    }
    #[cfg(target_os = "windows")]
    let launched = Command::new("explorer")
        .arg(format!("/select,{}", path.display()))
        .spawn()
        .is_ok();
    #[cfg(target_os = "macos")]
    let launched = Command::new("open").args(["-R", path_str]).spawn().is_ok();
    #[cfg(target_os = "linux")]
    let launched = {
        let dir = path.parent().unwrap_or(path);
        Command::new("xdg-open").arg(dir).spawn().is_ok()
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    let launched = false;
    json!({ "ok": launched })
}

/// Prompts for a destination folder/filename and converts the self-contained offline HTML to PDF
/// via a local headless browser / PDF tool without network access.
pub fn export_html_to_pdf(
    window: &Window,
    html: &str,
    suggested_name: &str,
    initial_dir: Option<&Path>,
    source_doc: Option<&Path>,
) -> Value {
    let safe_name = sanitize_copy_filename(suggested_name, "application/pdf");
    let dest = match prompt_save_copy_destination(window, &safe_name, "application/pdf", initial_dir)
    {
        SaveDialogChoice::Cancelled => return json!({ "ok": true, "outcome": "cancelled" }),
        SaveDialogChoice::Unsupported => {
            return json!({ "ok": false, "outcome": "error", "message": "Save dialog is unavailable on this desktop session." })
        }
        SaveDialogChoice::Selected(p) => p,
    };
    if let Some(src) = source_doc {
        if refers_to_same_file(&dest, src) {
            return json!({ "ok": false, "outcome": "error", "message": "Destination cannot overwrite the active Markdown source." });
        }
    }

    let tmp_dir = std::env::temp_dir().join(format!(
        "fastmd-pdf-{}-{}",
        std::process::id(),
        crate::registry::generate_uuid_v4()
    ));
    if fs::create_dir_all(&tmp_dir).is_err() {
        return json!({ "ok": false, "outcome": "error", "message": "Could not create temporary folder for PDF export." });
    }
    let tmp_html = tmp_dir.join("export.html");
    let tmp_pdf = tmp_dir.join("export.pdf");
    if fs::write(&tmp_html, html.as_bytes()).is_err() {
        let _ = fs::remove_dir_all(&tmp_dir);
        return json!({ "ok": false, "outcome": "error", "message": "Could not stage HTML for PDF export." });
    }

    let rendered = render_html_file_to_pdf(&tmp_html, &tmp_pdf);
    let result = match rendered {
        Ok(()) => match fs::read(&tmp_pdf) {
            Ok(bytes) if bytes.starts_with(b"%PDF-") => match fs::write(&dest, &bytes) {
                Ok(()) => json!({
                    "ok": true,
                    "outcome": "saved",
                    "savedPath": dest.to_string_lossy(),
                }),
                Err(_) => json!({
                    "ok": false,
                    "outcome": "error",
                    "message": "Failed to write PDF to the selected folder.",
                }),
            },
            _ => json!({
                "ok": false,
                "outcome": "error",
                "message": "PDF converter produced an empty or invalid document.",
            }),
        },
        Err(msg) => json!({ "ok": false, "outcome": "error", "message": msg }),
    };

    let _ = fs::remove_dir_all(&tmp_dir);
    result
}

fn render_html_file_to_pdf(html_path: &Path, pdf_path: &Path) -> Result<(), String> {
    let file_url = format!("file://{}", html_path.to_string_lossy().replace('\\', "/"));
    let pdf_arg = format!("--print-to-pdf={}", pdf_path.to_string_lossy());

    #[cfg(target_os = "windows")]
    let chromium_bins: &[&str] = &[
        "msedge",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        "chrome",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ];
    #[cfg(target_os = "linux")]
    let chromium_bins: &[&str] = &[
        "chromium",
        "chromium-browser",
        "google-chrome",
        "google-chrome-stable",
        "microsoft-edge",
    ];
    #[cfg(target_os = "macos")]
    let chromium_bins: &[&str] = &[
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "chromium",
    ];
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    let chromium_bins: &[&str] = &[];

    for bin in chromium_bins {
        if let Ok(status) = Command::new(bin)
            .args([
                "--headless=new",
                "--disable-gpu",
                "--disable-background-networking",
                "--no-pdf-header-footer",
                &pdf_arg,
                &file_url,
            ])
            .status()
        {
            if status.success() && pdf_path.exists() {
                return Ok(());
            }
        }
    }

    for (bin, args) in [
        ("wkhtmltopdf", vec!["--disable-javascript", "--enable-local-file-access"]),
        ("weasyprint", vec![]),
    ] {
        let mut cmd = Command::new(bin);
        cmd.args(args).arg(html_path).arg(pdf_path);
        if let Ok(status) = cmd.status() {
            if status.success() && pdf_path.exists() {
                return Ok(());
            }
        }
    }

    Err("No local PDF engine (Edge, Chrome, Chromium, wkhtmltopdf, or WeasyPrint) was found to generate PDF.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_base64_and_confines_local_assets_to_document_root() {
        assert_eq!(encode_base64(b"hello"), "aGVsbG8=");
        assert_eq!(encode_base64(b"hi"), "aGk=");
        assert_eq!(encode_base64(b"a"), "YQ==");

        let dir = std::env::temp_dir().join(format!("fastmd-asset-test-{}", std::process::id()));
        let sub = dir.join("assets");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&sub).expect("mkdir");
        fs::write(sub.join("fig.png"), b"\x89PNG\r\n\x1a\n").expect("write");
        let outside = dir.parent().unwrap().join("fastmd-outside-secret.png");
        let _ = fs::write(&outside, b"secret");

        let ok = read_local_asset_for_dir(&dir, "./assets/fig.png", 1024);
        assert_eq!(ok["ok"], json!(true));
        assert_eq!(ok["mediaType"], json!("image/png"));
        assert_eq!(ok["base64"], json!(encode_base64(b"\x89PNG\r\n\x1a\n")));

        assert_eq!(read_local_asset_for_dir(&dir, "../fastmd-outside-secret.png", 1024)["ok"], json!(false));
        assert_eq!(read_local_asset_for_dir(&dir, "/etc/passwd", 1024)["ok"], json!(false));

        let _ = fs::remove_file(&outside);
        let _ = fs::remove_dir_all(&dir);
    }
}
