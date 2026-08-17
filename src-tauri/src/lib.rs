use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use tauri::Manager;

mod catalog;
mod device;
mod sales;
mod settings;

pub struct AppState {
    pub settings: Mutex<settings::Settings>,
    pub cancel_flag: Arc<AtomicBool>,
    pub copy_running: AtomicBool,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let loaded = settings::load(&app.handle().clone());
            app.manage(AppState {
                settings: Mutex::new(loaded),
                cancel_flag: Arc::new(AtomicBool::new(false)),
                copy_running: AtomicBool::new(false),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings::get_settings,
            settings::save_settings,
            settings::list_volumes,
            catalog::search_codes,
            device::list_devices,
            device::device_storage_info,
            device::list_device_folders,
            device::copy_to_device,
            device::cancel_copy,
            sales::record_sale,
            sales::list_sales,
            sales::delete_sale,
            sales::clear_sales,
            sales::export_report_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
