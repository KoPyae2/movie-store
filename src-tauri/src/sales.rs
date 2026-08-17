//! Persistent sales ledger: one record per finished order, stored as JSON in
//! the app config dir. Reports (daily/weekly/income) are aggregated on the
//! frontend from the raw records.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

/// One title inside an order, as sold (episode selection already applied).
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SaleLine {
    pub name: String,
    pub kind: String, // "movie" | "series"
    pub videos: u32,
    pub bytes: u64,
    pub price: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SaleRecord {
    /// Unix timestamp in milliseconds
    pub timestamp: u64,
    pub items: u32,
    pub videos: u32,
    pub bytes: u64,
    pub price: u64,
    /// Absent in records saved by older versions
    #[serde(default)]
    pub lines: Vec<SaleLine>,
}

fn sales_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Cannot resolve config dir: {e}"))?;
    Ok(dir.join("sales.json"))
}

fn load_all(app: &AppHandle) -> Vec<SaleRecord> {
    sales_path(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_all(app: &AppHandle, sales: &[SaleRecord]) -> Result<(), String> {
    let path = sales_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create config dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(sales).map_err(|e| e.to_string())?;
    // Atomic write: temp file then rename, so a crash never corrupts the ledger
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("Cannot write sales: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Cannot save sales: {e}"))?;
    Ok(())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Append one finished order to the ledger; called when the shopkeeper
/// confirms "Finish order" after a successful copy.
#[tauri::command]
pub fn record_sale(
    app: AppHandle,
    items: u32,
    videos: u32,
    bytes: u64,
    price: u64,
    lines: Vec<SaleLine>,
) -> Result<SaleRecord, String> {
    let mut sales = load_all(&app);
    let record = SaleRecord {
        timestamp: now_ms(),
        items,
        videos,
        bytes,
        price,
        lines,
    };
    sales.push(record.clone());
    save_all(&app, &sales)?;
    Ok(record)
}

#[tauri::command]
pub fn list_sales(app: AppHandle) -> Result<Vec<SaleRecord>, String> {
    Ok(load_all(&app))
}

/// Remove a single sale (identified by its timestamp) from the ledger.
#[tauri::command]
pub fn delete_sale(app: AppHandle, timestamp: u64) -> Result<(), String> {
    let sales: Vec<SaleRecord> = load_all(&app)
        .into_iter()
        .filter(|s| s.timestamp != timestamp)
        .collect();
    save_all(&app, &sales)
}

/// Wipe the whole sales history.
#[tauri::command]
pub fn clear_sales(app: AppHandle) -> Result<(), String> {
    save_all(&app, &[])
}

/// Write an exported report (CSV) to a path the user picked in the save
/// dialog. The frontend builds the content; this only persists it.
#[tauri::command]
pub fn export_report_file(path: String, contents: String) -> Result<(), String> {
    fs::write(&path, contents.as_bytes()).map_err(|e| format!("Cannot write {path}: {e}"))
}
