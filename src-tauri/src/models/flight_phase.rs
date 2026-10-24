use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum FlightPhase {
    Preflight,
    PushingBack,
    TaxiingOut,
    TakingOff,
    Climbing,
    Cruising,
    StepClimb,
    Descending,
    Approaching,
    TaxiingIn,
    Arriving,
}

impl Default for FlightPhase {
    fn default() -> Self {
        FlightPhase::Preflight
    }
}
