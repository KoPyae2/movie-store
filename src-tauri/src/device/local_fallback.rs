//! macOS/Linux development backend: a local folder simulates the phone, so the
//! whole search → cart → copy → progress → cancel flow can be tested without a
//! Windows machine or a real device. All file operations delegate to the
//! shared plain-folder implementation in `disk` (which is what real hard-disk
//! targets use on every platform).

use std::path::Path;
use std::sync::atomic::AtomicBool;

use super::{disk, BackendNote, CopySummary, DeviceBackend, DeviceInfo, FileJob, StorageInfo};
use crate::settings::Settings;

pub struct LocalBackend;

impl DeviceBackend for LocalBackend {
    fn list_devices(&self, settings: &Settings) -> Result<Vec<DeviceInfo>, String> {
        match &settings.fallback_device_dir {
            Some(dir) if Path::new(dir).is_dir() => Ok(vec![DeviceInfo {
                id: dir.clone(),
                name: format!("Simulated phone ({dir})"),
                kind: "folder".to_string(),
            }]),
            _ => Ok(vec![]),
        }
    }

    fn storage_info(&self, device_id: &str) -> Result<StorageInfo, String> {
        Ok(disk::storage_info(Path::new(device_id)))
    }

    fn list_folders(&self, device_id: &str, path: &str) -> Result<Vec<String>, String> {
        disk::list_folders(Path::new(device_id), path)
    }

    fn copy(
        &self,
        device_id: &str,
        dest_folder: &str,
        jobs: &[FileJob],
        notify: &mut dyn FnMut(BackendNote),
        cancel: &AtomicBool,
    ) -> Result<CopySummary, String> {
        disk::copy(Path::new(device_id), dest_folder, jobs, notify, cancel)
    }
}
