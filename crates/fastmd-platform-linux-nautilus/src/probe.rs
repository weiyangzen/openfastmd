use fastmd_platform::{
    ScenarioStepDecision, TriggerScenario, TriggerScenarioReport, TriggerScenarioStep,
};

use crate::dbus_previewer::{ForwardError, ForwardReason, SystemPreviewerForwarder};
use crate::target::{DisplayServerKind, SessionContext};
use crate::trigger::{LinuxTriggerMode, NautilusTriggerSource, PreviewDispatchOutcome};

#[derive(Debug, Default)]
pub struct RecordingForwarder {
    pub calls: Vec<(Vec<String>, ForwardReason)>,
}

impl SystemPreviewerForwarder for RecordingForwarder {
    fn forward_uris(&mut self, uris: &[String], reason: ForwardReason) -> Result<(), ForwardError> {
        self.calls.push((uris.to_vec(), reason));
        Ok(())
    }
}

fn default_ubuntu_session() -> SessionContext {
    SessionContext {
        distro_name: "Ubuntu".to_string(),
        distro_version: "24.04 LTS".to_string(),
        desktop: "ubuntu:GNOME".to_string(),
        display_server: DisplayServerKind::Wayland,
    }
}

pub fn evaluate_linux_trigger_scenarios(
    scenarios: &[TriggerScenario],
) -> Vec<TriggerScenarioReport> {
    scenarios
        .iter()
        .map(|scenario| {
            let mut source = NautilusTriggerSource::new(
                default_ubuntu_session(),
                LinuxTriggerMode::NautilusPreviewer,
                scenario.other_edition_holds_trigger,
                false,
                RecordingForwarder::default(),
            );
            let decisions = scenario
                .steps
                .iter()
                .enumerate()
                .map(|(step, item)| {
                    let outcome = match item {
                        TriggerScenarioStep::Selection { .. } => "none",
                        TriggerScenarioStep::Key { .. } => {
                            source.handle_keyboard_event_passthrough()
                        }
                        TriggerScenarioStep::PreviewRequest { preview_request } => {
                            match source.handle_dbus_show_files(&preview_request.uris, false) {
                                PreviewDispatchOutcome::Preview(_) => "preview",
                                PreviewDispatchOutcome::Forward { .. } => "forward",
                                PreviewDispatchOutcome::Close => "close",
                            }
                        }
                    };
                    ScenarioStepDecision { step, outcome }
                })
                .collect();

            TriggerScenarioReport {
                name: scenario.name.clone(),
                trigger_installed: source.trigger_installed(),
                file_reads: source.file_reads(),
                decisions,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    use fastmd_contracts::wire::OpenVia;
    use fastmd_platform::{
        evaluate_trigger_scenarios, TriggerEvent, TriggerSource, TriggerSourceKind,
    };
    use serde::Deserialize;

    use super::*;
    use crate::dbus_previewer::{
        render_user_dbus_service, NAUTILUS_PREVIEWER_BUS_NAME, NAUTILUS_PREVIEWER_OBJECT_PATH,
    };

    static SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(label: &str) -> PathBuf {
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "fastmd-linux-trigger-{label}-{}-{seq}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[derive(Deserialize)]
    struct ProbeInput {
        op: String,
        #[serde(default)]
        scenarios: Vec<TriggerScenario>,
    }

    #[test]
    fn fastmd_probe() {
        let Ok(in_path) = std::env::var("FASTMD_PROBE_IN") else {
            return;
        };
        let out_path = std::env::var("FASTMD_PROBE_OUT").expect("FASTMD_PROBE_OUT must be set");
        let raw = fs::read_to_string(&in_path).expect("read FASTMD_PROBE_IN");
        let input: ProbeInput = serde_json::from_str(&raw).expect("parse probe input");
        assert_eq!(input.op, "trigger");
        let payload = serde_json::json!({
            "scenarios": evaluate_linux_trigger_scenarios(&input.scenarios),
        });
        fs::write(
            &out_path,
            serde_json::to_vec(&payload).expect("serialize probe output"),
        )
        .expect("write FASTMD_PROBE_OUT");
    }

    #[test]
    fn nautilus_trigger_source_previews_single_local_md_and_forwards_rest() {
        let dir = temp_dir("route");
        let md = dir.join("note.md");
        let txt = dir.join("note.txt");
        let md_dir = dir.join("dir.md");
        fs::write(&md, "# Hello\n").expect("md");
        fs::write(&txt, "plain\n").expect("txt");
        fs::create_dir_all(&md_dir).expect("dir");

        let mut source = NautilusTriggerSource::new(
            default_ubuntu_session(),
            LinuxTriggerMode::NautilusPreviewer,
            false,
            true,
            RecordingForwarder::default(),
        );
        assert!(source.trigger_installed());
        assert_eq!(
            source.source_kind(),
            TriggerSourceKind::FileManagerSelection
        );
        assert!(source.capabilities().supports_preview_trigger);

        let file_uri = |p: &std::path::Path| {
            let s = p.to_string_lossy().replace('\\', "/");
            if s.starts_with('/') {
                format!("file://{s}")
            } else {
                format!("file:///{s}")
            }
        };
        let md_uri = file_uri(&md);
        let txt_uri = file_uri(&txt);
        let dir_uri = file_uri(&md_dir);

        assert_eq!(
            source.handle_dbus_show_file(&md_uri, 42, false),
            PreviewDispatchOutcome::Preview(md.clone())
        );
        assert_eq!(source.file_reads(), 0);
        assert_eq!(
            source.poll_event().expect("poll"),
            Some(TriggerEvent::PreviewRequest(md.clone()))
        );
        assert_eq!(source.last_open_via(), Some(OpenVia::Space));

        // Repeat ShowFile with close_if_already_shown toggles closed.
        assert_eq!(
            source.handle_dbus_show_file(&md_uri, 42, true),
            PreviewDispatchOutcome::Close
        );
        assert_eq!(
            source.poll_event().expect("poll close"),
            Some(TriggerEvent::Close)
        );

        // Non-md, multi-select, directory, and sftp remote must forward untouched.
        assert!(matches!(
            source.handle_dbus_show_file(&txt_uri, 42, false),
            PreviewDispatchOutcome::Forward {
                reason: ForwardReason::NonMarkdownFile,
                ..
            }
        ));
        assert!(matches!(
            source.handle_dbus_show_files(&[md_uri.clone(), txt_uri], false),
            PreviewDispatchOutcome::Forward {
                reason: ForwardReason::MultipleItemsSelected,
                ..
            }
        ));
        assert!(matches!(
            source.handle_dbus_show_file(&dir_uri, 42, false),
            PreviewDispatchOutcome::Forward {
                reason: ForwardReason::MissingOrDirectoryTarget,
                ..
            }
        ));
        assert!(matches!(
            source.handle_dbus_show_file("sftp://files.example/notes/a.md", 42, false),
            PreviewDispatchOutcome::Forward {
                reason: ForwardReason::RemoteOrNonFileUri,
                ..
            }
        ));
        assert!(source.poll_event().expect("poll empty").is_none());
        assert_eq!(source.file_reads(), 0);
        assert_eq!(source.handle_keyboard_event_passthrough(), "pass");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cross_edition_mutex_disables_dbus_takeover_while_preserving_open_with() {
        let dir = temp_dir("mutex");
        let md = dir.join("doc.md");
        fs::write(&md, "# Mutex test\n").expect("md");

        let first = NautilusTriggerSource::with_runtime_mutex(
            default_ubuntu_session(),
            LinuxTriggerMode::NautilusPreviewer,
            &dir,
            true,
        )
        .expect("first runtime mutex");
        assert!(first.trigger_installed());

        let mut second = NautilusTriggerSource::with_runtime_mutex(
            default_ubuntu_session(),
            LinuxTriggerMode::NautilusPreviewer,
            &dir,
            true,
        )
        .expect("second runtime mutex");
        assert!(!second.trigger_installed());
        assert!(!second.capabilities().supports_preview_trigger);
        assert_eq!(second.source_kind(), TriggerSourceKind::FileAssociation);

        let s = md.to_string_lossy().replace('\\', "/");
        let md_uri = if s.starts_with('/') {
            format!("file://{s}")
        } else {
            format!("file:///{s}")
        };
        assert!(matches!(
            second.handle_dbus_show_file(&md_uri, 1, false),
            PreviewDispatchOutcome::Forward {
                reason: ForwardReason::TriggerDisabledByPeerEdition,
                ..
            }
        ));
        assert_eq!(second.handle_open_with_uri(&md_uri), Some(md.clone()));
        assert_eq!(second.last_open_via(), Some(OpenVia::OpenWith));
        assert_eq!(
            second.poll_event().expect("poll open-with"),
            Some(TriggerEvent::PreviewRequest(md))
        );

        drop(first);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn renders_user_dbus_service_for_nautilus_previewer() {
        let svc = render_user_dbus_service("/usr/bin/fastmd");
        assert!(svc.contains(&format!("Name={NAUTILUS_PREVIEWER_BUS_NAME}")));
        assert!(svc.contains("Exec=/usr/bin/fastmd --dbus-previewer"));
        assert_eq!(NAUTILUS_PREVIEWER_OBJECT_PATH, "/org/gnome/NautilusPreviewer");
        let _ = evaluate_trigger_scenarios(&[]);
    }
}
