use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

use fastmd_contracts::serde_json;
use fastmd_contracts::wire::{DocumentEdit, Fingerprint, SaveStatus, SourcePatch};
use fastmd_contracts::{DocumentKind, DocumentOrigin, DocumentPath, LoadedDocument, ResolvedDocument};

pub const MAX_DOCUMENT_BYTES: usize = 8 * 1024 * 1024;
static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SavePolicyError {
    Rejected(String),
    Io(String),
}

impl fmt::Display for SavePolicyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(msg) | Self::Io(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for SavePolicyError {}

#[derive(Debug, Clone, PartialEq)]
pub struct SaveOutcome {
    pub status: SaveStatus,
    pub fingerprint: Option<Fingerprint>,
    pub text: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiagramFence {
    pub fence_index: usize,
    pub info: String,
    pub body_start_line: u64,
    pub body_end_line: u64,
}

pub fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
}

pub fn redact_path_for_wire(path: &Path) -> String {
    if !path.is_absolute() {
        let s = path.to_string_lossy().replace('\\', "/");
        if !s.is_empty() && !s.starts_with('/') {
            return s;
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.is_empty() {
            if let Ok(rel) = path.strip_prefix(Path::new(&home)) {
                let rel_s = rel.to_string_lossy().replace('\\', "/");
                if rel_s.is_empty() {
                    return "~".to_string();
                }
                return format!("~/{rel_s}");
            }
        }
    }
    path.file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("document.md")
        .to_string()
}

pub fn canonicalize_same_dir_markdown(path: &Path) -> Result<PathBuf, SavePolicyError> {
    if !is_markdown_path(path) {
        return Err(SavePolicyError::Rejected(
            "only .md markdown files are supported".to_string(),
        ));
    }
    let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) else {
        return Err(SavePolicyError::Rejected(
            "target path must include parent directory".to_string(),
        ));
    };
    let canonical_parent = fs::canonicalize(parent)
        .map_err(|e| SavePolicyError::Rejected(format!("parent directory unavailable: {e}")))?;
    let canonical_target = fs::canonicalize(path)
        .map_err(|e| SavePolicyError::Rejected(format!("target file unavailable: {e}")))?;
    if canonical_target.parent() != Some(canonical_parent.as_path()) {
        return Err(SavePolicyError::Rejected(
            "symlink target must remain in the same directory".to_string(),
        ));
    }
    if !is_markdown_path(&canonical_target) {
        return Err(SavePolicyError::Rejected(
            "canonical target must be a .md file".to_string(),
        ));
    }
    let meta = fs::symlink_metadata(&canonical_target)
        .map_err(|e| SavePolicyError::Io(format!("stat failed: {e}")))?;
    if !meta.file_type().is_file() {
        return Err(SavePolicyError::Rejected(
            "target must be a regular file".to_string(),
        ));
    }
    Ok(canonical_target)
}

pub fn fingerprint_from_metadata(meta: &fs::Metadata) -> Result<Fingerprint, SavePolicyError> {
    let modified = meta
        .modified()
        .map_err(|e| SavePolicyError::Io(format!("mtime unavailable: {e}")))?;
    let duration = modified
        .duration_since(UNIX_EPOCH)
        .map_err(|e| SavePolicyError::Io(format!("invalid mtime: {e}")))?;
    Ok(Fingerprint {
        mtime_ms: duration.as_millis() as f64,
        byte_size: meta.len(),
    })
}

pub fn load_markdown_document(path: &Path) -> Result<(LoadedDocument, Fingerprint), SavePolicyError> {
    let canonical = canonicalize_same_dir_markdown(path)?;
    let meta = fs::metadata(&canonical)
        .map_err(|e| SavePolicyError::Io(format!("metadata failed: {e}")))?;
    if meta.len() as usize > MAX_DOCUMENT_BYTES {
        return Err(SavePolicyError::Rejected(format!(
            "document exceeds {MAX_DOCUMENT_BYTES} byte limit"
        )));
    }
    let bytes = fs::read(&canonical).map_err(|e| SavePolicyError::Io(format!("read failed: {e}")))?;
    if bytes.len() > MAX_DOCUMENT_BYTES {
        return Err(SavePolicyError::Rejected(format!(
            "document exceeds {MAX_DOCUMENT_BYTES} byte limit"
        )));
    }
    let markdown = String::from_utf8(bytes)
        .map_err(|_| SavePolicyError::Rejected("document must be valid UTF-8".to_string()))?;
    let fp = fingerprint_from_metadata(&meta)?;
    let display_name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document.md")
        .to_string();
    let resolved = ResolvedDocument::new(
        DocumentPath::new(canonical.to_string_lossy().into_owned()),
        display_name,
        DocumentOrigin::LocalFileSystem,
        DocumentKind::File,
    );
    Ok((
        LoadedDocument {
            document: resolved,
            encoding: "utf-8".to_string(),
            markdown,
        },
        fp,
    ))
}

pub fn fingerprints_match(expected: &Fingerprint, actual: &Fingerprint) -> bool {
    expected.byte_size == actual.byte_size
        && expected.mtime_ms.is_finite()
        && actual.mtime_ms.is_finite()
        && (expected.mtime_ms - actual.mtime_ms).abs() < 0.001
}

pub fn apply_document_edit_text(
    markdown: &str,
    edit: &DocumentEdit,
) -> Result<String, SavePolicyError> {
    if edit.start_line == 0 || edit.end_line < edit.start_line {
        return Err(SavePolicyError::Rejected(
            "invalid 1-based half-open line range".to_string(),
        ));
    }
    let mut lines: Vec<&str> = markdown.split('\n').collect();
    let start_idx = (edit.start_line - 1) as usize;
    let end_idx = (edit.end_line - 1) as usize;
    if start_idx > lines.len() || end_idx > lines.len() {
        return Err(SavePolicyError::Rejected(
            "edit line range out of bounds".to_string(),
        ));
    }
    let replacement: Vec<&str> = edit.lines.iter().map(String::as_str).collect();
    lines.splice(start_idx..end_idx, replacement);
    Ok(lines.join("\n"))
}

pub fn find_diagram_fences(markdown: &str) -> Vec<DiagramFence> {
    let mut fences = Vec::new();
    let mut open: Option<(char, usize, String, u64)> = None;
    for (idx, line) in markdown.split('\n').enumerate() {
        let line_no = (idx + 1) as u64;
        let trimmed = line.trim_start();
        if let Some((fence_ch, fence_len, ref info, body_start)) = open {
            let count = trimmed.chars().take_while(|&c| c == fence_ch).count();
            if count >= fence_len && trimmed[count..].trim().is_empty() {
                let fence_index = fences.len();
                fences.push(DiagramFence {
                    fence_index,
                    info: info.clone(),
                    body_start_line: body_start,
                    body_end_line: line_no,
                });
                open = None;
            }
            continue;
        }
        let first = trimmed.chars().next();
        if matches!(first, Some('`' | '~')) {
            let fence_ch = first.unwrap();
            let count = trimmed.chars().take_while(|&c| c == fence_ch).count();
            if count >= 3 {
                let rest = trimmed[count..].trim();
                if fence_ch == '`' && rest.contains('`') {
                    continue;
                }
                open = Some((fence_ch, count, rest.to_string(), line_no + 1));
            }
        }
    }
    fences
}

pub fn apply_source_patch_text(
    markdown: &str,
    patch: &SourcePatch,
) -> Result<String, SavePolicyError> {
    if patch.source.is_none() && patch.mallard.is_none() {
        return Err(SavePolicyError::Rejected(
            "sourcePatch must include source or mallard changes".to_string(),
        ));
    }
    let fences = find_diagram_fences(markdown);
    let Some(fence) = fences.get(patch.fence_index as usize) else {
        return Err(SavePolicyError::Rejected(format!(
            "fenceIndex {} out of range",
            patch.fence_index
        )));
    };

    let mut updated = markdown.to_string();
    if let Some(edit) = &patch.source {
        if edit.start_line < fence.body_start_line || edit.end_line > fence.body_end_line {
            return Err(SavePolicyError::Rejected(
                "sourcePatch edit escapes diagram fence bounds".to_string(),
            ));
        }
        updated = apply_document_edit_text(&updated, edit)?;
    }

    if let Some(mallard_map) = &patch.mallard {
        let updated_fences = find_diagram_fences(&updated);
        let Some(updated_fence) = updated_fences.get(patch.fence_index as usize) else {
            return Err(SavePolicyError::Rejected(format!(
                "fenceIndex {} vanished after source edit",
                patch.fence_index
            )));
        };
        let doc_lines: Vec<String> = updated.split('\n').map(ToOwned::to_owned).collect();
        let body_start = (updated_fence.body_start_line - 1) as usize;
        let body_end = (updated_fence.body_end_line - 1) as usize;
        if body_start > body_end || body_end > doc_lines.len() {
            return Err(SavePolicyError::Rejected(
                "diagram fence line bounds invalid".to_string(),
            ));
        }
        let body_lines = &doc_lines[body_start..body_end];
        let merged = merge_mallard_header_lines(body_lines, mallard_map);
        let edit = DocumentEdit {
            start_line: updated_fence.body_start_line,
            end_line: updated_fence.body_end_line,
            lines: merged,
        };
        updated = apply_document_edit_text(&updated, &edit)?;
    }

    Ok(updated)
}

fn merge_mallard_header_lines(
    lines: &[String],
    patch: &serde_json::Map<String, serde_json::Value>,
) -> Vec<String> {
    let mut existing: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    let mut body_start = 0usize;
    if lines.first().is_some_and(|l| l.trim() == "---") {
        if let Some(rel_end) = lines[1..].iter().position(|l| l.trim() == "---") {
            let end_idx = rel_end + 1;
            body_start = end_idx + 1;
            for line in &lines[1..end_idx] {
                if let Some((k, v)) = line.split_once(':') {
                    let key = k.trim();
                    if !key.is_empty() && key != "mallard" {
                        existing.insert(key.to_string(), v.trim().to_string());
                    }
                }
            }
        }
    }
    let mut header = vec!["---".to_string(), "mallard:".to_string()];
    render_simple_yaml(patch, 2, &mut header);
    for (k, v) in existing {
        header.push(format!("{k}: {v}"));
    }
    header.push("---".to_string());
    header.extend_from_slice(&lines[body_start..]);
    header
}

fn render_simple_yaml(
    map: &serde_json::Map<String, serde_json::Value>,
    indent: usize,
    out: &mut Vec<String>,
) {
    let pad = " ".repeat(indent);
    let mut keys: Vec<&String> = map.keys().collect();
    keys.sort();
    for key in keys {
        let Some(value) = map.get(key) else { continue };
        match value {
            serde_json::Value::Null => {}
            serde_json::Value::Object(sub) => {
                out.push(format!("{pad}{key}:"));
                render_simple_yaml(sub, indent + 2, out);
            }
            serde_json::Value::Array(items) => {
                let rendered: Vec<String> = items.iter().map(|v| v.to_string()).collect();
                out.push(format!("{pad}{key}: [{}]", rendered.join(", ")));
            }
            serde_json::Value::String(s) => out.push(format!("{pad}{key}: {s}")),
            other => out.push(format!("{pad}{key}: {other}")),
        }
    }
}

pub fn apply_save_with_fingerprint(
    disk_text: &str,
    expected: &Fingerprint,
    actual: &Fingerprint,
    edit: &DocumentEdit,
) -> SaveOutcome {
    if !fingerprints_match(expected, actual) {
        return SaveOutcome {
            status: SaveStatus::Conflict,
            fingerprint: Some(*actual),
            text: disk_text.to_string(),
            message: Some("document changed on disk".to_string()),
        };
    }
    match apply_document_edit_text(disk_text, edit) {
        Ok(updated) if updated.len() <= MAX_DOCUMENT_BYTES => SaveOutcome {
            status: SaveStatus::Saved,
            fingerprint: Some(Fingerprint {
                mtime_ms: actual.mtime_ms,
                byte_size: updated.len() as u64,
            }),
            text: updated,
            message: None,
        },
        Ok(_) => SaveOutcome {
            status: SaveStatus::Rejected,
            fingerprint: Some(*actual),
            text: disk_text.to_string(),
            message: Some(format!("document exceeds {MAX_DOCUMENT_BYTES} bytes")),
        },
        Err(err) => SaveOutcome {
            status: SaveStatus::Rejected,
            fingerprint: Some(*actual),
            text: disk_text.to_string(),
            message: Some(err.to_string()),
        },
    }
}

pub fn save_markdown_file_atomic(
    path: &Path,
    expected: &Fingerprint,
    next_markdown: &str,
) -> Result<SaveOutcome, SavePolicyError> {
    let canonical = canonicalize_same_dir_markdown(path)?;
    let (loaded, actual_fp) = load_markdown_document(&canonical)?;
    if !fingerprints_match(expected, &actual_fp) {
        return Ok(SaveOutcome {
            status: SaveStatus::Conflict,
            fingerprint: Some(actual_fp),
            text: loaded.markdown,
            message: Some("document changed on disk".to_string()),
        });
    }
    if next_markdown.len() > MAX_DOCUMENT_BYTES {
        return Ok(SaveOutcome {
            status: SaveStatus::Rejected,
            fingerprint: Some(actual_fp),
            text: loaded.markdown,
            message: Some(format!("document exceeds {MAX_DOCUMENT_BYTES} bytes")),
        });
    }
    atomic_flush_markdown(&canonical, next_markdown)
}

pub fn save_markdown_file_with_edit(
    path: &Path,
    expected: &Fingerprint,
    edit: &DocumentEdit,
) -> Result<SaveOutcome, SavePolicyError> {
    let canonical = canonicalize_same_dir_markdown(path)?;
    let (loaded, actual_fp) = load_markdown_document(&canonical)?;
    let outcome = apply_save_with_fingerprint(&loaded.markdown, expected, &actual_fp, edit);
    if outcome.status != SaveStatus::Saved {
        return Ok(outcome);
    }
    atomic_flush_markdown(&canonical, &outcome.text)
}

fn atomic_flush_markdown(
    canonical: &Path,
    next_markdown: &str,
) -> Result<SaveOutcome, SavePolicyError> {
    let parent = canonical
        .parent()
        .ok_or_else(|| SavePolicyError::Rejected("missing parent directory".to_string()))?;
    let name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("doc.md");
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(".{name}.fastmd-tmp-{}-{seq}", std::process::id()));

    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&tmp_path)
        .map_err(|e| SavePolicyError::Io(format!("temp file open failed: {e}")))?;
    if let Err(err) = file.write_all(next_markdown.as_bytes()).and_then(|_| file.sync_all()) {
        let _ = fs::remove_file(&tmp_path);
        return Err(SavePolicyError::Io(format!("write failed: {err}")));
    }
    drop(file);
    let rename_res = match fs::rename(&tmp_path, canonical) {
        Ok(()) => Ok(()),
        #[cfg(windows)]
        Err(_) if canonical.exists() => fs::remove_file(canonical).and_then(|_| fs::rename(&tmp_path, canonical)),
        Err(e) => Err(e),
    };
    if let Err(err) = rename_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(SavePolicyError::Io(format!("atomic rename failed: {err}")));
    }

    let fresh_meta = fs::metadata(canonical)
        .map_err(|e| SavePolicyError::Io(format!("re-stat failed: {e}")))?;
    let fresh_fp = fingerprint_from_metadata(&fresh_meta)?;
    Ok(SaveOutcome {
        status: SaveStatus::Saved,
        fingerprint: Some(fresh_fp),
        text: next_markdown.to_string(),
        message: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "fastmd-core-policy-{label}-{}-{seq}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        fs::canonicalize(dir).expect("canonicalize temp dir")
    }

    #[test]
    fn saves_inside_same_dir_and_rejects_fingerprint_conflicts() {
        let dir = temp_dir("save");
        let file = dir.join("diagram.md");
        fs::write(&file, "# Doc\n```mermaid\ngraph TD\nA-->B\n```\n").expect("seed file");
        let (_, fp) = load_markdown_document(&file).expect("load doc");

        let edit = DocumentEdit {
            start_line: 4,
            end_line: 5,
            lines: vec!["A-->C".to_string()],
        };
        let saved = save_markdown_file_with_edit(&file, &fp, &edit).expect("save succeeds");
        assert_eq!(saved.status, SaveStatus::Saved);
        assert!(saved.text.contains("A-->C"));

        let stale = save_markdown_file_with_edit(
            &file,
            &Fingerprint {
                mtime_ms: fp.mtime_ms,
                byte_size: fp.byte_size + 99,
            },
            &DocumentEdit {
                start_line: 4,
                end_line: 5,
                lines: vec!["A-->D".to_string()],
            },
        )
        .expect("conflict reported cleanly");
        assert_eq!(stale.status, SaveStatus::Conflict);
        assert!(stale.text.contains("A-->C"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escaping_parent_directory() {
        let dir_a = temp_dir("sym-a");
        let dir_b = temp_dir("sym-b");
        let target = dir_b.join("outside.md");
        fs::write(&target, "# Outside\n").expect("write target");
        let link = dir_a.join("escape.md");
        std::os::unix::fs::symlink(&target, &link).expect("create symlink");

        let err = canonicalize_same_dir_markdown(&link).expect_err("must reject cross-dir symlink");
        assert!(matches!(err, SavePolicyError::Rejected(_)));
        let _ = fs::remove_dir_all(&dir_a);
        let _ = fs::remove_dir_all(&dir_b);
    }

    #[test]
    fn source_patch_rejects_edits_outside_fence() {
        let md = "intro\n```mermaid\ngraph LR\n```\noutro";
        let patch = SourcePatch {
            fence_index: 0,
            mallard: None,
            source: Some(DocumentEdit {
                start_line: 1,
                end_line: 2,
                lines: vec!["hijack".to_string()],
            }),
        };
        assert!(apply_source_patch_text(md, &patch).is_err());

        let valid = SourcePatch {
            fence_index: 0,
            mallard: None,
            source: Some(DocumentEdit {
                start_line: 3,
                end_line: 4,
                lines: vec!["graph TD".to_string()],
            }),
        };
        let next = apply_source_patch_text(md, &valid).expect("patch inside fence");
        assert_eq!(next, "intro\n```mermaid\ngraph TD\n```\noutro");
    }
}
