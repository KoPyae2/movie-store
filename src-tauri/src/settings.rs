use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub catalog_roots: Vec<String>,
    pub movie_price: u64,
    pub episode_price: u64,
    pub video_extensions: Vec<String>,
    pub dest_folder_name: String,
    pub fallback_device_dir: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            catalog_roots: Vec::new(),
            movie_price: 200,
            episode_price: 150,
            video_extensions: [
                "mp4", "mkv", "avi", "mov", "wmv", "webm", "m4v", "ts", "flv", "3gp",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
            dest_folder_name: "Movies".to_string(),
            fallback_device_dir: None,
        }
    }
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Cannot resolve config dir: {e}"))?;
    Ok(dir.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    settings_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let path = settings_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create config dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    // Atomic write: temp file then rename, so a crash never corrupts settings
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("Cannot write settings: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Cannot save settings: {e}"))?;
    Ok(())
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VolumeInfo {
    pub name: String,
    pub path: String,
}

#[cfg(target_os = "macos")]
pub(crate) fn mounted_volumes() -> Vec<VolumeInfo> {
    let mut volumes = Vec::new();
    if let Ok(entries) = fs::read_dir("/Volumes") {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                volumes.push(VolumeInfo {
                    name: entry.file_name().to_string_lossy().to_string(),
                    path: path.to_string_lossy().to_string(),
                });
            }
        }
    }
    volumes.sort_by(|a, b| a.name.cmp(&b.name));
    volumes
}

#[cfg(windows)]
pub(crate) fn mounted_volumes() -> Vec<VolumeInfo> {
    (b'A'..=b'Z')
        .map(|c| format!("{}:\\", c as char))
        .filter(|p| std::path::Path::new(p).is_dir())
        .map(|p| VolumeInfo {
            name: format!("Drive {}", &p[..2]),
            path: p,
        })
        .collect()
}

#[cfg(all(not(windows), not(target_os = "macos")))]
pub(crate) fn mounted_volumes() -> Vec<VolumeInfo> {
    Vec::new()
}

/// Connected drives the shopkeeper can pick directly as catalog sources.
#[tauri::command]
pub fn list_volumes() -> Vec<VolumeInfo> {
    mounted_volumes()
}

#[tauri::command]
pub fn get_settings(state: tauri::State<crate::AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    state: tauri::State<crate::AppState>,
    settings: Settings,
) -> Result<(), String> {
    save(&app, &settings)?;
    *state.settings.lock().unwrap() = settings;
    Ok(())
}
