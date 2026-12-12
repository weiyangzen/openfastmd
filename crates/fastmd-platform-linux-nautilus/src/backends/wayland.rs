use crate::backends::BackendTriggerPlan;
use crate::target::DisplayServerKind;

pub fn trigger_plan() -> BackendTriggerPlan {
    BackendTriggerPlan {
        display_server: DisplayServerKind::Wayland,
        frontmost_gate: "AT-SPI focused accessible + GTK/GApplication application-id / Wayland app_id",
        selection_trigger: "Nautilus Python MenuProvider Space accelerator + GDBus PreviewRequest",
        monitor_layout: "GNOME/GDK work-area enumeration for active Wayland session",
    }
}
