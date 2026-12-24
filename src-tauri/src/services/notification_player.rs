//! Reproduce archivos por la salida normal del equipo con el reproductor del
//! sistema: una vez (escuchar, Linux sin sonido de servidor) o en bucle (llamada).

use std::{
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

/// Tope del tono de llamada.
pub const RING_LIMIT: Duration = Duration::from_secs(60);
const POLL: Duration = Duration::from_millis(50);

#[cfg(target_os = "macos")]
const PROGRAMS: &[&str] = &["/usr/bin/afplay"];
#[cfg(not(target_os = "macos"))]
const PROGRAMS: &[&str] = &["pw-play", "paplay", "aplay"];

#[derive(Default)]
struct Playing {
    child: Option<Child>,
    /// Cambia al parar: el hilo del bucle anterior se retira.
    generation: u64,
    owner: String,
}

impl Playing {
    fn halt(&mut self) {
        self.generation += 1;
        self.owner.clear();
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Un único sonido a la vez por reproductor.
#[derive(Clone)]
pub struct Player {
    state: Arc<Mutex<Playing>>,
    programs: &'static [&'static str],
}

impl Default for Player {
    fn default() -> Self {
        Self::with_programs(PROGRAMS)
    }
}

/// `aplay` toma cualquier formato que no conoce por audio crudo y suena como ruido.
fn can_play(program: &str, path: &Path) -> bool {
    Path::new(program).file_name() != Some("aplay".as_ref())
        || path.extension().is_some_and(|ext| ext == "wav")
}

fn spawn(programs: &[&str], path: &Path) -> Option<Child> {
    let usable = programs.iter().filter(|program| can_play(program, path));
    usable.into_iter().find_map(|program| {
        Command::new(program)
            .arg(path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .ok()
    })
}

impl Player {
    pub fn with_programs(programs: &'static [&'static str]) -> Self {
        Self {
            state: Arc::default(),
            programs,
        }
    }

    pub fn play_once(&self, path: &Path) {
        self.start(String::new(), path.to_path_buf(), Duration::ZERO);
    }

    /// Repite hasta `stop` del mismo dueño o hasta `limit`.
    pub fn ring(&self, owner: &str, path: &Path, limit: Duration) {
        self.start(owner.to_string(), path.to_path_buf(), limit);
    }

    /// Para solo si sigue sonando lo de ese dueño.
    pub fn stop(&self, owner: &str) {
        if let Ok(mut state) = self.state.lock() {
            if state.owner == owner {
                state.halt();
            }
        }
    }

    pub fn stop_all(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.halt();
        }
    }

    /// Hay un sonido en curso, también entre dos repeticiones.
    #[cfg(test)]
    pub fn busy(&self) -> bool {
        self.state.lock().is_ok_and(|state| state.child.is_some())
    }

    fn start(&self, owner: String, path: PathBuf, limit: Duration) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        state.halt();
        state.owner = owner;
        state.child = spawn(self.programs, &path);
        if state.child.is_none() {
            return;
        }
        let generation = state.generation;
        drop(state);
        let player = self.clone();
        let _ = thread::Builder::new()
            .name("sound".into())
            .spawn(move || player.watch(generation, path, limit));
    }

    /// Recoge el proceso y, en bucle, lo relanza mientras no venza el plazo.
    fn watch(&self, generation: u64, path: PathBuf, limit: Duration) {
        let started = Instant::now();
        loop {
            thread::sleep(POLL);
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            if state.generation != generation {
                return;
            }
            if !limit.is_zero() && started.elapsed() >= limit {
                return state.halt();
            }
            let status = state.child.as_mut().map(Child::try_wait);
            match status {
                Some(Ok(None)) => {}
                Some(Ok(Some(exit))) if exit.success() && !limit.is_zero() => {
                    state.child = spawn(self.programs, &path);
                }
                _ => return state.halt(),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // `sleep` hace de reproductor: recibe la duración como «archivo».
    fn player() -> Player {
        Player::with_programs(&["/bin/sleep"])
    }

    #[test]
    fn aplay_only_gets_wav() {
        assert!(can_play("aplay", Path::new("a.wav")));
        assert!(!can_play("aplay", Path::new("a.oga")));
        assert!(!can_play("aplay", Path::new("a.aiff")));
        assert!(can_play("paplay", Path::new("a.oga")));
    }

    #[test]
    fn ring_repeats_and_stops_at_once_only_for_its_owner() {
        let player = player();
        player.ring("call:a", Path::new("0.05"), RING_LIMIT);
        thread::sleep(Duration::from_millis(400));
        assert!(player.busy(), "se repite al terminar");
        player.stop("call:b");
        assert!(player.busy());
        player.stop("call:a");
        assert!(!player.busy());
    }

    #[test]
    fn ring_ends_at_the_limit_and_one_shot_does_not_repeat() {
        let player = player();
        player.ring("call:a", Path::new("5"), Duration::from_millis(150));
        thread::sleep(Duration::from_millis(400));
        assert!(!player.busy());
        player.play_once(Path::new("0.05"));
        thread::sleep(Duration::from_millis(400));
        assert!(!player.busy());
    }
}
