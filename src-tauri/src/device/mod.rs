use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;

use crate::settings::Settings;

mod disk;
#[cfg(windows)]
mod mtp_windows;
#[cfg(not(windows))]
mod local_fallback;

/// Device-id prefix marking a plain-folder target (hard disk / USB drive);
/// the rest of the id is the mount path.
pub const DISK_PREFIX: &str = "disk:";

fn disk_path(device_id: &str) -> Option<&Path> {
    device_id.strip_prefix(DISK_PREFIX).map(Path::new)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub kind: String, // "mtp" | "folder"
}

/// Free/total bytes of the device's main storage. Fields are `None` when the
/// backend cannot determine them (some phones don't report capacity).
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StorageInfo {
    pub free_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
}

/// One cart entry to copy. `episodes` filters a series folder to the selected
/// episode files (paths relative to the folder): `None` copies the whole
/// folder including extras like subtitles; `Some` copies only the listed
/// files; `Some(vec![])` copies nothing.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CopyItem {
    pub path: String,
    pub episodes: Option<Vec<String>>,
}

/// One file to transfer: source on the PC, destination path relative to the
/// destination folder on the device (may contain subfolders for series).
pub struct FileJob {
    pub src: PathBuf,
    pub rel_dest: PathBuf,
    pub size: u64,
}

/// Raw notifications from a backend while copying; translated into throttled
/// `CopyEvent`s by the orchestrator.
pub enum BackendNote {
    FileStarted { index: usize },
    Chunk { bytes: u64 },
    FileDone { index: usize },
    Skipped { index: usize, reason: String },
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CopySummary {
    pub copied_files: u32,
    pub skipped_files: u32,
    pub cancelled: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "type")]
pub enum CopyEvent {
    Started {
        total_files: u32,
        total_bytes: u64,
    },
    Progress {
        file_index: u32,
        total_files: u32,
        file_name: String,
        file_bytes: u64,
        file_copied: u64,
        total_bytes: u64,
        total_copied: u64,
    },
    FileDone {
        file_index: u32,
        total_files: u32,
        file_name: String,
    },
    Skipped {
        file_name: String,
        reason: String,
    },
    Error {
        message: String,
    },
    Done {
        copied_files: u32,
        skipped_files: u32,
        cancelled: bool,
    },
}

pub trait DeviceBackend {
    fn list_devices(&self, settings: &Settings) -> Result<Vec<DeviceInfo>, String>;
    /// Free/total space on the device's main storage.
    fn storage_info(&self, device_id: &str) -> Result<StorageInfo, String>;
    /// Names of the subfolders at `path` on the device, where `path` is
    /// relative to the storage root ("" = root) with "/" separators.
    fn list_folders(&self, device_id: &str, path: &str) -> Result<Vec<String>, String>;
    fn copy(
        &self,
        device_id: &str,
        dest_folder: &str,
        jobs: &[FileJob],
        notify: &mut dyn FnMut(BackendNote),
        cancel: &AtomicBool,
    ) -> Result<CopySummary, String>;
}

pub fn make_backend() -> Box<dyn DeviceBackend> {
    #[cfg(windows)]
    {
        Box::new(mtp_windows::MtpBackend)
    }
    #[cfg(not(windows))]
    {
        Box::new(local_fallback::LocalBackend)
    }
}

/// Expand the cart items into a flat list of file transfer jobs.
/// A file lands directly in the destination folder; a folder is mirrored
/// recursively under its own name, restricted to the selected episodes when
/// a selection is present.
pub fn build_jobs(items: &[CopyItem]) -> Result<Vec<FileJob>, String> {
    let mut jobs = Vec::new();
    for item in items {
        let p = &item.path;
        let path = Path::new(p);
        let meta = path
            .metadata()
            .map_err(|e| format!("Cannot access {p}: {e}"))?;
        if meta.is_file() {
            let name = path
                .file_name()
                .ok_or_else(|| format!("Invalid file name: {p}"))?;
            jobs.push(FileJob {
                src: path.to_path_buf(),
                rel_dest: PathBuf::from(name),
                size: meta.len(),
            });
        } else {
            let folder_name = path
                .file_name()
                .ok_or_else(|| format!("Invalid folder name: {p}"))?;
            let filter: Option<HashSet<PathBuf>> = item
                .episodes
                .as_ref()
                .map(|eps| eps.iter().map(PathBuf::from).collect());
            for entry in WalkDir::new(path).into_iter().filter_map(|e| e.ok()) {
                if !entry.file_type().is_file() {
                    continue;
                }
                let rel = entry
                    .path()
                    .strip_prefix(path)
                    .map_err(|e| e.to_string())?;
                if let Some(selected) = &filter {
                    if !selected.contains(rel) {
                        continue;
                    }
                }
                let size = entry.metadata().map_err(|e| e.to_string())?.len();
                jobs.push(FileJob {
                    src: entry.path().to_path_buf(),
                    rel_dest: Path::new(folder_name).join(rel),
                    size,
                });
            }
        }
    }
    Ok(jobs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn build_jobs_respects_episode_selection() {
        let dir = std::env::temp_dir()
            .join("movie-store-tests")
            .join(format!("jobs-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let series = dir.join("SK0020 Show");
        fs::create_dir_all(series.join("subs")).unwrap();
        fs::write(series.join("E01.mp4"), vec![0u8; 10]).unwrap();
        fs::write(series.join("E02.mp4"), vec![0u8; 20]).unwrap();
        fs::write(series.join("subs").join("E01.srt"), vec![0u8; 1]).unwrap();
        let series_path = series.to_string_lossy().to_string();

        // No selection → whole folder, extras included
        let all = build_jobs(&[CopyItem {
            path: series_path.clone(),
            episodes: None,
        }])
        .unwrap();
        assert_eq!(all.len(), 3);

        // Selection → only the listed episode files
        let some = build_jobs(&[CopyItem {
            path: series_path.clone(),
            episodes: Some(vec!["E02.mp4".to_string()]),
        }])
        .unwrap();
        assert_eq!(some.len(), 1);
        assert!(some[0].rel_dest.ends_with("E02.mp4"));
        assert_eq!(some[0].size, 20);

        // Empty selection → nothing
        let none = build_jobs(&[CopyItem {
            path: series_path,
            episodes: Some(vec![]),
        }])
        .unwrap();
        assert!(none.is_empty());
    }
}

#[tauri::command]
pub async fn list_devices(
    state: tauri::State<'_, crate::AppState>,
) -> Result<Vec<DeviceInfo>, String> {
    let settings = state.settings.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut devices = make_backend().list_devices(&settings)?;
        devices.extend(disk::list_disks(&settings));
        Ok(devices)
    })
    .await
    .map_err(|e| format!("Device listing failed: {e}"))?
}

/// Free/total space of a device's storage, queried when a phone is selected
/// and again after each copy.
#[tauri::command]
pub async fn device_storage_info(device_id: String) -> Result<StorageInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(path) = disk_path(&device_id) {
            Ok(disk::storage_info(path))
        } else {
            make_backend().storage_info(&device_id)
        }
    })
    .await
    .map_err(|e| format!("Storage info failed: {e}"))?
}

/// Browse folders on a connected device so the shopkeeper can pick a
/// specific destination instead of the default folder from settings.
#[tauri::command]
pub async fn list_device_folders(
    device_id: String,
    path: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(root) = disk_path(&device_id) {
            disk::list_folders(root, &path)
        } else {
            make_backend().list_folders(&device_id, &path)
        }
    })
    .await
    .map_err(|e| format!("Folder listing failed: {e}"))?
}

#[tauri::command]
pub async fn copy_to_device(
    app: AppHandle,
    state: tauri::State<'_, crate::AppState>,
    device_id: String,
    items: Vec<CopyItem>,
    dest_folder: Option<String>,
) -> Result<CopySummary, String> {
    if state.copy_running.swap(true, Ordering::SeqCst) {
        return Err("A copy is already in progress".to_string());
    }
    state.cancel_flag.store(false, Ordering::SeqCst);

    let settings = state.settings.lock().unwrap().clone();
    let cancel = state.cancel_flag.clone();
    let app2 = app.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        run_copy(app2, settings, device_id, items, dest_folder, cancel)
    })
    .await
    .map_err(|e| format!("Copy task failed: {e}"))
    .and_then(|r| r);

    state.copy_running.store(false, Ordering::SeqCst);

    if let Err(msg) = &result {
        let _ = app.emit("copy-progress", CopyEvent::Error {
            message: msg.clone(),
        });
    }
    result
}

fn run_copy(
    app: AppHandle,
    settings: Settings,
    device_id: String,
    items: Vec<CopyItem>,
    dest_folder: Option<String>,
    cancel: std::sync::Arc<AtomicBool>,
) -> Result<CopySummary, String> {
    // A folder picked on the device wins over the default from settings.
    let dest_folder = dest_folder
        .filter(|f| !f.trim().is_empty())
        .unwrap_or_else(|| settings.dest_folder_name.clone());
    let jobs = build_jobs(&items)?;
    let total_files = jobs.len() as u32;
    let total_bytes: u64 = jobs.iter().map(|j| j.size).sum();

    let emit = |ev: CopyEvent| {
        let _ = app.emit("copy-progress", ev);
    };

    emit(CopyEvent::Started {
        total_files,
        total_bytes,
    });

    let mut total_copied = 0u64;
    let mut file_copied = 0u64;
    let mut current_index = 0usize;
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    let mut notify = |note: BackendNote| match note {
        BackendNote::FileStarted { index } => {
            current_index = index;
            file_copied = 0;
        }
        BackendNote::Chunk { bytes } => {
            file_copied += bytes;
            total_copied += bytes;
            if last_emit.elapsed() >= Duration::from_millis(100) {
                last_emit = Instant::now();
                let job = &jobs[current_index];
                emit(CopyEvent::Progress {
                    file_index: current_index as u32 + 1,
                    total_files,
                    file_name: job.rel_dest.to_string_lossy().to_string(),
                    file_bytes: job.size,
                    file_copied,
                    total_bytes,
                    total_copied,
                });
            }
        }
        BackendNote::FileDone { index } => {
            emit(CopyEvent::FileDone {
                file_index: index as u32 + 1,
                total_files,
                file_name: jobs[index].rel_dest.to_string_lossy().to_string(),
            });
        }
        BackendNote::Skipped { index, reason } => {
            total_copied += jobs[index].size;
            emit(CopyEvent::Skipped {
                file_name: jobs[index].rel_dest.to_string_lossy().to_string(),
                reason,
            });
        }
    };

    let summary = if let Some(root) = disk_path(&device_id) {
        disk::copy(root, &dest_folder, &jobs, &mut notify, &cancel)?
    } else {
        make_backend().copy(&device_id, &dest_folder, &jobs, &mut notify, &cancel)?
    };

    emit(CopyEvent::Done {
        copied_files: summary.copied_files,
        skipped_files: summary.skipped_files,
        cancelled: summary.cancelled,
    });

    Ok(summary)
}

#[tauri::command]
pub fn cancel_copy(state: tauri::State<'_, crate::AppState>) {
    state.cancel_flag.store(true, Ordering::SeqCst);
}
