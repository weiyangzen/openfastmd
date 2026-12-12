use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use fastmd_contracts::wire::{
    validate_wire_value, AppDataOp, AppDataRequest, RecentLedger, RecentLedgerEntry,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

static FILE_SEQ: AtomicU64 = AtomicU64::new(0);
const MAX_RECENT_ENTRIES: usize = 32;

#[derive(Debug)]
pub struct HostAppDataStore {
    path: PathBuf,
    entries: BTreeMap<String, String>,
}

impl HostAppDataStore {
    pub fn new(dir: &Path) -> Self {
        let path = dir.join("app_data.json");
        let entries = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<BTreeMap<String, String>>(&raw).ok())
            .unwrap_or_default();
        Self { path, entries }
    }

    pub fn handle_request(&mut self, value: &Value) -> Result<Value, String> {
        validate_wire_value("appDataRequest", value).map_err(|e| e.join("; "))?;
        let req: AppDataRequest =
            serde_json::from_value(value.clone()).map_err(|e| e.to_string())?;
        match req.op {
            AppDataOp::Get => {
                let key = req.key.ok_or_else(|| "missing key".to_string())?;
                match self.entries.get(&key) {
                    Some(v) => Ok(json!({ "value": v })),
                    None => Ok(json!({})),
                }
            }
            AppDataOp::Put => {
                let key = req.key.ok_or_else(|| "missing key".to_string())?;
                let val = req.value.ok_or_else(|| "missing value".to_string())?;
                self.entries.insert(key, val);
                self.persist()?;
                let keys: Vec<String> = self.entries.keys().cloned().collect();
                Ok(json!({ "keys": keys }))
            }
            AppDataOp::Delete => {
                let key = req.key.ok_or_else(|| "missing key".to_string())?;
                self.entries.remove(&key);
                self.persist()?;
                let keys: Vec<String> = self.entries.keys().cloned().collect();
                Ok(json!({ "keys": keys }))
            }
            AppDataOp::Clear => {
                self.entries.clear();
                self.persist()?;
                Ok(json!({ "keys": [] }))
            }
        }
    }

    fn persist(&self) -> Result<(), String> {
        let raw = serde_json::to_string_pretty(&self.entries).map_err(|e| e.to_string())?;
        atomic_write(&self.path, raw.as_bytes())
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct LedgerSidecar {
    paths: BTreeMap<String, PathBuf>,
}

#[derive(Debug)]
pub struct HostRecentLedgerStore {
    ledger_path: PathBuf,
    sidecar_path: PathBuf,
    entries: Vec<RecentLedgerEntry>,
    host_paths: BTreeMap<String, PathBuf>,
}

impl HostRecentLedgerStore {
    pub fn new(dir: &Path) -> Self {
        let ledger_path = dir.join("recent_ledger.json");
        let sidecar_path = dir.join("recent_ledger_paths.json");
        let entries = fs::read_to_string(&ledger_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<RecentLedger>(&raw).ok())
            .map(|l| l.entries)
            .unwrap_or_default();
        let host_paths = fs::read_to_string(&sidecar_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<LedgerSidecar>(&raw).ok())
            .map(|s| s.paths)
            .unwrap_or_default();
        Self {
            ledger_path,
            sidecar_path,
            entries,
            host_paths,
        }
    }

    pub fn record_open(
        &mut self,
        entry_id: String,
        display_name: String,
        redacted_path: String,
        opened_at: String,
        host_path: PathBuf,
    ) -> Result<(), String> {
        self.entries.retain(|e| e.entry_id != entry_id);
        self.entries.insert(
            0,
            RecentLedgerEntry {
                entry_id: entry_id.clone(),
                display_name,
                redacted_path,
                last_opened_at: opened_at,
                missing: !host_path.is_file(),
            },
        );
        self.host_paths.insert(entry_id, host_path);
        if self.entries.len() > MAX_RECENT_ENTRIES {
            let dropped: Vec<String> = self
                .entries
                .drain(MAX_RECENT_ENTRIES..)
                .map(|e| e.entry_id)
                .collect();
            for id in dropped {
                self.host_paths.remove(&id);
            }
        }
        self.persist()
    }

    pub fn snapshot(&mut self) -> Result<RecentLedger, String> {
        for entry in &mut self.entries {
            entry.missing = self
                .host_paths
                .get(&entry.entry_id)
                .is_none_or(|p| !p.is_file());
        }
        let ledger = RecentLedger {
            entries: self.entries.clone(),
        };
        let encoded = serde_json::to_value(&ledger).map_err(|e| e.to_string())?;
        validate_wire_value("recentLedger", &encoded).map_err(|e| e.join("; "))?;
        Ok(ledger)
    }

    pub fn resolve_host_path(&self, entry_id: &str) -> Option<&Path> {
        self.host_paths.get(entry_id).map(PathBuf::as_path)
    }

    fn persist(&self) -> Result<(), String> {
        let ledger = RecentLedger {
            entries: self.entries.clone(),
        };
        let ledger_json = serde_json::to_string_pretty(&ledger).map_err(|e| e.to_string())?;
        atomic_write(&self.ledger_path, ledger_json.as_bytes())?;
        let sidecar_json = serde_json::to_string_pretty(&LedgerSidecar {
            paths: self.host_paths.clone(),
        })
        .map_err(|e| e.to_string())?;
        atomic_write(&self.sidecar_path, sidecar_json.as_bytes())
    }
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create_dir_all failed: {e}"))?;
        let seq = FILE_SEQ.fetch_add(1, Ordering::Relaxed);
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("data.json");
        let tmp = parent.join(format!(".{name}.tmp-{}-{seq}", std::process::id()));
        let mut f = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp)
            .map_err(|e| format!("temp open failed: {e}"))?;
        if let Err(err) = f.write_all(bytes).and_then(|_| f.sync_all()) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("temp write failed: {err}"));
        }
        drop(f);
        if let Err(err) = fs::rename(&tmp, path) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("rename failed: {err}"));
        }
        return Ok(());
    }
    Err("missing parent directory".to_string())
}
