//! Panel de medida (`KIUB_MEDIR=1`): el informe de un desplazamiento. Solo admite cifras:
//! ningún campo puede llevar nombres, textos ni identificadores.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};

/// Lo que cuenta la página (`platform/linux_measure.js`).
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Page {
    pub raf_ms: Vec<f64>,
    /// Momentos en que cambió la posición del desplazable.
    pub changes_ms: Vec<f64>,
    pub wheels: u32,
    pub wheels_animated: u32,
    /// 0 otro, 1 lista de chats, 2 conversación.
    pub container: u8,
    pub rows: Vec<u32>,
    pub images: Vec<u32>,
    pub nodes: Vec<u32>,
}

/// Evento de desplazamiento tal como lo entrega GTK.
#[derive(Debug, Serialize)]
pub struct Scroll {
    pub t_ms: f64,
    pub dx: f64,
    pub dy: f64,
    /// 0 ratón, 1 touchpad, 2 trackpoint, 3 otro.
    pub device: u8,
    pub notch: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct Window {
    pub width: i32,
    pub height: i32,
    pub scale: i32,
    pub maximized: bool,
    pub transparent: bool,
    pub gles: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Intervals {
    pub count: usize,
    pub median_ms: f64,
    pub p95_ms: f64,
    pub max_ms: f64,
    pub deviation_ms: f64,
    /// Huecos de más de 50 ms.
    pub long: usize,
}

/// Una pausa de la persona no es un fotograma perdido.
const PAUSE_MS: f64 = 150.0;

/// Intervalos entre marcas seguidas, sin las pausas.
pub fn between(stamps: &[f64]) -> Vec<f64> {
    stamps
        .windows(2)
        .map(|pair| pair[1] - pair[0])
        .filter(|gap| *gap < PAUSE_MS)
        .collect()
}

pub fn summary(intervals: &[f64]) -> Intervals {
    let mut sorted = intervals.to_vec();
    sorted.sort_by(f64::total_cmp);
    let count = sorted.len();
    let at = |share: f64| {
        let index = ((count as f64 * share) as usize).min(count.saturating_sub(1));
        sorted.get(index).copied().unwrap_or(0.0)
    };
    let mean = sorted.iter().sum::<f64>() / count.max(1) as f64;
    let variance = sorted.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / count.max(1) as f64;
    Intervals {
        count,
        median_ms: at(0.5),
        p95_ms: at(0.95),
        max_ms: sorted.last().copied().unwrap_or(0.0),
        deviation_ms: variance.sqrt(),
        long: sorted.iter().filter(|v| **v > 50.0).count(),
    }
}

#[derive(Serialize)]
pub struct Report {
    pub window: Window,
    /// Pintados de GTK de la vista: cada uno es un fotograma enviado al compositor.
    pub paint: Intervals,
    pub raf: Intervals,
    pub position: Intervals,
    pub animated_percent: f64,
    pub scrolls: Vec<Scroll>,
    pub paint_ms: Vec<f64>,
    pub page: Page,
}

impl Report {
    pub fn new(window: Window, scrolls: Vec<Scroll>, paint_ms: Vec<f64>, page: Page) -> Self {
        Self {
            window,
            paint: summary(&between(&paint_ms)),
            raf: summary(&page.raf_ms),
            position: summary(&between(&page.changes_ms)),
            animated_percent: 100.0 * f64::from(page.wheels_animated)
                / f64::from(page.wheels.max(1)),
            scrolls,
            paint_ms,
            page,
        }
    }
}

/// Guarda el informe en `dir`, legible solo por su dueño.
pub fn save(dir: &Path, name: &str, report: &Report) -> std::io::Result<PathBuf> {
    use std::os::unix::fs::OpenOptionsExt;
    let path = dir.join(name);
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)?;
    file.write_all(&serde_json::to_vec(report)?)?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resume_sin_contar_las_pausas() {
        let gaps = between(&[0.0, 16.0, 32.0, 500.0, 560.0]);
        assert_eq!(gaps, vec![16.0, 16.0, 60.0]);
        let result = summary(&gaps);
        assert_eq!(
            (result.count, result.median_ms, result.max_ms, result.long),
            (3, 16.0, 60.0, 1)
        );
        assert_eq!(summary(&[]).count, 0);
    }

    #[test]
    fn la_pagina_no_puede_colar_texto() {
        let extra = r#"{"raf_ms":[],"changes_ms":[],"wheels":0,"wheels_animated":0,"container":0,
            "rows":[],"images":[],"nodes":[],"name":"x"}"#;
        assert!(serde_json::from_str::<Page>(extra).is_err());
        assert!(serde_json::from_str::<Page>(&extra.replace(r#","name":"x""#, "")).is_ok());
    }
}
