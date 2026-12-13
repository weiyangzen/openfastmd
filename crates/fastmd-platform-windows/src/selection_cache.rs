use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

const BIT_KNOWN: u64 = 1 << 0;
const BIT_FOREGROUND_EXPLORER: u64 = 1 << 1;
const BIT_NOT_EDITING_TEXT: u64 = 1 << 2;
const BIT_SINGLE_LOCAL_MD: u64 = 1 << 3;
const BIT_TRIGGER_INSTALLED: u64 = 1 << 4;
const BIT_PREVIEW_VISIBLE: u64 = 1 << 5;
const BIT_ELEVATED_UNHOOKABLE: u64 = 1 << 6;
const BIT_FOREGROUND_SELF_PREVIEW: u64 = 1 << 7;
const BIT_PREVIEW_EDITING: u64 = 1 << 8;
const FLAG_MASK: u64 = 0x3ff;
const GEN_SHIFT: u32 = 10;
const MAX_GEN: u64 = (1u64 << 52) - 1;

const QUEUE_CAP: usize = 32;
const KIND_PREVIEW: u64 = 1;
const KIND_CLOSE: u64 = 2;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedSelectionItem {
    pub path: PathBuf,
    pub is_regular_file: bool,
    pub is_local: bool,
}

impl CachedSelectionItem {
    pub fn new(path: impl Into<PathBuf>, is_regular_file: bool, is_local: bool) -> Self {
        Self {
            path: path.into(),
            is_regular_file,
            is_local,
        }
    }

    pub fn is_local_markdown_file(&self) -> bool {
        self.is_regular_file
            && self.is_local
            && self
                .path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ExplorerSelectionSnapshot {
    pub foreground_is_explorer: bool,
    pub elevated_unhookable: bool,
    pub editing_text: bool,
    pub items: Vec<CachedSelectionItem>,
}

impl ExplorerSelectionSnapshot {
    pub fn single_local_markdown_path(&self) -> Option<&PathBuf> {
        if self.items.len() != 1 {
            return None;
        }
        let item = &self.items[0];
        if item.is_local_markdown_file() {
            Some(&item.path)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HookSpaceDecision {
    Pass,
    Preview { generation: u64 },
    Close { generation: u64 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HookSignal {
    Preview { generation: u64 },
    Close,
}

#[derive(Debug)]
struct SpscHookQueue {
    head: AtomicUsize,
    tail: AtomicUsize,
    slots: [AtomicU64; QUEUE_CAP],
}

impl Default for SpscHookQueue {
    fn default() -> Self {
        Self {
            head: AtomicUsize::new(0),
            tail: AtomicUsize::new(0),
            slots: std::array::from_fn(|_| AtomicU64::new(0)),
        }
    }
}

impl SpscHookQueue {
    fn push(&self, signal: HookSignal) -> bool {
        let tail = self.tail.load(Ordering::Relaxed);
        let head = self.head.load(Ordering::Acquire);
        if tail.wrapping_sub(head) >= QUEUE_CAP {
            return false;
        }
        let packed = match signal {
            HookSignal::Preview { generation } => (generation << 2) | KIND_PREVIEW,
            HookSignal::Close => KIND_CLOSE,
        };
        self.slots[tail % QUEUE_CAP].store(packed, Ordering::Relaxed);
        self.tail.store(tail.wrapping_add(1), Ordering::Release);
        true
    }

    fn pop(&self) -> Option<HookSignal> {
        let head = self.head.load(Ordering::Relaxed);
        let tail = self.tail.load(Ordering::Acquire);
        if head == tail {
            return None;
        }
        let packed = self.slots[head % QUEUE_CAP].load(Ordering::Relaxed);
        self.head.store(head.wrapping_add(1), Ordering::Release);
        match packed & 0b11 {
            KIND_PREVIEW => Some(HookSignal::Preview {
                generation: packed >> 2,
            }),
            KIND_CLOSE => Some(HookSignal::Close),
            _ => None,
        }
    }
}

#[derive(Debug, Default)]
struct CachedPathStore {
    current_gen: u64,
    current_path: Option<PathBuf>,
    previous_gen: u64,
    previous_path: Option<PathBuf>,
}

/// Lock-free atomic selection cache updated from Shell events and read inside `WH_KEYBOARD_LL`.
///
/// The keyboard hook callback reads only `atomic_bits` and pushes to the wait-free SPSC ring;
/// it never locks `path_store`, invokes COM, touches the filesystem, or calls into WebView.
#[derive(Debug)]
pub struct ExplorerSelectionCache {
    atomic_bits: AtomicU64,
    hook_queue: SpscHookQueue,
    path_store: Mutex<CachedPathStore>,
}

impl ExplorerSelectionCache {
    pub fn new(trigger_installed: bool) -> Self {
        let init_bits = if trigger_installed {
            BIT_TRIGGER_INSTALLED
        } else {
            0
        };
        Self {
            atomic_bits: AtomicU64::new(init_bits),
            hook_queue: SpscHookQueue::default(),
            path_store: Mutex::new(CachedPathStore::default()),
        }
    }

    pub fn is_trigger_installed(&self) -> bool {
        (self.atomic_bits.load(Ordering::Acquire) & BIT_TRIGGER_INSTALLED) != 0
    }

    pub fn is_known(&self) -> bool {
        (self.atomic_bits.load(Ordering::Acquire) & BIT_KNOWN) != 0
    }

    pub fn is_preview_visible(&self) -> bool {
        (self.atomic_bits.load(Ordering::Acquire) & BIT_PREVIEW_VISIBLE) != 0
    }

    pub fn set_trigger_installed(&self, installed: bool) {
        if installed {
            self.atomic_bits
                .fetch_or(BIT_TRIGGER_INSTALLED, Ordering::AcqRel);
        } else {
            self.atomic_bits
                .fetch_and(!BIT_TRIGGER_INSTALLED, Ordering::AcqRel);
        }
    }

    pub fn set_preview_visible(&self, visible: bool) {
        if visible {
            self.atomic_bits
                .fetch_or(BIT_PREVIEW_VISIBLE, Ordering::AcqRel);
        } else {
            self.atomic_bits
                .fetch_and(!(BIT_PREVIEW_VISIBLE | BIT_FOREGROUND_SELF_PREVIEW), Ordering::AcqRel);
        }
    }

    pub fn set_foreground_self_preview(&self, focused: bool) {
        if focused {
            self.atomic_bits
                .fetch_or(BIT_FOREGROUND_SELF_PREVIEW, Ordering::AcqRel);
        } else {
            self.atomic_bits
                .fetch_and(!BIT_FOREGROUND_SELF_PREVIEW, Ordering::AcqRel);
        }
    }

    pub fn set_preview_editing(&self, editing: bool) {
        if editing {
            self.atomic_bits
                .fetch_or(BIT_PREVIEW_EDITING, Ordering::AcqRel);
        } else {
            self.atomic_bits
                .fetch_and(!BIT_PREVIEW_EDITING, Ordering::AcqRel);
        }
    }

    pub fn mark_unknown(&self) {
        if let Ok(mut store) = self.path_store.lock() {
            let next_gen = (store.current_gen + 1).min(MAX_GEN);
            store.previous_gen = store.current_gen;
            store.previous_path = store.current_path.take();
            store.current_gen = next_gen;
        }
        let mut cur = self.atomic_bits.load(Ordering::Acquire);
        loop {
            let preserved = cur
                & (BIT_TRIGGER_INSTALLED
                    | BIT_PREVIEW_VISIBLE
                    | BIT_FOREGROUND_SELF_PREVIEW
                    | BIT_PREVIEW_EDITING);
            let generation = (((cur >> GEN_SHIFT) + 1).min(MAX_GEN)) << GEN_SHIFT;
            let next = generation | preserved;
            match self.atomic_bits.compare_exchange_weak(
                cur,
                next,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => break,
                Err(actual) => cur = actual,
            }
        }
    }

    /// Commits an updated Explorer selection snapshot from the Shell event worker.
    /// Zero files are opened or read.
    pub fn update_from_snapshot(&self, snapshot: ExplorerSelectionSnapshot) {
        let single_md = snapshot.single_local_markdown_path().cloned();
        let mut new_flags = BIT_KNOWN;
        if snapshot.foreground_is_explorer {
            new_flags |= BIT_FOREGROUND_EXPLORER;
        }
        if !snapshot.editing_text {
            new_flags |= BIT_NOT_EDITING_TEXT;
        }
        if single_md.is_some() {
            new_flags |= BIT_SINGLE_LOCAL_MD;
        }
        if snapshot.elevated_unhookable {
            new_flags |= BIT_ELEVATED_UNHOOKABLE;
        }

        let next_gen = if let Ok(mut store) = self.path_store.lock() {
            let next_gen = if store.current_gen >= MAX_GEN {
                1
            } else {
                store.current_gen + 1
            };
            store.previous_gen = store.current_gen;
            store.previous_path = store.current_path.take();
            store.current_gen = next_gen;
            store.current_path = single_md;
            next_gen
        } else {
            ((self.atomic_bits.load(Ordering::Acquire) >> GEN_SHIFT) + 1).min(MAX_GEN)
        };

        let mut cur = self.atomic_bits.load(Ordering::Acquire);
        loop {
            let preserved = cur
                & (BIT_TRIGGER_INSTALLED
                    | BIT_PREVIEW_VISIBLE
                    | BIT_FOREGROUND_SELF_PREVIEW
                    | BIT_PREVIEW_EDITING);
            let next = (next_gen << GEN_SHIFT) | (new_flags & FLAG_MASK) | preserved;
            match self.atomic_bits.compare_exchange_weak(
                cur,
                next,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => break,
                Err(actual) => cur = actual,
            }
        }
    }

    /// Lock-free atomic evaluation intended exclusively for `WH_KEYBOARD_LL` callback execution.
    pub fn evaluate_space_atomic(&self) -> HookSpaceDecision {
        let mut cur = self.atomic_bits.load(Ordering::Acquire);
        loop {
            let was_visible = (cur & BIT_PREVIEW_VISIBLE) != 0;
            let can_close_self = was_visible
                && (cur & BIT_TRIGGER_INSTALLED) != 0
                && (cur & BIT_FOREGROUND_SELF_PREVIEW) != 0
                && (cur & BIT_PREVIEW_EDITING) == 0;
            if !allows_space_toggle(cur) && !can_close_self {
                return HookSpaceDecision::Pass;
            }
            let next = if was_visible {
                cur & !(BIT_PREVIEW_VISIBLE | BIT_FOREGROUND_SELF_PREVIEW)
            } else {
                cur | BIT_PREVIEW_VISIBLE
            };
            match self.atomic_bits.compare_exchange_weak(
                cur,
                next,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => {
                    let generation = cur >> GEN_SHIFT;
                    return if was_visible {
                        HookSpaceDecision::Close { generation }
                    } else {
                        HookSpaceDecision::Preview { generation }
                    };
                }
                Err(actual) => cur = actual,
            }
        }
    }

    /// Lock-free atomic evaluation for `Escape`: intercepts only while FastMD preview is visible.
    pub fn evaluate_escape_atomic(&self) -> bool {
        let mut cur = self.atomic_bits.load(Ordering::Acquire);
        loop {
            if (cur & BIT_TRIGGER_INSTALLED) == 0 || (cur & BIT_PREVIEW_VISIBLE) == 0 {
                return false;
            }
            let next = cur & !BIT_PREVIEW_VISIBLE;
            match self.atomic_bits.compare_exchange_weak(
                cur,
                next,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => return true,
                Err(actual) => cur = actual,
            }
        }
    }

    pub fn push_hook_signal(&self, signal: HookSignal) -> bool {
        self.hook_queue.push(signal)
    }

    pub fn pop_hook_signal(&self) -> Option<HookSignal> {
        self.hook_queue.pop()
    }

    /// Resolves the cached path for a hook-emitted generation without reading the filesystem.
    pub fn cached_path_for_generation(&self, generation: u64) -> Option<PathBuf> {
        let store = self.path_store.lock().ok()?;
        if store.current_gen == generation {
            store.current_path.clone()
        } else if store.previous_gen == generation {
            store.previous_path.clone()
        } else {
            None
        }
    }
}

fn allows_space_toggle(bits: u64) -> bool {
    let required = BIT_TRIGGER_INSTALLED
        | BIT_KNOWN
        | BIT_FOREGROUND_EXPLORER
        | BIT_NOT_EDITING_TEXT
        | BIT_SINGLE_LOCAL_MD;
    (bits & required) == required && (bits & BIT_ELEVATED_UNHOOKABLE) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_and_non_matching_states_pass_space_without_touching_disk() {
        let cache = ExplorerSelectionCache::new(true);
        assert_eq!(cache.evaluate_space_atomic(), HookSpaceDecision::Pass);

        cache.update_from_snapshot(ExplorerSelectionSnapshot {
            foreground_is_explorer: true,
            elevated_unhookable: true,
            editing_text: false,
            items: vec![CachedSelectionItem::new(r"C:\Notes\a.md", true, true)],
        });
        assert_eq!(cache.evaluate_space_atomic(), HookSpaceDecision::Pass);

        cache.update_from_snapshot(ExplorerSelectionSnapshot {
            foreground_is_explorer: true,
            elevated_unhookable: false,
            editing_text: false,
            items: vec![CachedSelectionItem::new(r"C:\Notes\a.md", true, true)],
        });
        let first = cache.evaluate_space_atomic();
        assert!(matches!(first, HookSpaceDecision::Preview { .. }));
        if let HookSpaceDecision::Preview { generation } = first {
            assert_eq!(
                cache.cached_path_for_generation(generation),
                Some(PathBuf::from(r"C:\Notes\a.md"))
            );
        }
        assert!(matches!(
            cache.evaluate_space_atomic(),
            HookSpaceDecision::Close { .. }
        ));

        // Real Windows 11 case: once FastMD preview takes foreground focus, foreground is no longer
        // Explorer, yet pressing Space while focused in FastMD (and not editing) must close preview.
        let reopen = cache.evaluate_space_atomic();
        assert!(matches!(reopen, HookSpaceDecision::Preview { .. }));
        cache.set_foreground_self_preview(true);
        cache.update_from_snapshot(ExplorerSelectionSnapshot::default());
        cache.set_preview_editing(true);
        assert_eq!(cache.evaluate_space_atomic(), HookSpaceDecision::Pass);
        cache.set_preview_editing(false);
        assert!(matches!(
            cache.evaluate_space_atomic(),
            HookSpaceDecision::Close { .. }
        ));
    }

    #[test]
    fn disabled_trigger_always_passes_and_escape_only_intercepts_when_visible() {
        let cache = ExplorerSelectionCache::new(false);
        cache.update_from_snapshot(ExplorerSelectionSnapshot {
            foreground_is_explorer: true,
            elevated_unhookable: false,
            editing_text: false,
            items: vec![CachedSelectionItem::new(r"C:\Notes\a.md", true, true)],
        });
        assert_eq!(cache.evaluate_space_atomic(), HookSpaceDecision::Pass);
        assert!(!cache.evaluate_escape_atomic());

        cache.set_trigger_installed(true);
        assert!(matches!(
            cache.evaluate_space_atomic(),
            HookSpaceDecision::Preview { .. }
        ));
        assert!(cache.evaluate_escape_atomic());
        assert!(!cache.evaluate_escape_atomic());
    }
}
