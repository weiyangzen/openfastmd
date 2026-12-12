//! Display-server planning for GNOME Files / Nautilus trigger sources.

pub mod wayland;
pub mod x11;

use crate::target::DisplayServerKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BackendTriggerPlan {
    pub display_server: DisplayServerKind,
    pub frontmost_gate: &'static str,
    pub selection_trigger: &'static str,
    pub monitor_layout: &'static str,
}
