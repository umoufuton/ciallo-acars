//! Admission checks for starting a flight from the current simulator state.
use super::xplane_monitor::MonitoringState;
use crate::models::flight::SimEnvironment;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source { Msfs, XPlane }

impl Source {
    pub fn of(environment: &SimEnvironment) -> Option<Self> {
        match environment.simulator.as_str() {
            "Microsoft Flight Simulator" | "Microsoft Flight Simulator 2020" | "Microsoft Flight Simulator 2024" => Some(Self::Msfs),
            "X-Plane 11" | "X-Plane 12" => Some(Self::XPlane),
            _ => None,
        }
    }
}

pub fn start_environment(
    connected: bool,
    monitoring: Option<&MonitoringState>,
    environment: Option<SimEnvironment>,
) -> Result<SimEnvironment, String> {
    if !connected {
        return Err("Not connected to a simulator".into());
    }
    // Paused live sessions may start a flight; the monitor will retain the
    // suspension until resume. Replay and unknown state cannot establish one.
    if !matches!(monitoring, Some(MonitoringState::Ready | MonitoringState::Paused)) {
        return Err("Simulator monitoring is not ready to start a flight".into());
    }
    environment.filter(|e| Source::of(e).is_some())
        .ok_or_else(|| "Simulator identity is not available".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn environment(source: &str) -> SimEnvironment {
        SimEnvironment { simulator: source.into(), ..Default::default() }
    }

    #[test]
    fn both_live_sources_preserve_identity_and_allow_pause_without_fabricating_metadata() {
        for source in ["Microsoft Flight Simulator 2020", "Microsoft Flight Simulator 2024", "X-Plane 11", "X-Plane 12"] {
            for state in [MonitoringState::Ready, MonitoringState::Paused] {
                assert_eq!(start_environment(true, Some(&state), Some(environment(source))).unwrap().simulator, source);
            }
        }
        for env in [None, Some(environment("")), Some(environment("  "))] {
            assert!(start_environment(true, Some(&MonitoringState::Ready), env).is_err());
        }
    }

    #[test]
    fn stale_connected_flag_cannot_admit_replay_missing_or_rejected_instance() {
        for state in [None, Some(MonitoringState::Replay), Some(MonitoringState::Missing("engines")),
            Some(MonitoringState::DifferentInstance), Some(MonitoringState::Duplicate)] {
            assert!(start_environment(true, state.as_ref(), Some(environment("X-Plane 12"))).is_err());
        }
        assert!(start_environment(false, Some(&MonitoringState::Ready), Some(environment("X-Plane 12"))).is_err());
    }
}
