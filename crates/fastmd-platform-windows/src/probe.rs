use std::path::PathBuf;

use fastmd_platform::{
    ScenarioStepDecision, SelectionStepInput, TriggerEvent, TriggerScenario,
    TriggerScenarioReport, TriggerScenarioStep, TriggerSource,
};

use crate::hook_policy::{HookKeyEvent, HookKeyKind, HookKeyOutcome, modifier_bit_from_name};
use crate::selection_cache::{CachedSelectionItem, ExplorerSelectionSnapshot};
use crate::trigger_source::WindowsTriggerSource;

pub fn evaluate_windows_trigger_scenarios(
    scenarios: &[TriggerScenario],
) -> Vec<TriggerScenarioReport> {
    scenarios
        .iter()
        .map(|scenario| {
            let mut source = WindowsTriggerSource::new_headless(scenario.other_edition_holds_trigger);
            let decisions = scenario
                .steps
                .iter()
                .enumerate()
                .map(|(step, input)| ScenarioStepDecision {
                    step,
                    outcome: execute_probe_step(&mut source, input),
                })
                .collect();
            TriggerScenarioReport {
                name: scenario.name.clone(),
                trigger_installed: source.is_trigger_installed(),
                file_reads: source.file_reads(),
                decisions,
            }
        })
        .collect()
}

fn execute_probe_step(source: &mut WindowsTriggerSource, step: &TriggerScenarioStep) -> &'static str {
    match step {
        TriggerScenarioStep::Selection { selection } => {
            match selection {
                SelectionStepInput::Unknown { .. } => source.mark_selection_unknown(),
                SelectionStepInput::Known {
                    foreground,
                    editing_text,
                    items,
                } => {
                    let cached_items = items
                        .iter()
                        .map(|item| {
                            CachedSelectionItem::new(
                                PathBuf::from(&item.path),
                                item.kind == "file",
                                !item.path.contains("://"),
                            )
                        })
                        .collect();
                    source.update_selection_snapshot(ExplorerSelectionSnapshot {
                        foreground_is_explorer: foreground == "file-manager",
                        elevated_unhookable: foreground == "elevated",
                        editing_text: *editing_text,
                        items: cached_items,
                    });
                }
            }
            "none"
        }
        TriggerScenarioStep::Key { key } => {
            let kind = if key.key.eq_ignore_ascii_case("space") {
                HookKeyKind::Space
            } else if key.key.eq_ignore_ascii_case("escape") || key.key.eq_ignore_ascii_case("esc")
            {
                HookKeyKind::Escape
            } else {
                HookKeyKind::Other
            };
            let mut mods = 0u8;
            for name in &key.modifiers {
                let bit = modifier_bit_from_name(name);
                mods |= if bit != 0 { bit } else { 1 << 7 };
            }
            let outcome = source.handle_hook_key(match kind {
                HookKeyKind::Space => HookKeyEvent::space(mods, key.repeat),
                HookKeyKind::Escape => HookKeyEvent::escape(mods, key.repeat),
                _ => HookKeyEvent {
                    key: kind,
                    transition: crate::hook_policy::KeyTransition::Press,
                    modifiers: mods,
                    repeat: key.repeat,
                },
            });
            let event = source.poll_event().expect("poll trigger event");
            match outcome {
                HookKeyOutcome::ConsumePreview => {
                    assert!(matches!(event, Some(TriggerEvent::PreviewRequest(_))));
                }
                HookKeyOutcome::ConsumeClose => {
                    assert_eq!(event, Some(TriggerEvent::Close));
                }
                HookKeyOutcome::Pass => {
                    assert_eq!(event, None);
                }
            }
            outcome.as_probe_str()
        }
        TriggerScenarioStep::PreviewRequest { .. } => "forward",
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use serde::Deserialize;

    use super::*;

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
            "scenarios": evaluate_windows_trigger_scenarios(&input.scenarios),
        });
        fs::write(
            &out_path,
            serde_json::to_vec(&payload).expect("serialize probe output"),
        )
        .expect("write FASTMD_PROBE_OUT");
    }

    #[test]
    fn evaluates_all_windows_trigger_contract_scenarios() {
        let raw = serde_json::json!([
            {"name": "single-md-space", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": [{"path": "notes/a.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "space-again-closes", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": [{"path": "notes/a.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "zero-selection", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": []}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "multi-selection", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": [{"path": "notes/a.md", "kind": "file"}, {"path": "notes/b.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "non-md", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": [{"path": "notes/a.txt", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "md-directory", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": [{"path": "notes/x.md", "kind": "directory"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "text-editing", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": true, "items": [{"path": "notes/a.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "modifier-space", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": [{"path": "notes/a.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": ["shift"], "repeat": false}}]},
            {"name": "auto-repeat", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": [{"path": "notes/a.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": true}}]},
            {"name": "foreground-not-file-manager", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "other", "editingText": false, "items": [{"path": "notes/a.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "elevated-window-passes", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"foreground": "elevated", "editingText": false, "items": [{"path": "notes/a.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "unknown-selection-state", "otherEditionHoldsTrigger": false, "steps": [{"selection": {"state": "unknown"}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]},
            {"name": "second-edition-holds-trigger", "otherEditionHoldsTrigger": true, "steps": [{"selection": {"foreground": "file-manager", "editingText": false, "items": [{"path": "notes/a.md", "kind": "file"}]}}, {"key": {"key": "space", "modifiers": [], "repeat": false}}]}
        ]);
        let scenarios: Vec<TriggerScenario> = serde_json::from_value(raw).expect("valid scenarios");
        let reports = evaluate_windows_trigger_scenarios(&scenarios);
        let outcomes = |name: &str| -> Vec<&'static str> {
            reports
                .iter()
                .find(|r| r.name == name)
                .unwrap()
                .decisions
                .iter()
                .map(|d| d.outcome)
                .collect()
        };
        assert_eq!(outcomes("single-md-space"), vec!["none", "preview"]);
        assert_eq!(outcomes("space-again-closes"), vec!["none", "preview", "close"]);
        for name in [
            "zero-selection",
            "multi-selection",
            "non-md",
            "md-directory",
            "text-editing",
            "modifier-space",
            "auto-repeat",
            "foreground-not-file-manager",
            "elevated-window-passes",
            "unknown-selection-state",
            "second-edition-holds-trigger",
        ] {
            assert_eq!(outcomes(name), vec!["none", "pass"], "scenario {name}");
        }
        assert!(!reports.last().unwrap().trigger_installed);
        assert!(reports.iter().all(|r| r.file_reads == 0));
    }
}
