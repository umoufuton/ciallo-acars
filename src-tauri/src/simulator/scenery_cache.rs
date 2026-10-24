//! One asynchronous scenery load per monitor worker, keyed to the plugin instance.
use super::{airport_index::AirportIndex, scenery};
use ciallo_simulator_protocol::Snapshot;
use serde::Serialize;
use std::{
    io,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tokio::task::JoinHandle;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum SceneryStatus {
    Unavailable,
    Loading,
    Ready { airports: usize },
    Failed,
}
impl Default for SceneryStatus {
    fn default() -> Self {
        Self::Unavailable
    }
}
#[derive(Clone, PartialEq, Eq)]
struct Key {
    path: String,
    version: i32,
    session: String,
    generation: u64,
}
struct Job {
    key: Key,
    cancelled: Arc<AtomicBool>,
    task: JoinHandle<io::Result<AirportIndex>>,
}
pub struct SceneryCache {
    key: Option<Key>,
    job: Option<Job>,
    pub index: Option<AirportIndex>,
    pub status: SceneryStatus,
}
impl Default for SceneryCache {
    fn default() -> Self {
        Self {
            key: None,
            job: None,
            index: None,
            status: SceneryStatus::Unavailable,
        }
    }
}
impl Drop for SceneryCache {
    fn drop(&mut self) {
        if let Some(job) = &self.job {
            job.cancelled.store(true, Ordering::Release);
        }
    }
}
impl SceneryCache {
    pub fn runway_membership(
        &self,
        snapshot: &Snapshot,
        latitude: f64,
        longitude: f64,
    ) -> Option<bool> {
        self.index_for(snapshot)?
            .runway_membership(latitude, longitude)
    }

    pub fn index_for(&self, snapshot: &Snapshot) -> Option<&AirportIndex> {
        let key = self.key.as_ref()?;
        if Some(&key.path) != snapshot.installation_path.as_ref()
            || key.version != snapshot.simulator_version
            || key.session != snapshot.session
            || key.generation != snapshot.discontinuity_count
        {
            return None;
        }
        self.index.as_ref()
    }

    pub async fn update(&mut self, snapshot: &Snapshot) {
        let key = snapshot
            .installation_path
            .as_ref()
            .filter(|p| PathBuf::from(p).is_absolute())
            .map(|path| Key {
                path: path.clone(),
                version: snapshot.simulator_version,
                session: snapshot.session.clone(),
                generation: snapshot.discontinuity_count,
            });
        if self.key != key {
            self.key = key;
            self.index = None;
            self.status = SceneryStatus::Unavailable;
            if let Some(job) = &self.job {
                job.cancelled.store(true, Ordering::Release);
            }
        }
        if self.job.as_ref().is_some_and(|job| job.task.is_finished()) {
            let job = self.job.take().unwrap();
            let result = job.task.await;
            // Never publish a result for an instance superseded while its file was read.
            if self.key.as_ref() == Some(&job.key) && !job.cancelled.load(Ordering::Acquire) {
                match result {
                    Ok(Ok(index)) => {
                        self.status = SceneryStatus::Ready {
                            airports: index.airports().len(),
                        };
                        self.index = Some(index);
                    }
                    result => {
                        let message = match result {
                            Ok(Err(e)) => e.to_string(),
                            Err(e) => e.to_string(),
                            _ => unreachable!(),
                        };
                        eprintln!("X-Plane airport data unavailable: {message}");
                        self.status = SceneryStatus::Failed;
                    }
                }
            }
        }
        if self.job.is_none() && self.status == SceneryStatus::Unavailable {
            if let Some(key) = self.key.clone() {
                let cancelled = Arc::new(AtomicBool::new(false));
                let signal = cancelled.clone();
                let path = PathBuf::from(&key.path);
                let version = key.version;
                let task = tokio::task::spawn_blocking(move || {
                    scenery::load_cancellable(&path, version, signal)
                });
                self.job = Some(Job {
                    key,
                    cancelled,
                    task,
                });
                self.status = SceneryStatus::Loading;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn snapshot(path: &str) -> Snapshot {
        Snapshot {
            protocol: 1,
            session: "cache-test".into(),
            sequence: 1,
            aircraft_generation: 1,
            captured_unix_ms: 1,
            monotonic_us: 1,
            simulator_version: 11550,
            plugin_version: "test".into(),
            installation_path: Some(path.into()),
            crash_count: 0,
            discontinuity_count: 0,
            values: Default::default(),
        }
    }
    async fn wait_job(cache: &SceneryCache) {
        tokio::time::timeout(std::time::Duration::from_secs(3), async {
            while cache.job.as_ref().is_some_and(|j| !j.task.is_finished()) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn async_load_is_cached_and_missing_identity_clears_it() {
        let root = std::env::temp_dir().join(format!("ciallo-cache-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("Custom Scenery")).unwrap();
        std::fs::write(
            root.join("Custom Scenery/scenery_packs.ini"),
            "I\n1000 Version\nSCENERY\n",
        )
        .unwrap();
        let apt = root.join("Resources/default scenery/default apt dat/Earth nav data/apt.dat");
        std::fs::create_dir_all(apt.parent().unwrap()).unwrap();
        std::fs::write(apt, "I\n1100 test\n1 0 0 0 TEST Synthetic\n100 40 1 0 0.25 0 2 1 09 0 0 0 0 2 0 0 1 27 0 0.02 0 0 2 0 0 1\n99\n").unwrap();
        let mut frame = snapshot(root.to_str().unwrap());
        let mut cache = SceneryCache::default();
        cache.update(&frame).await;
        assert_eq!(cache.status, SceneryStatus::Loading);
        wait_job(&cache).await;
        cache.update(&frame).await;
        assert_eq!(cache.status, SceneryStatus::Ready { airports: 1 });
        assert_eq!(cache.runway_membership(&frame, 0.0, 0.01), Some(true));
        let mut changed = frame.clone();
        changed.discontinuity_count += 1;
        assert_eq!(cache.runway_membership(&changed, 0.0, 0.01), None);
        changed = frame.clone();
        changed.session.push_str("-other");
        assert_eq!(cache.runway_membership(&changed, 0.0, 0.01), None);
        cache.update(&frame).await;
        assert!(cache.job.is_none());
        frame.installation_path = None;
        cache.update(&frame).await;
        assert!(cache.index.is_none());
        assert_eq!(cache.status, SceneryStatus::Unavailable);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn switching_instance_cancels_and_discards_an_old_result() {
        let root = std::env::temp_dir();
        let mut frame = snapshot(root.to_str().unwrap());
        let key = Key {
            path: frame.installation_path.clone().unwrap(),
            version: 11550,
            session: frame.session.clone(),
            generation: 0,
        };
        let signal = Arc::new(AtomicBool::new(false));
        let (release, wait) = std::sync::mpsc::channel();
        let task = tokio::task::spawn_blocking(move || {
            wait.recv().unwrap();
            AirportIndex::from_priority(Vec::new())
        });
        let mut cache = SceneryCache {
            key: Some(key.clone()),
            job: Some(Job {
                key,
                cancelled: signal.clone(),
                task,
            }),
            index: None,
            status: SceneryStatus::Loading,
        };
        frame.installation_path = None;
        cache.update(&frame).await;
        assert!(signal.load(Ordering::Acquire));
        release.send(()).unwrap();
        wait_job(&cache).await;
        cache.update(&frame).await;
        assert!(cache.index.is_none());
        assert_eq!(cache.status, SceneryStatus::Unavailable);
    }
}
