//! Windows backend: talks to Android phones in USB "File Transfer" (MTP) mode
//! through the Windows Portable Devices COM API, via the `winmtp` crate.
//!
//! COM/WPD objects are not `Send`, so the device is opened fresh inside each
//! operation (each command already runs on its own blocking thread).

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use winmtp::device::{BasicDevice, Device};
use winmtp::object::Object;
use winmtp::PortableDevices::{WPD_STORAGE_CAPACITY, WPD_STORAGE_FREE_SPACE_IN_BYTES};
use winmtp::Provider;

use super::{BackendNote, CopySummary, DeviceBackend, DeviceInfo, FileJob, StorageInfo};
use crate::settings::Settings;

const UNLOCK_HINT: &str =
    "Make sure the phone is unlocked and USB mode is set to File Transfer (MTP).";

pub struct MtpBackend;

fn find_device(provider: &Provider, device_id: &str) -> Result<BasicDevice, String> {
    provider
        .enumerate_devices()
        .map_err(|e| format!("Cannot list devices: {e}"))?
        .into_iter()
        .find(|d| d.device_id() == device_id)
        .ok_or_else(|| format!("Phone not found — was it unplugged? {UNLOCK_HINT}"))
}

/// Android storage is exposed as a "functional object" (e.g. "Internal shared
/// storage"). If none is visible, the phone is usually locked or in
/// charge-only mode.
fn open_storage(device: &Device) -> Result<(winmtp::device::Content, Object), String> {
    let content = device
        .content()
        .map_err(|e| format!("Cannot access phone content: {e}"))?;
    let storages = content
        .functional_objects()
        .map_err(|e| format!("Cannot list phone storage: {e}"))?;
    let storage = storages
        .into_iter()
        .next()
        .ok_or_else(|| format!("No storage visible on the phone. {UNLOCK_HINT}"))?;
    Ok((content, storage))
}

fn ensure_subfolder(
    content: &winmtp::device::Content,
    parent: &Object,
    name: &std::ffi::OsStr,
) -> Result<Object, String> {
    if let Ok(existing) = parent.object_by_path(Path::new(name)) {
        return Ok(existing);
    }
    let id = parent
        .create_subfolder(name)
        .map_err(|e| format!("Cannot create folder {name:?} on phone: {e}"))?;
    content
        .object_by_id(id)
        .map_err(|e| format!("Cannot open created folder {name:?}: {e}"))
}

fn open_device(provider: &Provider, device_id: &str) -> Result<Device, String> {
    let basic = find_device(provider, device_id)?;
    let app_ident = winmtp::make_current_app_identifiers!();
    basic
        .open(&app_ident, false)
        .map_err(|e| format!("Cannot open phone: {e}. {UNLOCK_HINT}"))
}

impl DeviceBackend for MtpBackend {
    fn list_devices(&self, _settings: &Settings) -> Result<Vec<DeviceInfo>, String> {
        let provider = Provider::new().map_err(|e| format!("Cannot init MTP: {e}"))?;
        let devices = provider
            .enumerate_devices()
            .map_err(|e| format!("Cannot list devices: {e}"))?;
        Ok(devices
            .iter()
            .map(|d| DeviceInfo {
                id: d.device_id(),
                name: d.friendly_name().to_string(),
                kind: "mtp".to_string(),
            })
            .collect())
    }

    fn storage_info(&self, device_id: &str) -> Result<StorageInfo, String> {
        let provider = Provider::new().map_err(|e| format!("Cannot init MTP: {e}"))?;
        let device = open_device(&provider, device_id)?;
        let (_content, storage) = open_storage(&device)?;
        let props = storage
            .properties(&[WPD_STORAGE_FREE_SPACE_IN_BYTES, WPD_STORAGE_CAPACITY])
            .map_err(|e| format!("Cannot read phone storage info: {e}"))?;
        Ok(StorageInfo {
            free_bytes: props.get_u64(&WPD_STORAGE_FREE_SPACE_IN_BYTES).ok(),
            total_bytes: props.get_u64(&WPD_STORAGE_CAPACITY).ok(),
        })
    }

    fn list_folders(&self, device_id: &str, path: &str) -> Result<Vec<String>, String> {
        let provider = Provider::new().map_err(|e| format!("Cannot init MTP: {e}"))?;
        let device = open_device(&provider, device_id)?;
        let (_content, storage) = open_storage(&device)?;

        let folder = if path.is_empty() {
            storage
        } else {
            storage
                .object_by_path(Path::new(path))
                .map_err(|e| format!("Cannot open folder {path:?} on phone: {e}"))?
        };

        let mut names: Vec<String> = folder
            .sub_folders()
            .map_err(|e| format!("Cannot list folders on phone: {e}"))?
            .map(|o| o.name().to_string_lossy())
            .collect();
        names.sort_by_key(|n| n.to_lowercase());
        Ok(names)
    }

    fn copy(
        &self,
        device_id: &str,
        dest_folder: &str,
        jobs: &[FileJob],
        notify: &mut dyn FnMut(BackendNote),
        cancel: &AtomicBool,
    ) -> Result<CopySummary, String> {
        let provider = Provider::new().map_err(|e| format!("Cannot init MTP: {e}"))?;
        // Android storage over MTP behaves case-insensitively for name collisions
        let device = open_device(&provider, device_id)?;
        let (content, storage) = open_storage(&device)?;

        // The destination may be a nested path picked in the folder browser;
        // create any missing levels on the way down.
        let mut dest_root = storage;
        for comp in Path::new(dest_folder).components() {
            dest_root = ensure_subfolder(&content, &dest_root, comp.as_os_str())?;
        }

        // Cache folder objects per relative directory — object_by_path is expensive
        let mut folder_cache: HashMap<PathBuf, Object> = HashMap::new();
        folder_cache.insert(PathBuf::new(), dest_root);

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

            let rel_dir = job.rel_dest.parent().unwrap_or(Path::new("")).to_path_buf();
            let file_name = job
                .rel_dest
                .file_name()
                .ok_or_else(|| format!("Invalid destination name: {:?}", job.rel_dest))?;

            // Walk/create the folder chain, filling the cache level by level
            if !folder_cache.contains_key(&rel_dir) {
                let mut current = PathBuf::new();
                for comp in rel_dir.components() {
                    let next = current.join(comp);
                    if !folder_cache.contains_key(&next) {
                        let parent_obj = folder_cache[&current].clone();
                        let created = ensure_subfolder(&content, &parent_obj, comp.as_os_str())?;
                        folder_cache.insert(next.clone(), created);
                    }
                    current = next;
                }
            }
            let dest_dir = folder_cache[&rel_dir].clone();

            if dest_dir.object_by_path(Path::new(file_name)).is_ok() {
                skipped += 1;
                notify(BackendNote::Skipped {
                    index,
                    reason: "Already on phone".to_string(),
                });
                continue;
            }

            notify(BackendNote::FileStarted { index });

            let mut src = File::open(&job.src)
                .map_err(|e| format!("Cannot open {}: {e}", job.src.display()))?;
            let mut dst = dest_dir
                .create_write_stream(file_name, job.size, false)
                .map_err(|e| {
                    format!(
                        "Cannot create {} on phone: {e}. The phone may be full or locked.",
                        file_name.to_string_lossy()
                    )
                })?;

            let mut buffer = vec![0u8; 1024 * 1024];
            let mut interrupted = false;
            loop {
                if cancel.load(Ordering::SeqCst) {
                    interrupted = true;
                    break;
                }
                let n = src
                    .read(&mut buffer)
                    .map_err(|e| format!("Read error on {}: {e}", job.src.display()))?;
                if n == 0 {
                    break;
                }
                if let Err(e) = dst.write_all(&buffer[..n]) {
                    // Drop the uncommitted stream, then best-effort cleanup
                    drop(dst);
                    delete_partial(&dest_dir, file_name);
                    return Err(format!(
                        "Copy failed on {}: {e}. Was the cable unplugged or the phone full?",
                        file_name.to_string_lossy()
                    ));
                }
                notify(BackendNote::Chunk { bytes: n as u64 });
            }

            if interrupted {
                drop(dst);
                delete_partial(&dest_dir, file_name);
                return Ok(CopySummary {
                    copied_files: copied,
                    skipped_files: skipped,
                    cancelled: true,
                });
            }

            // flush() commits the MTP object — without it the file does not exist
            dst.flush().map_err(|e| {
                format!(
                    "Cannot finalize {} on phone: {e}",
                    file_name.to_string_lossy()
                )
            })?;

            copied += 1;
            notify(BackendNote::FileDone { index });
        }

        Ok(CopySummary {
            copied_files: copied,
            skipped_files: skipped,
            cancelled: false,
        })
    }
}

fn delete_partial(dest_dir: &Object, file_name: &std::ffi::OsStr) {
    if let Ok(mut obj) = dest_dir.object_by_path(Path::new(file_name)) {
        let _ = obj.delete(false);
    }
}
