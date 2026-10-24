//! Serial ownership of a simulator thread, including cancellation-safe shutdown.
use std::{thread::JoinHandle, time::Duration};
use tokio::sync::mpsc;

pub struct Worker<C> {
    running: Option<Running<C>>,
}

struct Running<C> {
    sender: mpsc::UnboundedSender<C>,
    thread: JoinHandle<()>,
    stopping: bool,
}

impl<C: Send + 'static> Default for Worker<C> {
    fn default() -> Self {
        Self { running: None }
    }
}

impl<C: Send + 'static> Worker<C> {
    // Keep the join handle in self across awaits: cancelling a command must not
    // orphan a thread that can still publish telemetry or clear shared state.
    pub async fn reap(&mut self) -> Result<(), String> {
        if let Some(worker) = &self.running {
            if !worker.stopping && !worker.sender.is_closed() && !worker.thread.is_finished() {
                return Ok(());
            }
            while !worker.thread.is_finished() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }
        if let Some(worker) = self.running.take() {
            worker
                .thread
                .join()
                .map_err(|_| "Simulator worker panicked".to_string())?;
        }
        Ok(())
    }

    pub fn send(&self, command: C) -> bool {
        self.running
            .as_ref()
            .is_some_and(|worker| !worker.stopping && worker.sender.send(command).is_ok())
    }

    pub fn start(
        &mut self,
        run: impl FnOnce(mpsc::UnboundedReceiver<C>) + Send + 'static,
    ) -> Result<(), String> {
        if self.running.is_some() {
            return Err("Previous simulator worker has not exited".into());
        }
        let (sender, receiver) = mpsc::unbounded_channel();
        let thread = std::thread::Builder::new()
            .name("simulator-monitor".into())
            .spawn(move || run(receiver))
            .map_err(|error| format!("Cannot start simulator monitor: {error}"))?;
        self.running = Some(Running {
            sender,
            thread,
            stopping: false,
        });
        Ok(())
    }

    pub async fn stop(&mut self, command: C) -> Result<(), String> {
        if let Some(worker) = &mut self.running {
            if !worker.stopping {
                worker.stopping = true;
                let _ = worker.sender.send(command);
            }
        }
        self.reap().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };

    #[tokio::test]
    async fn cancelled_stop_retains_ownership_until_cleanup_finishes() {
        let mut worker = Worker::default();
        let (release, cleanup) = std::sync::mpsc::channel();
        let cleaned = Arc::new(AtomicBool::new(false));
        let old_cleaned = cleaned.clone();
        worker
            .start(move |mut commands| {
                assert_eq!(commands.blocking_recv(), Some(()));
                cleanup.recv().unwrap();
                old_cleaned.store(true, Ordering::SeqCst);
            })
            .unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(30), worker.stop(()))
                .await
                .is_err()
        );
        assert!(!worker.send(()));
        assert!(worker.start(|_| panic!("must not start")).is_err());
        release.send(()).unwrap();
        worker.reap().await.unwrap();
        assert!(cleaned.load(Ordering::SeqCst));
        worker
            .start(|mut commands| {
                commands.blocking_recv();
            })
            .unwrap();
        worker.stop(()).await.unwrap();
    }

    #[tokio::test]
    async fn closed_command_receiver_does_not_mean_thread_has_finished() {
        let mut worker = Worker::<()>::default();
        let (release, cleanup) = std::sync::mpsc::channel();
        let (closed, observed) = tokio::sync::oneshot::channel();
        worker
            .start(move |commands| {
                drop(commands);
                closed.send(()).unwrap();
                cleanup.recv().unwrap();
            })
            .unwrap();
        observed.await.unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(30), worker.reap())
                .await
                .is_err()
        );
        assert!(worker.start(|_| {}).is_err());
        release.send(()).unwrap();
        worker.reap().await.unwrap();
        assert!(worker.running.is_none());
    }
}
