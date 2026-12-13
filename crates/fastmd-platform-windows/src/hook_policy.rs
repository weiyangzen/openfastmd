use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

use crate::selection_cache::{ExplorerSelectionCache, HookSignal, HookSpaceDecision};

pub const MOD_SHIFT: u8 = 1 << 0;
pub const MOD_CONTROL: u8 = 1 << 1;
pub const MOD_ALT: u8 = 1 << 2;
pub const MOD_WIN: u8 = 1 << 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HookKeyKind {
    Space,
    Escape,
    Modifier(u8),
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyTransition {
    Press,
    Release,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HookKeyEvent {
    pub key: HookKeyKind,
    pub transition: KeyTransition,
    pub modifiers: u8,
    pub repeat: bool,
}

impl HookKeyEvent {
    pub fn space(modifiers: u8, repeat: bool) -> Self {
        Self {
            key: HookKeyKind::Space,
            transition: KeyTransition::Press,
            modifiers,
            repeat,
        }
    }

    pub fn escape(modifiers: u8, repeat: bool) -> Self {
        Self {
            key: HookKeyKind::Escape,
            transition: KeyTransition::Press,
            modifiers,
            repeat,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HookKeyOutcome {
    Pass,
    ConsumePreview,
    ConsumeClose,
}

impl HookKeyOutcome {
    pub fn as_probe_str(self) -> &'static str {
        match self {
            Self::Pass => "pass",
            Self::ConsumePreview => "preview",
            Self::ConsumeClose => "close",
        }
    }

    pub fn consumes_key(self) -> bool {
        !matches!(self, Self::Pass)
    }
}

/// Lock-free processor executed synchronously inside `WH_KEYBOARD_LL` (or deterministic probes).
#[derive(Debug, Default)]
pub struct HookEventProcessor {
    space_down: AtomicBool,
    held_modifiers: AtomicU8,
}

impl HookEventProcessor {
    pub fn new() -> Self {
        Self::default()
    }

    /// Processes a synthetic or normalized key event against the atomic selection cache.
    pub fn process_event(
        &self,
        cache: &ExplorerSelectionCache,
        event: HookKeyEvent,
    ) -> HookKeyOutcome {
        if let HookKeyKind::Modifier(bit) = event.key {
            match event.transition {
                KeyTransition::Press => {
                    self.held_modifiers.fetch_or(bit, Ordering::AcqRel);
                }
                KeyTransition::Release => {
                    self.held_modifiers.fetch_and(!bit, Ordering::AcqRel);
                }
            }
            return HookKeyOutcome::Pass;
        }

        if event.transition == KeyTransition::Release {
            if event.key == HookKeyKind::Space {
                self.space_down.store(false, Ordering::Release);
            }
            return HookKeyOutcome::Pass;
        }

        let modifiers = event.modifiers | self.held_modifiers.load(Ordering::Acquire);
        match event.key {
            HookKeyKind::Space => {
                if modifiers != 0 || event.repeat {
                    return HookKeyOutcome::Pass;
                }
                match cache.evaluate_space_atomic() {
                    HookSpaceDecision::Pass => HookKeyOutcome::Pass,
                    HookSpaceDecision::Preview { generation } => {
                        let _ = cache.push_hook_signal(HookSignal::Preview { generation });
                        HookKeyOutcome::ConsumePreview
                    }
                    HookSpaceDecision::Close { .. } => {
                        let _ = cache.push_hook_signal(HookSignal::Close);
                        HookKeyOutcome::ConsumeClose
                    }
                }
            }
            HookKeyKind::Escape => {
                if modifiers != 0 || event.repeat {
                    return HookKeyOutcome::Pass;
                }
                if cache.evaluate_escape_atomic() {
                    let _ = cache.push_hook_signal(HookSignal::Close);
                    HookKeyOutcome::ConsumeClose
                } else {
                    HookKeyOutcome::Pass
                }
            }
            HookKeyKind::Modifier(_) | HookKeyKind::Other => HookKeyOutcome::Pass,
        }
    }

    /// Processes a raw Windows `WH_KEYBOARD_LL` transition with automatic repeat detection.
    pub fn process_raw_ll_key(
        &self,
        cache: &ExplorerSelectionCache,
        key: HookKeyKind,
        transition: KeyTransition,
        alt_down_flag: bool,
    ) -> HookKeyOutcome {
        let repeat = if key == HookKeyKind::Space {
            match transition {
                KeyTransition::Press => self.space_down.swap(true, Ordering::AcqRel),
                KeyTransition::Release => {
                    self.space_down.store(false, Ordering::Release);
                    false
                }
            }
        } else {
            false
        };
        let modifiers = if alt_down_flag { MOD_ALT } else { 0 };
        self.process_event(
            cache,
            HookKeyEvent {
                key,
                transition,
                modifiers,
                repeat,
            },
        )
    }

    pub fn sync_held_modifiers(&self, mask: u8) {
        self.held_modifiers.store(mask, Ordering::Release);
    }
}

pub fn modifier_bit_from_name(name: &str) -> u8 {
    match name.trim().to_ascii_lowercase().as_str() {
        "shift" => MOD_SHIFT,
        "ctrl" | "control" => MOD_CONTROL,
        "alt" | "option" | "menu" => MOD_ALT,
        "win" | "meta" | "super" | "cmd" | "command" => MOD_WIN,
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::selection_cache::{CachedSelectionItem, ExplorerSelectionSnapshot};

    #[test]
    fn raw_ll_repeat_and_modifiers_pass_space_untouched() {
        let cache = ExplorerSelectionCache::new(true);
        cache.update_from_snapshot(ExplorerSelectionSnapshot {
            foreground_is_explorer: true,
            elevated_unhookable: false,
            editing_text: false,
            items: vec![CachedSelectionItem::new(r"C:\Notes\a.md", true, true)],
        });
        let proc = HookEventProcessor::new();

        assert_eq!(
            proc.process_raw_ll_key(&cache, HookKeyKind::Space, KeyTransition::Press, false),
            HookKeyOutcome::ConsumePreview
        );
        // Auto-repeat while key remains down must pass untouched.
        assert_eq!(
            proc.process_raw_ll_key(&cache, HookKeyKind::Space, KeyTransition::Press, false),
            HookKeyOutcome::Pass
        );
        assert_eq!(
            proc.process_raw_ll_key(&cache, HookKeyKind::Space, KeyTransition::Release, false),
            HookKeyOutcome::Pass
        );
        // Second distinct press closes preview.
        assert_eq!(
            proc.process_raw_ll_key(&cache, HookKeyKind::Space, KeyTransition::Press, false),
            HookKeyOutcome::ConsumeClose
        );
    }
}
