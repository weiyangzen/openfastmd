use std::fs;
use std::path::{Component, Path, PathBuf};

use fastmd_contracts::shell_v2::ShellErrorCode;

use crate::document_policy::{load_markdown_document, SavePolicyError};

pub const MAX_HREF_UTF8_BYTES: usize = 4096;
pub const MAX_PATH_COMPONENTS: usize = 128;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedNestedPath {
    pub path: PathBuf,
    pub fragment: String,
}

/// Validates and resolves a relative `.md` link from `source_document` strictly within
/// `authorized_root`. Rejects traversal above root, null bytes, encoded separators/dot segments,
/// reserved Windows device names, non-`.md` extensions, directories/special files, and any
/// symlink in intermediate components or the leaf.
pub fn resolve_nested_markdown(
    raw_href: &str,
    source_document: &Path,
    authorized_root: &Path,
) -> Result<ResolvedNestedPath, ShellErrorCode> {
    let parsed = parse_relative_markdown_href(raw_href)?;

    let canonical_root = fs::canonicalize(authorized_root).map_err(|_| ShellErrorCode::GrantRequired)?;
    let canonical_source = fs::canonicalize(source_document).map_err(|_| ShellErrorCode::Stale)?;
    let source_dir = canonical_source
        .parent()
        .ok_or(ShellErrorCode::GrantRequired)?;

    let rel_source_dir = source_dir
        .strip_prefix(&canonical_root)
        .map_err(|_| ShellErrorCode::OutsideRoot)?;

    let mut stack: Vec<String> = Vec::new();
    for comp in rel_source_dir.components() {
        if let Component::Normal(os) = comp {
            let s = os.to_str().ok_or(ShellErrorCode::Invalid)?;
            stack.push(s.to_string());
        }
    }

    for part in parsed.components {
        if part == "." {
            continue;
        } else if part == ".." {
            if stack.pop().is_none() {
                return Err(ShellErrorCode::OutsideRoot);
            }
        } else {
            stack.push(part);
        }
    }

    let leaf = stack.last().ok_or(ShellErrorCode::Invalid)?;
    if !has_md_suffix(leaf) {
        return Err(ShellErrorCode::Invalid);
    }

    let mut current = canonical_root.clone();
    let total = stack.len();
    for (idx, comp) in stack.iter().enumerate() {
        current.push(comp);
        let meta = match fs::symlink_metadata(&current) {
            Ok(m) => m,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                return Err(ShellErrorCode::NotFound);
            }
            Err(_) => return Err(ShellErrorCode::Io),
        };
        let ft = meta.file_type();
        if ft.is_symlink() {
            return Err(ShellErrorCode::OutsideRoot);
        }
        if idx + 1 == total {
            if !ft.is_file() {
                return Err(ShellErrorCode::Invalid);
            }
        } else if !ft.is_dir() {
            return Err(ShellErrorCode::NotFound);
        }
    }

    let canonical_target = fs::canonicalize(&current).map_err(|_| ShellErrorCode::Io)?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err(ShellErrorCode::OutsideRoot);
    }

    // Validate readability, size <= 8 MiB, valid UTF-8, and regular `.md` file policy.
    if let Err(err) = load_markdown_document(&canonical_target) {
        return Err(map_policy_error(err));
    }

    Ok(ResolvedNestedPath {
        path: canonical_target,
        fragment: parsed.fragment,
    })
}

struct ParsedHref {
    components: Vec<String>,
    fragment: String,
}

fn parse_relative_markdown_href(raw: &str) -> Result<ParsedHref, ShellErrorCode> {
    if raw.is_empty()
        || raw != raw.trim()
        || raw.len() > MAX_HREF_UTF8_BYTES
        || contains_unsafe_chars(raw)
    {
        return Err(ShellErrorCode::Invalid);
    }

    let lower = raw.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("file:")
        || raw.starts_with("//")
        || raw.starts_with('/')
        || raw.starts_with('\\')
    {
        return Err(ShellErrorCode::Invalid);
    }

    let (path_part, fragment) = match raw.split_once('#') {
        Some((p, frag)) => {
            let decoded = strict_single_percent_decode(frag)?;
            if contains_unsafe_chars(&decoded) {
                return Err(ShellErrorCode::Invalid);
            }
            (p, decoded)
        }
        None => (raw, String::new()),
    };

    if path_part.is_empty() || path_part.contains('?') {
        return Err(ShellErrorCode::Invalid);
    }

    let segments: Vec<&str> = path_part.split('/').collect();
    if segments.is_empty() || segments.len() > MAX_PATH_COMPONENTS {
        return Err(ShellErrorCode::Invalid);
    }

    let mut parts = Vec::with_capacity(segments.len());
    for seg in segments {
        if seg.is_empty() {
            return Err(ShellErrorCode::Invalid);
        }
        let decoded = strict_single_percent_decode(seg)?;
        if decoded == "." || decoded == ".." {
            if seg != decoded {
                return Err(ShellErrorCode::Invalid);
            }
            parts.push(decoded);
            continue;
        }
        if decoded.is_empty()
            || contains_unsafe_chars(&decoded)
            || contains_forbidden_component_chars(&decoded)
            || decoded.ends_with('.')
            || decoded.ends_with(' ')
            || is_reserved_device_name(&decoded)
        {
            return Err(ShellErrorCode::Invalid);
        }
        parts.push(decoded);
    }

    if !parts.last().is_some_and(|p| has_md_suffix(p)) {
        return Err(ShellErrorCode::Invalid);
    }

    Ok(ParsedHref {
        components: parts,
        fragment,
    })
}

fn strict_single_percent_decode(input: &str) -> Result<String, ShellErrorCode> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err(ShellErrorCode::Invalid);
            }
            let hi = hex_nibble(bytes[i + 1]).ok_or(ShellErrorCode::Invalid)?;
            let lo = hex_nibble(bytes[i + 2]).ok_or(ShellErrorCode::Invalid)?;
            let val = (hi << 4) | lo;
            if val == b'%' {
                // Reject double-encoded '%25'
                return Err(ShellErrorCode::Invalid);
            }
            out.push(val);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| ShellErrorCode::Invalid)
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn contains_unsafe_chars(s: &str) -> bool {
    s.chars().any(|c| {
        let u = c as u32;
        u <= 0x1f || (0x7f..=0x9f).contains(&u) || c == '\\'
    })
}

fn contains_forbidden_component_chars(s: &str) -> bool {
    s.chars()
        .any(|c| matches!(c, '/' | ':' | '?' | '#' | '%' | '*' | '"' | '<' | '>' | '|'))
}

fn has_md_suffix(s: &str) -> bool {
    s.len() > 3 && s[s.len() - 3..].eq_ignore_ascii_case(".md")
}

fn is_reserved_device_name(s: &str) -> bool {
    let stem = s.split('.').next().unwrap_or("");
    let lower = stem.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "con"
            | "nul"
            | "prn"
            | "aux"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

fn map_policy_error(err: SavePolicyError) -> ShellErrorCode {
    match err {
        SavePolicyError::Rejected(msg) => {
            if msg.contains("byte limit") {
                ShellErrorCode::TooLarge
            } else if msg.contains("UTF-8") {
                ShellErrorCode::Decode
            } else {
                ShellErrorCode::Invalid
            }
        }
        SavePolicyError::Io(_) => ShellErrorCode::Io,
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::*;

    static SEQ: AtomicU64 = AtomicU64::new(0);

    fn make_tree() -> (PathBuf, PathBuf, PathBuf, PathBuf, PathBuf) {
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let base = std::env::temp_dir().join(format!("fastmd-nested-{}-{seq}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let root = base.join("work");
        let sub = root.join("sub");
        fs::create_dir_all(&sub).expect("create dirs");
        let doc_a = root.join("a.md");
        let doc_b = sub.join("b.md");
        let outside = base.join("outside.md");
        fs::write(&doc_a, "# A\n").expect("write a");
        fs::write(&doc_b, "# B\n").expect("write b");
        fs::write(&outside, "# Outside\n").expect("write outside");
        (base, root, doc_a, doc_b, outside)
    }

    #[test]
    fn resolves_valid_relative_links_and_blocks_escapes() {
        let (base, root, doc_a, doc_b, _outside) = make_tree();

        let sub_res = resolve_nested_markdown("sub/b.md#sec-1", &doc_a, &root).expect("sub/b.md");
        assert_eq!(sub_res.path, fs::canonicalize(&doc_b).unwrap());
        assert_eq!(sub_res.fragment, "sec-1");

        let up_res = resolve_nested_markdown("../a.md", &doc_b, &root).expect("../a.md inside root");
        assert_eq!(up_res.path, fs::canonicalize(&doc_a).unwrap());

        assert_eq!(
            resolve_nested_markdown("../outside.md", &doc_a, &root),
            Err(ShellErrorCode::OutsideRoot)
        );
        assert_eq!(
            resolve_nested_markdown("../../outside.md", &doc_b, &root),
            Err(ShellErrorCode::OutsideRoot)
        );

        for bad in [
            "sub/b.md\0.txt",
            "%2e%2e/outside.md",
            "sub%2fb.md",
            "%252e%252e/outside.md",
            "/etc/passwd.md",
            "file:///tmp/a.md",
            "https://example.com/a.md",
            "sub\\b.md",
            "sub/b.md?x=1",
            "con.md",
            "nul.md",
            "note.txt",
            "doc.md.exe",
        ] {
            assert!(
                resolve_nested_markdown(bad, &doc_a, &root).is_err(),
                "expected {bad} to fail"
            );
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escapes_and_symlink_leaves() {
        let (base, root, doc_a, doc_b, outside) = make_tree();
        let sym_out = root.join("escape.md");
        std::os::unix::fs::symlink(&outside, &sym_out).expect("symlink outside");
        assert_eq!(
            resolve_nested_markdown("escape.md", &doc_a, &root),
            Err(ShellErrorCode::OutsideRoot)
        );

        let sym_in = root.join("alias.md");
        std::os::unix::fs::symlink(&doc_b, &sym_in).expect("symlink inside");
        assert_eq!(
            resolve_nested_markdown("alias.md", &doc_a, &root),
            Err(ShellErrorCode::OutsideRoot)
        );
        let _ = fs::remove_dir_all(&base);
    }
}
