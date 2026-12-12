pub const TARGET_DISTRO_NAME: &str = "Ubuntu";
pub const TARGET_DISTRO_VERSION_PREFIX: &str = "24.04";
pub const TARGET_DESKTOP: &str = "GNOME";
pub const TARGET_FILE_MANAGER: &str = "Files / Nautilus";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisplayServerKind {
    Wayland,
    X11,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionContext {
    pub distro_name: String,
    pub distro_version: String,
    pub desktop: String,
    pub display_server: DisplayServerKind,
}

impl SessionContext {
    pub fn is_supported_surface(&self) -> bool {
        self.distro_name.eq_ignore_ascii_case(TARGET_DISTRO_NAME)
            && self
                .distro_version
                .trim()
                .starts_with(TARGET_DISTRO_VERSION_PREFIX)
            && desktop_matches_gnome(&self.desktop)
    }
}

fn desktop_matches_gnome(value: &str) -> bool {
    value
        .split(':')
        .any(|segment| segment.trim().eq_ignore_ascii_case(TARGET_DESKTOP))
}

pub fn supported_surface_label() -> &'static str {
    "Ubuntu 24.04 + GNOME Files / Nautilus"
}
