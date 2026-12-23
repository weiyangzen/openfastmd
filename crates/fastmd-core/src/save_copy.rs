use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use fastmd_contracts::shell_v2::{ShellErrorCode, MAX_COPY_CHUNK_BYTES, MAX_COPY_TOTAL_BYTES};

const TICKET_TTL: Duration = Duration::from_secs(60);
const MAX_ACTIVE_TICKETS: usize = 4;
const MAX_STEM_UTF8_BYTES: usize = 100;
static COPY_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StagedCopyPayload {
    pub ticket: String,
    pub revision: u64,
    pub suggested_filename: String,
    pub media_type: String,
    pub bytes: Vec<u8>,
    pub sha256_hex: String,
}

#[derive(Debug)]
struct TicketBuffer {
    revision: u64,
    suggested_name: String,
    media_type: String,
    created_at: Instant,
    bytes: Vec<u8>,
}

#[derive(Debug, Default)]
pub struct SaveCopyStagingStore {
    tickets: BTreeMap<String, TicketBuffer>,
}

impl SaveCopyStagingStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn invalidate_all(&mut self) {
        self.tickets.clear();
    }

    pub fn invalidate_for_revision(&mut self, new_revision: u64) {
        self.tickets.retain(|_, buf| buf.revision == new_revision);
    }

    pub fn append_chunk_at(
        &mut self,
        ticket: &str,
        revision: u64,
        suggested_name: &str,
        media_type: &str,
        offset: usize,
        chunk: &[u8],
        is_final: bool,
        now: Instant,
    ) -> Result<Option<StagedCopyPayload>, ShellErrorCode> {
        self.tickets
            .retain(|_, buf| now.saturating_duration_since(buf.created_at) <= TICKET_TTL);

        if chunk.len() > MAX_COPY_CHUNK_BYTES {
            return Err(ShellErrorCode::Invalid);
        }

        if let Some(existing) = self.tickets.get_mut(ticket) {
            if existing.revision != revision
                || existing.suggested_name != suggested_name
                || existing.media_type != media_type
                || existing.bytes.len() != offset
            {
                self.tickets.remove(ticket);
                return Err(ShellErrorCode::Invalid);
            }
            if existing.bytes.len().saturating_add(chunk.len()) > MAX_COPY_TOTAL_BYTES {
                self.tickets.remove(ticket);
                return Err(ShellErrorCode::TooLarge);
            }
            existing.bytes.extend_from_slice(chunk);
            if is_final {
                let done = self.tickets.remove(ticket).unwrap();
                return Ok(Some(finalize_payload(ticket, done)));
            }
            return Ok(None);
        }

        if offset != 0 {
            return Err(ShellErrorCode::Invalid);
        }
        if chunk.len() > MAX_COPY_TOTAL_BYTES {
            return Err(ShellErrorCode::TooLarge);
        }
        if self.tickets.len() >= MAX_ACTIVE_TICKETS {
            return Err(ShellErrorCode::Busy);
        }

        let buf = TicketBuffer {
            revision,
            suggested_name: suggested_name.to_string(),
            media_type: media_type.to_string(),
            created_at: now,
            bytes: chunk.to_vec(),
        };
        if is_final {
            return Ok(Some(finalize_payload(ticket, buf)));
        }
        self.tickets.insert(ticket.to_string(), buf);
        Ok(None)
    }

    pub fn append_chunk(
        &mut self,
        ticket: &str,
        revision: u64,
        suggested_name: &str,
        media_type: &str,
        offset: usize,
        chunk: &[u8],
        is_final: bool,
    ) -> Result<Option<StagedCopyPayload>, ShellErrorCode> {
        self.append_chunk_at(
            ticket,
            revision,
            suggested_name,
            media_type,
            offset,
            chunk,
            is_final,
            Instant::now(),
        )
    }
}

fn finalize_payload(ticket: &str, buf: TicketBuffer) -> StagedCopyPayload {
    let sha256_hex = sha256_hex(&buf.bytes);
    let suggested_filename = sanitize_copy_filename(&buf.suggested_name, &buf.media_type);
    StagedCopyPayload {
        ticket: ticket.to_string(),
        revision: buf.revision,
        suggested_filename,
        media_type: buf.media_type,
        bytes: buf.bytes,
        sha256_hex,
    }
}

pub fn expected_extension_for_media_type(media_type: &str) -> Option<&'static str> {
    match media_type.to_ascii_lowercase().as_str() {
        "text/html" => Some("html"),
        "text/markdown" => Some("md"),
        "text/plain" => Some("txt"),
        "image/svg+xml" => Some("svg"),
        "application/pdf" => Some("pdf"),
        "application/json" => Some("json"),
        _ => None,
    }
}

pub fn sanitize_copy_filename(suggested_name: &str, media_type: &str) -> String {
    let mut cleaned: String = suggested_name
        .chars()
        .filter(|&c| {
            let u = c as u32;
            if u <= 0x1f || (0x7f..=0x9f).contains(&u) || is_bidi_control(u) {
                return false;
            }
            !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .collect();

    while cleaned.ends_with('.') || cleaned.ends_with(' ') {
        cleaned.pop();
    }
    while cleaned.starts_with('.') || cleaned.starts_with(' ') {
        cleaned.remove(0);
    }

    let target_ext = expected_extension_for_media_type(media_type);
    let mut stem = cleaned;
    if let Some(ext) = target_ext {
        let suffix = format!(".{ext}");
        if stem.len() > suffix.len() && stem[stem.len() - suffix.len()..].eq_ignore_ascii_case(&suffix) {
            stem.truncate(stem.len() - suffix.len());
        } else if let Some((head, tail)) = stem.rsplit_once('.') {
            if !head.is_empty()
                && matches!(
                    tail.to_ascii_lowercase().as_str(),
                    "md" | "markdown" | "html" | "htm" | "pdf" | "json"
                )
            {
                stem = head.to_string();
            }
        }
    }

    while stem.ends_with('.') || stem.ends_with(' ') {
        stem.pop();
    }
    stem = truncate_utf8_char_boundary(&stem, MAX_STEM_UTF8_BYTES);
    while stem.ends_with('.') || stem.ends_with(' ') {
        stem.pop();
    }

    if stem.is_empty() || stem == "." || stem == ".." || is_reserved_windows_name(&stem) {
        stem = "document".to_string();
    }

    match target_ext {
        Some(ext) => format!("{stem}.{ext}"),
        None => stem,
    }
}

/// Atomically writes `payload.bytes` to `dest_path` after verifying SHA-256 and confirming
/// the destination never overwrites `source_markdown` (directly or via symlink/hardlink).
pub fn atomic_write_copy(
    dest_path: &Path,
    payload: &StagedCopyPayload,
    source_markdown: Option<&Path>,
) -> Result<(), ShellErrorCode> {
    if sha256_hex(&payload.bytes) != payload.sha256_hex {
        return Err(ShellErrorCode::Invalid);
    }
    let Some(parent) = dest_path.parent().filter(|p| !p.as_os_str().is_empty()) else {
        return Err(ShellErrorCode::Invalid);
    };
    let canonical_parent = fs::canonicalize(parent).map_err(|_| ShellErrorCode::Io)?;
    if !canonical_parent.is_dir() {
        return Err(ShellErrorCode::Io);
    }
    let file_name = dest_path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty() && *n != "." && *n != "..")
        .ok_or(ShellErrorCode::Invalid)?;
    let resolved_dest = canonical_parent.join(file_name);

    if let Some(src) = source_markdown {
        if refers_to_same_file(&resolved_dest, src) {
            return Err(ShellErrorCode::OutsideRoot);
        }
    }

    let seq = COPY_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = canonical_parent.join(format!(
        ".{file_name}.fastmd-copy-{}-{seq}",
        std::process::id()
    ));

    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&tmp_path)
        .map_err(|_| ShellErrorCode::Io)?;

    if file
        .write_all(&payload.bytes)
        .and_then(|_| file.sync_all())
        .is_err()
    {
        let _ = fs::remove_file(&tmp_path);
        return Err(ShellErrorCode::Io);
    }
    drop(file);

    if let Some(src) = source_markdown {
        if refers_to_same_file(&resolved_dest, src) {
            let _ = fs::remove_file(&tmp_path);
            return Err(ShellErrorCode::OutsideRoot);
        }
    }

    if let Err(err) = atomic_replace_file(&tmp_path, &resolved_dest) {
        let _ = fs::remove_file(&tmp_path);
        let _ = err;
        return Err(ShellErrorCode::Io);
    }

    let written = fs::read(&resolved_dest).map_err(|_| ShellErrorCode::Io)?;
    if written.len() != payload.bytes.len() || sha256_hex(&written) != payload.sha256_hex {
        return Err(ShellErrorCode::Io);
    }
    Ok(())
}

fn atomic_replace_file(tmp_path: &Path, dest_path: &Path) -> std::io::Result<()> {
    match fs::rename(tmp_path, dest_path) {
        Ok(()) => Ok(()),
        #[cfg(windows)]
        Err(_) if dest_path.exists() => {
            fs::remove_file(dest_path)?;
            fs::rename(tmp_path, dest_path)
        }
        Err(e) => Err(e),
    }
}

pub fn refers_to_same_file(lhs: &Path, rhs: &Path) -> bool {
    let lhs_canon = fs::canonicalize(lhs);
    let rhs_canon = fs::canonicalize(rhs);
    if let (Ok(a), Ok(b)) = (&lhs_canon, &rhs_canon) {
        if a == b {
            return true;
        }
    }
    if lhs == rhs {
        return true;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if let (Ok(ma), Ok(mb)) = (fs::metadata(lhs), fs::metadata(rhs)) {
            return ma.dev() == mb.dev() && ma.ino() == mb.ino();
        }
    }
    false
}

fn truncate_utf8_char_boundary(s: &str, max_bytes: usize) -> String {
    let mut end = 0;
    for (idx, ch) in s.char_indices() {
        let next = idx + ch.len_utf8();
        if next > max_bytes {
            break;
        }
        end = next;
    }
    s[..end].to_string()
}

fn is_bidi_control(u: u32) -> bool {
    u == 0x061c || (0x200e..=0x200f).contains(&u) || (0x202a..=0x202e).contains(&u)
        || (0x2066..=0x2069).contains(&u)
        || u == 0xfeff
}

fn is_reserved_windows_name(s: &str) -> bool {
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

/// Pure FIPS 180-4 SHA-256 returning lowercase 64-character hex digest.
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for block in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write as _;
        let _ = write!(out, "{word:08x}");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn sanitizes_filenames_stages_chunks_and_blocks_source_overwrite() {
        assert_eq!(sanitize_copy_filename("CON", "text/html"), "document.html");
        assert_eq!(sanitize_copy_filename("guide.md", "text/html"), "guide.html");
        assert_eq!(sanitize_copy_filename("bad/name\u{202e}.html", "text/html"), "badname.html");

        let mut store = SaveCopyStagingStore::new();
        let t0 = Instant::now();
        let ticket = "11111111-2222-4333-8444-555555555555";
        assert_eq!(
            store.append_chunk_at(ticket, 1, "note.html", "text/html", 5, b"x", false, t0),
            Err(ShellErrorCode::Invalid)
        );
        assert_eq!(
            store.append_chunk_at(ticket, 1, "note.html", "text/html", 0, b"<html>", false, t0),
            Ok(None)
        );
        let payload = store
            .append_chunk_at(ticket, 1, "note.html", "text/html", 6, b"</html>", true, t0)
            .expect("final chunk")
            .expect("payload");
        assert_eq!(payload.bytes, b"<html></html>");
        assert_eq!(payload.sha256_hex, sha256_hex(b"<html></html>"));

        let dir = std::env::temp_dir().join(format!("fastmd-copy-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir");
        let src_md = dir.join("source.md");
        fs::write(&src_md, "# Original\n").expect("write src");

        // Refuses overwriting source .md directly
        assert_eq!(
            atomic_write_copy(&src_md, &payload, Some(&src_md)),
            Err(ShellErrorCode::OutsideRoot)
        );
        assert_eq!(fs::read_to_string(&src_md).unwrap(), "# Original\n");

        // Succeeds writing to sibling copy atomically
        let out_html = dir.join("note.html");
        atomic_write_copy(&out_html, &payload, Some(&src_md)).expect("atomic write copy");
        assert_eq!(fs::read(&out_html).unwrap(), b"<html></html>");

        let _ = fs::remove_dir_all(&dir);
    }
}
