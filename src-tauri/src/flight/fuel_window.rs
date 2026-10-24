//! Compare fuel over the normal one-second monitoring interval, not per render frame.
#[derive(Default)]
pub struct FuelWindow {
    baseline: Option<(u64, f64)>,
    previous: Option<(u64, bool)>,
}

impl FuelWindow {
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    pub fn observe(&mut self, timestamp_ms: u64, fuel_lbs: f64, on_ground: bool) -> Option<f64> {
        if !fuel_lbs.is_finite() || fuel_lbs < 0.0 {
            self.reset();
            return None;
        }
        let contiguous_airborne = self.previous.is_some_and(|(previous, was_ground)| {
            !was_ground && !on_ground && timestamp_ms > previous && timestamp_ms - previous <= 2500
        });
        self.previous = Some((timestamp_ms, on_ground));
        if !contiguous_airborne {
            self.baseline = Some((timestamp_ms, fuel_lbs));
            return None;
        }
        let (started_at, baseline) = self.baseline?;
        if timestamp_ms - started_at < 1000 {
            return None;
        }
        self.baseline = Some((timestamp_ms, fuel_lbs));
        let increase = fuel_lbs - baseline;
        (increase > 50.0).then_some(increase)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_fuel_trajectory_has_same_events_at_one_twenty_and_sixty_hz() {
        for hz in [1, 20, 60] {
            let mut monitor = FuelWindow::default();
            let events: Vec<_> = (0..=3 * hz)
                .filter_map(|index| {
                    let ms = index * 1000 / hz;
                    monitor.observe(ms, 10000.0 + ms as f64 * 0.1, false)
                })
                .collect();
            assert_eq!(events, vec![100.0, 100.0, 100.0], "{hz} Hz");
        }
    }

    #[test]
    fn threshold_is_strict_and_ground_or_missing_intervals_do_not_count() {
        let mut monitor = FuelWindow::default();
        assert_eq!(monitor.observe(0, 10000.0, false), None);
        assert_eq!(monitor.observe(1000, 10050.0, false), None);
        assert!(monitor.observe(2000, 10100.1, false).is_some());
        assert_eq!(monitor.observe(3000, 11000.0, true), None);
        assert_eq!(monitor.observe(4000, 12000.0, false), None);
        assert_eq!(monitor.observe(9000, 13000.0, false), None);
        assert_eq!(monitor.observe(8000, 14000.0, false), None);
        monitor.reset();
        assert_eq!(monitor.observe(10000, 15000.0, false), None);
        assert_eq!(monitor.observe(11000, f64::NAN, false), None);
        assert_eq!(monitor.observe(12000, 16000.0, false), None);
    }
}
