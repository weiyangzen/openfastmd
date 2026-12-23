use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::BackgroundMode;

pub const SHELL_VERSION_V2: u8 = 2;
pub const MAX_COPY_CHUNK_BYTES: usize = 262_144;
pub const MAX_COPY_TOTAL_BYTES: usize = 33_554_432;
pub const FALLBACK_REQUEST_ID: &str = "00000000-0000-0000-0000-000000000000";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ShellErrorCode {
    Invalid,
    Stale,
    Busy,
    OutsideRoot,
    GrantRequired,
    Unsupported,
    NotFound,
    TooLarge,
    Decode,
    Conflict,
    Cancelled,
    Io,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LaunchKind {
    Manager,
    Explicit,
    Recent,
    Nested,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ShellCloseReason {
    Escape,
    Space,
    FocusLost,
    OutsideClick,
    AppSwitch,
}

impl ShellCloseReason {
    pub fn is_passive_dismissal(self) -> bool {
        matches!(self, Self::FocusLost | Self::OutsideClick | Self::AppSwitch)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Escape => "escape",
            Self::Space => "space",
            Self::FocusLost => "focus-lost",
            Self::OutsideClick => "outside-click",
            Self::AppSwitch => "app-switch",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShellCapabilitiesV2 {
    pub can_pin: bool,
    pub can_open_nested: bool,
    pub can_resize: bool,
    pub can_save_copy: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShellReply<T> {
    Ok { id: String, value: T },
    Err {
        id: String,
        code: ShellErrorCode,
        retryable: bool,
    },
}

impl<T> ShellReply<T> {
    pub fn ok(id: impl Into<String>, value: T) -> Self {
        Self::Ok {
            id: id.into(),
            value,
        }
    }

    pub fn err(id: &str, code: ShellErrorCode, retryable: bool) -> Self {
        let safe_id = if is_valid_uuid(id) {
            id.to_string()
        } else {
            FALLBACK_REQUEST_ID.to_string()
        };
        Self::Err {
            id: safe_id,
            code,
            retryable,
        }
    }

    pub fn is_ok(&self) -> bool {
        matches!(self, Self::Ok { .. })
    }

    pub fn error_code(&self) -> Option<ShellErrorCode> {
        match self {
            Self::Err { code, .. } => Some(*code),
            Self::Ok { .. } => None,
        }
    }
}

impl<T: Serialize> Serialize for ShellReply<T> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Ok { id, value } => {
                let obj = json!({ "id": id, "ok": true, "value": value });
                obj.serialize(serializer)
            }
            Self::Err {
                id,
                code,
                retryable,
            } => {
                let obj = json!({
                    "id": id,
                    "ok": false,
                    "code": code,
                    "retryable": retryable,
                });
                obj.serialize(serializer)
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AcceptedAck {
    pub seq: u64,
    pub accepted: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PinAck {
    pub pinned: bool,
    pub seq: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenNestedAck {
    pub opened: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SaveCopyOutcome {
    Saved,
    Cancelled,
    Staged,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveCopyAck {
    pub outcome: SaveCopyOutcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saved_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutAck {
    pub seq: u64,
    pub selected_width_tier_index: usize,
    pub actual_width: u32,
    pub background_mode: BackgroundMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReaderReadyRequest {
    pub v: u8,
    pub id: String,
    pub session_id: String,
    pub revision: u64,
    pub seq: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetEditingStateRequest {
    pub v: u8,
    pub id: String,
    pub session_id: String,
    pub revision: u64,
    pub editing: bool,
    pub dirty: bool,
    pub saving: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RequestPreviewCloseRequest {
    pub v: u8,
    pub id: String,
    pub session_id: String,
    pub revision: u64,
    pub reason: ShellCloseReason,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetPinnedRequest {
    pub v: u8,
    pub id: String,
    pub session_id: String,
    pub revision: u64,
    pub pinned: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenNestedMarkdownRequest {
    pub v: u8,
    pub id: String,
    pub session_id: String,
    pub revision: u64,
    pub document_id: String,
    pub raw_href: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AdjustWidthTierRequest {
    pub v: u8,
    pub id: String,
    pub session_id: String,
    pub revision: u64,
    pub delta: i8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToggleBackgroundModeRequest {
    pub v: u8,
    pub id: String,
    pub session_id: String,
    pub revision: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveCopyRequest {
    pub v: u8,
    pub id: String,
    pub session_id: String,
    pub revision: u64,
    pub ticket: String,
    pub suggested_name: String,
    pub media_type: String,
    pub offset: usize,
    pub bytes: Vec<u8>,
    #[serde(rename = "final")]
    pub is_final: bool,
}

pub fn is_valid_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    for (idx, &ch) in b.iter().enumerate() {
        if matches!(idx, 8 | 13 | 18 | 23) {
            if ch != b'-' {
                return false;
            }
        } else if !ch.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

pub fn is_valid_suggested_name(name: &str) -> bool {
    if name.is_empty() || name.chars().count() > 255 || name == "." || name == ".." {
        return false;
    }
    !name
        .chars()
        .any(|c| matches!(c, '/' | '\\' | ':') || (c as u32) <= 0x1f)
}

pub fn is_valid_media_type(media_type: &str) -> bool {
    let Some((top, sub)) = media_type.split_once('/') else {
        return false;
    };
    if top.is_empty() || sub.is_empty() || sub.contains('/') {
        return false;
    }
    let valid_top = top
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'+' | b'-'));
    let valid_sub = sub
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'+' | b'-'));
    valid_top && valid_sub
}

pub fn extract_request_id(raw: &Value) -> String {
    raw.get("id")
        .and_then(Value::as_str)
        .filter(|s| is_valid_uuid(s))
        .unwrap_or(FALLBACK_REQUEST_ID)
        .to_string()
}

pub fn validate_envelope(v: u8, id: &str, session_id: &str) -> Result<(), ShellErrorCode> {
    if v != SHELL_VERSION_V2 || !is_valid_uuid(id) || !is_valid_uuid(session_id) {
        return Err(ShellErrorCode::Invalid);
    }
    Ok(())
}

pub fn parse_strict_request<T: DeserializeOwned>(raw: &Value) -> Result<T, ShellErrorCode> {
    if !raw.is_object() {
        return Err(ShellErrorCode::Invalid);
    }
    serde_json::from_value(raw.clone()).map_err(|_| ShellErrorCode::Invalid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_shell_v2_requests_and_replies() {
        let id = "11111111-2222-4333-8444-555555555555";
        let session = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

        let raw = json!({
            "v": 2,
            "id": id,
            "sessionId": session,
            "revision": 3,
            "pinned": true
        });
        let req: SetPinnedRequest = parse_strict_request(&raw).expect("valid pin request");
        assert!(validate_envelope(req.v, &req.id, &req.session_id).is_ok());
        assert!(req.pinned);

        // Unknown fields must be rejected
        let extra = json!({
            "v": 2,
            "id": id,
            "sessionId": session,
            "revision": 3,
            "pinned": true,
            "label": "spoofed"
        });
        assert!(parse_strict_request::<SetPinnedRequest>(&extra).is_err());

        // Non-bool pinned must be rejected
        let non_bool = json!({
            "v": 2,
            "id": id,
            "sessionId": session,
            "revision": 3,
            "pinned": 1
        });
        assert!(parse_strict_request::<SetPinnedRequest>(&non_bool).is_err());

        // Reply serializes with exact keys
        let ok_reply = serde_json::to_value(ShellReply::ok(id, PinAck { pinned: true, seq: 2 }))
            .expect("serialize ok");
        assert_eq!(ok_reply, json!({ "id": id, "ok": true, "value": { "pinned": true, "seq": 2 } }));

        let err_reply = serde_json::to_value(ShellReply::<PinAck>::err(
            id,
            ShellErrorCode::OutsideRoot,
            false,
        ))
        .expect("serialize err");
        assert_eq!(
            err_reply,
            json!({ "id": id, "ok": false, "code": "OUTSIDE_ROOT", "retryable": false })
        );
    }
}
