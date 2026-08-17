//! Plain-folder copy target: customer hard disks / USB drives mounted with a
//! drive letter (or path). The non-Windows simulated phone delegates here too.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use super::{BackendNote, CopySummary, DeviceInfo, FileJob, StorageInfo, DISK_PREFIX};
use crate::settings::Settings;

/// "E:" from "E:\..." — used to keep catalog/system drives out of the target list.
fn drive_prefix(path: &str) -> Option<String> {
    let b = path.as_bytes();
    if b.len() >= 2 && b[1] == b':' && b[0].is_ascii_alphabetic() {
        Some(path[..2].to_uppercase())
    } else {
        None
    }
}

/// Mounted drives offered as copy targets. The system drive and any drive
/// holding the catalog are excluded — customers plug in their own disk.
pub fn list_disks(settings: &Settings) -> Vec<DeviceInfo> {
    let catalog_drives: Vec<String> = settings
        .catalog_roots
        .iter()
        .filter_map(|r| drive_prefix(r))
        .collect();
    let system = std::env::var("SystemDrive")
        .unwrap_or_else(|_| "C:".to_string())
        .to_uppercase();

    crate::settings::mounted_volumes()
        .into_iter()
        .filter(|v| match drive_prefix(&v.path) {
            Some(p) => p != system && !catalog_drives.contains(&p),
            None => true,
        })
        .map(|v| DeviceInfo {
            id: format!("{DISK_PREFIX}{}", v.path),
            name: format!("{} (hard disk)", v.name),
            kind: "disk".to_string(),
        })
        .collect()
}

pub fn storage_info(path: &Path) -> StorageInfo {
    StorageInfo {
        free_bytes: fs2::available_space(path).ok(),
        total_bytes: fs2::total_space(path).ok(),
    }
}

pub fn list_folders(root: &Path, rel: &str) -> Result<Vec<String>, String> {
    let dir = root.join(rel);
    let entries =
        fs::read_dir(&dir).map_err(|e| format!("Cannot open folder {}: {e}", dir.display()))?;
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    names.sort_by_key(|n| n.to_lowercase());
    Ok(names)
}

pub fn copy(
    root: &Path,
    dest_folder: &str,
    jobs: &[FileJob],
    notify: &mut dyn FnMut(BackendNote),
    cancel: &AtomicBool,
) -> Result<CopySummary, String> {
    let dest_root = root.join(dest_folder);
    let mut copied = 0u32;
    let mut skipped = 0u32;

    for (index, job) in jobs.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            return Ok(CopySummary {
                copied_files: copied,
                skipped_files: skipped,
                cancelled: true,
            });
        }

        let dest_path = dest_root.join(&job.rel_dest);

        // Skip files that already exist with the full size (resumable re-copy)
        if let Ok(meta) = dest_path.metadata() {
            if meta.is_file() && meta.len() == job.size {
                skipped += 1;
                notify(BackendNote::Skipped {
                    index,
                    reason: "Already on device".to_string(),
                });
                continue;
            }
        }

        if let Some(parent) = dest_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Cannot create folder {}: {e}", parent.display()))?;
        }

        notify(BackendNote::FileStarted { index });

        let mut src = File::open(&job.src)
            .map_err(|e| format!("Cannot open {}: {e}", job.src.display()))?;
        let mut dst = File::create(&dest_path)
            .map_err(|e| format!("Cannot create {}: {e}", dest_path.display()))?;

        let mut buffer = vec![0u8; 1024 * 1024];
        loop {
            if cancel.load(Ordering::SeqCst) {
                drop(dst);
                let _ = fs::remove_file(&dest_path); // best-effort partial cleanup
                return Ok(CopySummary {
                    copied_files: copied,
                    skipped_files: skipped,
                    cancelled: true,
                });
            }
            let n = src
                .read(&mut buffer)
                .map_err(|e| format!("Read error on {}: {e}", job.src.display()))?;
            if n == 0 {
                break;
            }
            if let Err(e) = dst.write_all(&buffer[..n]) {
                drop(dst);
                let _ = fs::remove_file(&dest_path);
                return Err(format!(
                    "Write error on {}: {e}. Is the disk full or unplugged?",
                    dest_path.display()
                ));
            }
            notify(BackendNote::Chunk { bytes: n as u64 });
        }

        copied += 1;
        notify(BackendNote::FileDone { index });
    }

    Ok(CopySummary {
        copied_files: copied,
        skipped_files: skipped,
        cancelled: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device::{build_jobs, CopyItem};
    use std::sync::atomic::AtomicBool;

    fn test_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir()
            .join("movie-store-tests")
            .join(format!("{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn copies_movie_and_series_then_skips_on_recopy() {
        let src = test_dir("disk-copy-src");
        let disk = test_dir("disk-copy-dest");
        fs::write(src.join("U001 Avengers.mp4"), vec![7u8; 2048]).unwrap();
        let series = src.join("P987 BB S01");
        fs::create_dir_all(series.join("subs")).unwrap();
        fs::write(series.join("E01.mp4"), vec![1u8; 512]).unwrap();
        fs::write(series.join("subs").join("E01.srt"), b"hi".to_vec()).unwrap();

        let items = vec![
            CopyItem {
                path: src.join("U001 Avengers.mp4").to_string_lossy().to_string(),
                episodes: None,
            },
            CopyItem {
                path: series.to_string_lossy().to_string(),
                episodes: None,
            },
        ];
        let jobs = build_jobs(&items).unwrap();
        assert_eq!(jobs.len(), 3);

        let cancel = AtomicBool::new(false);
        let mut notes = 0;
        let summary = copy(&disk, "Movies", &jobs, &mut |_| notes += 1, &cancel).unwrap();
        assert_eq!(summary.copied_files, 3);
        assert_eq!(summary.skipped_files, 0);
        assert!(!summary.cancelled);
        assert!(notes > 0);
        assert_eq!(
            fs::read(disk.join("Movies/U001 Avengers.mp4")).unwrap().len(),
            2048
        );
        assert!(disk.join("Movies/P987 BB S01/subs/E01.srt").is_file());

        // Re-copy: everything already there → all skipped
        let summary2 = copy(&disk, "Movies", &jobs, &mut |_| {}, &cancel).unwrap();
        assert_eq!(summary2.copied_files, 0);
        assert_eq!(summary2.skipped_files, 3);
    }

    #[test]
    fn cancel_stops_and_removes_partial_file() {
        let src = test_dir("disk-cancel-src");
        let disk = test_dir("disk-cancel-dest");
        fs::write(src.join("U002 Big.mp4"), vec![9u8; 4 * 1024 * 1024]).unwrap();

        let items = vec![CopyItem {
            path: src.join("U002 Big.mp4").to_string_lossy().to_string(),
            episodes: None,
        }];
        let jobs = build_jobs(&items).unwrap();

        let cancel = AtomicBool::new(false);
        // Cancel as soon as the first chunk lands
        let summary = copy(
            &disk,
            "Movies",
            &jobs,
            &mut |note| {
                if matches!(note, BackendNote::Chunk { .. }) {
                    cancel.store(true, Ordering::SeqCst);
                }
            },
            &cancel,
        )
        .unwrap();
        assert!(summary.cancelled);
        assert_eq!(summary.copied_files, 0);
        assert!(!disk.join("Movies/U002 Big.mp4").exists());
    }
}
