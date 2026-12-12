use crate::backends::BackendTriggerPlan;
use crate::target::DisplayServerKind;

pub fn trigger_plan() -> BackendTriggerPlan {
    BackendTriggerPlan {
        display_server: DisplayServerKind::X11,
        frontmost_gate: "EWMH _NET_ACTIVE_WINDOW + Atspi.Application bus_name + GTK application-id",
        selection_trigger: "Nautilus Python MenuProvider Space accelerator + GDBus PreviewRequest",
        monitor_layout: "X11/GDK work-area enumeration for active GNOME session",
    }
}
