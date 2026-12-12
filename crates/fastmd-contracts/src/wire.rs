use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fingerprint {
    pub mtime_ms: f64,
    pub byte_size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocumentEdit {
    pub start_line: u64,
    pub end_line: u64,
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourcePatch {
    pub fence_index: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mallard: Option<Map<String, Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<DocumentEdit>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveRequest {
    pub document_id: String,
    pub expected_fingerprint: Fingerprint,
    pub edit: DocumentEdit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SaveStatus {
    Saved,
    Conflict,
    Rejected,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveResult {
    pub document_id: String,
    pub status: SaveStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<Fingerprint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OpenVia {
    Space,
    OpenWith,
    Picker,
    Share,
    ExplicitPath,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocumentOpened {
    pub document_id: String,
    pub display_name: String,
    pub redacted_path: String,
    pub opened_at: String,
    pub via: OpenVia,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AppDataOp {
    Get,
    Put,
    Delete,
    Clear,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppDataRequest {
    pub op: AppDataOp,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecentLedgerEntry {
    pub entry_id: String,
    pub display_name: String,
    pub redacted_path: String,
    pub last_opened_at: String,
    pub missing: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecentLedger {
    pub entries: Vec<RecentLedgerEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BridgeMessageKind {
    Request,
    Response,
    Event,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BridgeMessage {
    pub v: u8,
    pub id: String,
    pub kind: BridgeMessageKind,
    #[serde(rename = "type")]
    pub msg_type: String,
    pub payload: Map<String, Value>,
}

pub fn is_valid_app_data_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    bytes[1..].iter().all(|b| {
        b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(*b, b'.' | b'_' | b'-')
    })
}

pub fn is_valid_redacted_path(path: &str) -> bool {
    if path.is_empty() {
        return false;
    }
    let bytes = path.as_bytes();
    if matches!(bytes[0], b'/' | b'\\') {
        return false;
    }
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return false;
    }
    true
}

pub fn is_valid_iso_utc(ts: &str) -> bool {
    let Some(body) = ts.strip_suffix('Z') else {
        return false;
    };
    let (main, frac) = match body.split_once('.') {
        Some((m, f)) => (m, Some(f)),
        None => (body, None),
    };
    if let Some(f) = frac {
        if f.is_empty() || f.len() > 9 || !f.bytes().all(|b| b.is_ascii_digit()) {
            return false;
        }
    }
    let b = main.as_bytes();
    if b.len() != 19 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return false;
    }
    let digits = |slice: &[u8]| -> Option<u32> {
        if !slice.iter().all(|c| c.is_ascii_digit()) {
            return None;
        }
        std::str::from_utf8(slice).ok()?.parse::<u32>().ok()
    };
    let (Some(year), Some(month), Some(day), Some(hour), Some(minute), Some(second)) = (
        digits(&b[0..4]),
        digits(&b[5..7]),
        digits(&b[8..10]),
        digits(&b[11..13]),
        digits(&b[14..16]),
        digits(&b[17..19]),
    ) else {
        return false;
    };
    if !(1..=12).contains(&month) || hour > 23 || minute > 59 || second > 59 {
        return false;
    }
    let is_leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if is_leap { 29 } else { 28 },
        _ => return false,
    };
    (1..=max_day).contains(&day)
}

pub fn validate_wire_value(kind: &str, value: &Value) -> Result<(), Vec<String>> {
    let mut errors = Vec::new();
    match kind {
        "sourcePatch" => validate_source_patch(value, "sourcePatch", &mut errors),
        "fingerprint" => validate_fingerprint(value, "fingerprint", &mut errors),
        "documentEdit" => validate_document_edit(value, "documentEdit", &mut errors),
        "saveRequest" => validate_save_request(value, "saveRequest", &mut errors),
        "saveResult" => validate_save_result(value, "saveResult", &mut errors),
        "documentOpened" => validate_document_opened(value, "documentOpened", &mut errors),
        "appDataRequest" => validate_app_data_request(value, "appDataRequest", &mut errors),
        "recentLedger" => validate_recent_ledger(value, "recentLedger", &mut errors),
        "bridgeMessage" => validate_bridge_message(value, "bridgeMessage", &mut errors),
        _ => errors.push(format!("unknown wire kind: {kind}")),
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors)
    }
}

fn expect_obj<'a>(
    value: &'a Value,
    allowed: &[&str],
    path: &str,
    errors: &mut Vec<String>,
) -> Option<&'a Map<String, Value>> {
    let Some(obj) = value.as_object() else {
        errors.push(format!("{path}: expected object"));
        return None;
    };
    for key in obj.keys() {
        if !allowed.contains(&key.as_str()) {
            errors.push(format!("{path}: unknown key {key}"));
        }
    }
    Some(obj)
}

fn non_empty_str<'a>(
    obj: &'a Map<String, Value>,
    key: &str,
    path: &str,
    errors: &mut Vec<String>,
) -> Option<&'a str> {
    match obj.get(key) {
        Some(Value::String(s)) if !s.is_empty() => Some(s.as_str()),
        _ => {
            errors.push(format!("{path}.{key}: required non-empty string"));
            None
        }
    }
}

fn int_min(
    obj: &Map<String, Value>,
    key: &str,
    min: u64,
    path: &str,
    errors: &mut Vec<String>,
) -> Option<u64> {
    let val = obj.get(key)?;
    if let Some(u) = val.as_u64() {
        if u >= min {
            return Some(u);
        }
    } else if let Some(f) = val.as_f64() {
        if f.is_finite() && f >= (min as f64) && f <= (u64::MAX as f64) && f.fract() == 0.0 {
            return Some(f as u64);
        }
    }
    errors.push(format!("{path}.{key}: expected integer >= {min}"));
    None
}

fn check_int_min(
    obj: &Map<String, Value>,
    key: &str,
    min: u64,
    path: &str,
    errors: &mut Vec<String>,
) -> Option<u64> {
    if !obj.contains_key(key) {
        errors.push(format!("{path}.{key}: required integer >= {min}"));
        return None;
    }
    int_min(obj, key, min, path, errors)
}

fn check_num_min(
    obj: &Map<String, Value>,
    key: &str,
    min: f64,
    path: &str,
    errors: &mut Vec<String>,
) {
    match obj.get(key).and_then(Value::as_f64) {
        Some(n) if n.is_finite() && n >= min => {}
        _ => errors.push(format!("{path}.{key}: expected finite number >= {min}")),
    }
}

fn validate_fingerprint(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(value, &["mtimeMs", "byteSize"], path, errors) else {
        return;
    };
    check_num_min(obj, "mtimeMs", 0.0, path, errors);
    check_int_min(obj, "byteSize", 0, path, errors);
}

fn validate_document_edit(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(value, &["startLine", "endLine", "lines"], path, errors) else {
        return;
    };
    let start = check_int_min(obj, "startLine", 1, path, errors);
    let end = check_int_min(obj, "endLine", 1, path, errors);
    if let (Some(s), Some(e)) = (start, end) {
        if e < s {
            errors.push(format!("{path}.endLine: must be >= startLine"));
        }
    }
    match obj.get("lines") {
        Some(Value::Array(items)) => {
            if items.iter().any(|item| !item.is_string()) {
                errors.push(format!("{path}.lines: expected string[]"));
            }
        }
        _ => errors.push(format!("{path}.lines: required string[]")),
    }
}

fn validate_source_patch(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(value, &["fenceIndex", "mallard", "source"], path, errors) else {
        return;
    };
    check_int_min(obj, "fenceIndex", 0, path, errors);
    let has_mallard = obj.contains_key("mallard");
    let has_source = obj.contains_key("source");
    if !has_mallard && !has_source {
        errors.push(format!("{path}: require mallard or source"));
    }
    if let Some(m) = obj.get("mallard") {
        if !m.is_object() {
            errors.push(format!("{path}.mallard: expected object"));
        }
    }
    if let Some(src) = obj.get("source") {
        validate_document_edit(src, &format!("{path}.source"), errors);
    }
}

fn validate_save_request(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(
        value,
        &["documentId", "expectedFingerprint", "edit"],
        path,
        errors,
    ) else {
        return;
    };
    non_empty_str(obj, "documentId", path, errors);
    match obj.get("expectedFingerprint") {
        Some(fp) => validate_fingerprint(fp, &format!("{path}.expectedFingerprint"), errors),
        None => errors.push(format!("{path}.expectedFingerprint: required")),
    }
    match obj.get("edit") {
        Some(edit) => validate_document_edit(edit, &format!("{path}.edit"), errors),
        None => errors.push(format!("{path}.edit: required")),
    }
}

fn validate_save_result(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(
        value,
        &["documentId", "status", "fingerprint", "message"],
        path,
        errors,
    ) else {
        return;
    };
    non_empty_str(obj, "documentId", path, errors);
    let status = match obj.get("status").and_then(Value::as_str) {
        Some(s @ ("saved" | "conflict" | "rejected")) => Some(s),
        _ => {
            errors.push(format!("{path}.status: invalid"));
            None
        }
    };
    if let Some(fp) = obj.get("fingerprint") {
        validate_fingerprint(fp, &format!("{path}.fingerprint"), errors);
    } else if status == Some("saved") {
        errors.push(format!("{path}.fingerprint: required when saved"));
    }
    if let Some(msg) = obj.get("message") {
        if !msg.is_string() {
            errors.push(format!("{path}.message: expected string"));
        }
    }
}

fn validate_document_opened(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(
        value,
        &["documentId", "displayName", "redactedPath", "openedAt", "via"],
        path,
        errors,
    ) else {
        return;
    };
    non_empty_str(obj, "documentId", path, errors);
    non_empty_str(obj, "displayName", path, errors);
    if !non_empty_str(obj, "redactedPath", path, errors).is_some_and(is_valid_redacted_path) {
        errors.push(format!("{path}.redactedPath: must be non-empty relative path"));
    }
    if !non_empty_str(obj, "openedAt", path, errors).is_some_and(is_valid_iso_utc) {
        errors.push(format!("{path}.openedAt: invalid ISO-8601 UTC timestamp"));
    }
    if !matches!(
        obj.get("via").and_then(Value::as_str),
        Some("space" | "open-with" | "picker" | "share" | "explicit-path")
    ) {
        errors.push(format!("{path}.via: invalid"));
    }
}

fn validate_app_data_request(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(value, &["op", "key", "value"], path, errors) else {
        return;
    };
    let op = match obj.get("op").and_then(Value::as_str) {
        Some(s @ ("get" | "put" | "delete" | "clear")) => Some(s),
        _ => {
            errors.push(format!("{path}.op: invalid"));
            None
        }
    };
    match obj.get("key") {
        Some(Value::String(k)) if is_valid_app_data_key(k) => {}
        Some(_) => errors.push(format!("{path}.key: invalid key")),
        None if op != Some("clear") => errors.push(format!("{path}.key: required")),
        None => {}
    }
    match obj.get("value") {
        Some(Value::String(_)) => {}
        Some(_) => errors.push(format!("{path}.value: expected string")),
        None if op == Some("put") => errors.push(format!("{path}.value: required for put")),
        None => {}
    }
}

fn validate_recent_ledger(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(value, &["entries"], path, errors) else {
        return;
    };
    let Some(entries) = obj.get("entries").and_then(Value::as_array) else {
        errors.push(format!("{path}.entries: required array"));
        return;
    };
    for (idx, item) in entries.iter().enumerate() {
        let ep = format!("{path}.entries[{idx}]");
        let Some(entry) = expect_obj(
            item,
            &["entryId", "displayName", "redactedPath", "lastOpenedAt", "missing"],
            &ep,
            errors,
        ) else {
            continue;
        };
        non_empty_str(entry, "entryId", &ep, errors);
        non_empty_str(entry, "displayName", &ep, errors);
        if !non_empty_str(entry, "redactedPath", &ep, errors).is_some_and(is_valid_redacted_path) {
            errors.push(format!("{ep}.redactedPath: invalid"));
        }
        if !non_empty_str(entry, "lastOpenedAt", &ep, errors).is_some_and(is_valid_iso_utc) {
            errors.push(format!("{ep}.lastOpenedAt: invalid"));
        }
        if !entry.get("missing").is_some_and(Value::is_boolean) {
            errors.push(format!("{ep}.missing: required boolean"));
        }
    }
}

fn validate_bridge_message(value: &Value, path: &str, errors: &mut Vec<String>) {
    let Some(obj) = expect_obj(value, &["v", "id", "kind", "type", "payload"], path, errors)
    else {
        return;
    };
    let v_ok = match obj.get("v") {
        Some(v) => v.as_u64() == Some(1) || v.as_f64() == Some(1.0),
        None => false,
    };
    if !v_ok {
        errors.push(format!("{path}.v: expected 1"));
    }
    non_empty_str(obj, "id", path, errors);
    if !matches!(
        obj.get("kind").and_then(Value::as_str),
        Some("request" | "response" | "event")
    ) {
        errors.push(format!("{path}.kind: invalid"));
    }
    non_empty_str(obj, "type", path, errors);
    if !obj.get("payload").is_some_and(Value::is_object) {
        errors.push(format!("{path}.payload: required object"));
    }
}
