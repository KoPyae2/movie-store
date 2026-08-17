import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface Settings {
  catalogRoots: string[];
  moviePrice: number;
  episodePrice: number;
  videoExtensions: string[];
  destFolderName: string;
  fallbackDeviceDir: string | null;
}

export interface EpisodeInfo {
  /** Path relative to the series folder */
  relPath: string;
  sizeBytes: number;
}

export interface MatchedItem {
  code: string;
  name: string;
  path: string;
  kind: "movie" | "series";
  sizeBytes: number;
  videoCount: number;
  price: number;
  episodes: EpisodeInfo[];
}

export interface SearchResponse {
  items: MatchedItem[];
  unmatched: string[];
}

export interface DeviceInfo {
  id: string;
  name: string;
  kind: "mtp" | "folder" | "disk";
}

export interface StorageInfo {
  freeBytes: number | null;
  totalBytes: number | null;
}

export interface CopySummary {
  copiedFiles: number;
  skippedFiles: number;
  cancelled: boolean;
}

export type CopyEvent =
  | { type: "started"; totalFiles: number; totalBytes: number }
  | {
      type: "progress";
      fileIndex: number;
      totalFiles: number;
      fileName: string;
      fileBytes: number;
      fileCopied: number;
      totalBytes: number;
      totalCopied: number;
    }
  | { type: "fileDone"; fileIndex: number; totalFiles: number; fileName: string }
  | { type: "skipped"; fileName: string; reason: string }
  | { type: "error"; message: string }
  | {
      type: "done";
      copiedFiles: number;
      skippedFiles: number;
      cancelled: boolean;
    };

export interface VolumeInfo {
  name: string;
  path: string;
}

export const listVolumes = () => invoke<VolumeInfo[]>("list_volumes");

export const getSettings = () => invoke<Settings>("get_settings");

export const saveSettings = (settings: Settings) =>
  invoke<void>("save_settings", { settings });

export const searchCodes = (input: string) =>
  invoke<SearchResponse>("search_codes", { input });

export const listDevices = () => invoke<DeviceInfo[]>("list_devices");

/** Free/total space on the device's main storage. */
export const deviceStorageInfo = (deviceId: string) =>
  invoke<StorageInfo>("device_storage_info", { deviceId });

/** List subfolder names at `path` on the device ("" = storage root). */
export const listDeviceFolders = (deviceId: string, path: string) =>
  invoke<string[]>("list_device_folders", { deviceId, path });

/** One cart entry to copy; `episodes` = selected relative paths, null = everything. */
export interface CopyItem {
  path: string;
  episodes: string[] | null;
}

export const copyToDevice = (
  deviceId: string,
  items: CopyItem[],
  destFolder: string | null
) => invoke<CopySummary>("copy_to_device", { deviceId, items, destFolder });

export const cancelCopy = () => invoke<void>("cancel_copy");

/** One title inside a recorded order (episode selection already applied). */
export interface SaleLine {
  name: string;
  kind: "movie" | "series";
  videos: number;
  bytes: number;
  price: number;
}

export interface SaleRecord {
  /** Unix timestamp in milliseconds */
  timestamp: number;
  items: number;
  videos: number;
  bytes: number;
  price: number;
  lines: SaleLine[];
}

export const recordSale = (
  items: number,
  videos: number,
  bytes: number,
  price: number,
  lines: SaleLine[]
) => invoke<SaleRecord>("record_sale", { items, videos, bytes, price, lines });

export const listSales = () => invoke<SaleRecord[]>("list_sales");

export const deleteSale = (timestamp: number) =>
  invoke<void>("delete_sale", { timestamp });

export const clearSales = () => invoke<void>("clear_sales");

/** Write an exported report to a path chosen with the save dialog. */
export const exportReportFile = (path: string, contents: string) =>
  invoke<void>("export_report_file", { path, contents });

export const onCopyProgress = (
  cb: (e: CopyEvent) => void
): Promise<UnlistenFn> =>
  listen<CopyEvent>("copy-progress", (ev) => cb(ev.payload));
