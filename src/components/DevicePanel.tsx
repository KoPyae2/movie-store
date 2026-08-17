import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  deviceStorageInfo,
  type DeviceInfo,
  type Settings,
  type StorageInfo,
} from "../lib/api";
import { effectiveStats, type CartItem } from "../lib/cart";
import { formatBytes, formatPrice } from "../lib/format";
import FolderPicker from "./FolderPicker";

const IS_WINDOWS = navigator.userAgent.includes("Windows");

interface Props {
  devices: DeviceInfo[];
  selectedId: string;
  onSelect: (id: string) => void;
  onRefresh: () => void;
  onCopy: () => void;
  copying: boolean;
  items: CartItem[];
  /** Codes still queued or searching */
  pendingCount: number;
  /** Codes that found no match */
  notFoundCount: number;
  /** Codes whose search failed technically */
  errorCount: number;
  settings: Settings;
  onSettingsChange: (s: Settings) => void;
  destFolder: string | null;
  onDestFolderChange: (path: string | null) => void;
}

export default function DevicePanel({
  devices,
  selectedId,
  onSelect,
  onRefresh,
  onCopy,
  copying,
  items,
  pendingCount,
  notFoundCount,
  errorCount,
  settings,
  onSettingsChange,
  destFolder,
  onDestFolderChange,
}: Props) {
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [confirmPartialCopy, setConfirmPartialCopy] = useState(false);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const selectedDevice = devices.find((d) => d.id === selectedId);
  // Totals honour per-series episode selections
  const stats = items.map(effectiveStats);
  const totalPrice = stats.reduce((s, x) => s + x.price, 0);
  const totalVideos = stats.reduce((s, x) => s + x.videos, 0);
  const totalBytes = stats.reduce((s, x) => s + x.bytes, 0);

  // Re-query free space when the phone changes, the list is refreshed, or a
  // copy finishes (copying flips back to false). Skipped mid-copy — a second
  // MTP session while transferring would disturb the copy.
  // Stale info from the previous phone must not linger
  useEffect(() => {
    setStorage(null);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId || copying) return;
    let stale = false;
    deviceStorageInfo(selectedId)
      .then((s) => {
        if (!stale) setStorage(s);
      })
      .catch(() => {
        if (!stale) setStorage(null);
      });
    return () => {
      stale = true;
    };
  }, [selectedId, copying, devices]);

  // null = unknown (no phone / phone doesn't report space) → don't block
  const fits =
    items.length > 0 && storage?.freeBytes != null
      ? totalBytes <= storage.freeBytes
      : null;
  const canCopy = items.length > 0 && totalVideos > 0 && !!selectedId && fits !== false;

  const chooseFakePhone = async () => {
    const dir = await open({ directory: true, title: "Choose simulated phone folder" });
    if (typeof dir === "string") {
      onSettingsChange({ ...settings, fallbackDeviceDir: dir });
    }
  };

  const isDisk = selectedDevice?.kind === "disk";
  const targetWord = isDisk ? "hard disk" : "phone";

  // Copying is allowed while other codes are still searching — but confirm
  // first, so a half-finished order isn't copied by accident
  const requestCopy = () => {
    if (pendingCount > 0) {
      setConfirmPartialCopy(true);
    } else {
      onCopy();
    }
  };

  const itemWord = `item${items.length === 1 ? "" : "s"}`;
  const copyLabel = copying
    ? "Copying…"
    : items.length === 0
      ? `Copy to ${targetWord}`
      : pendingCount > 0
        ? `Copy ${items.length} found ${itemWord}`
        : `Copy ${items.length} ${itemWord} to ${targetWord}`;

  return (
    <div className="device-panel">
      <h3>Device</h3>
      <div className="device-row">
        <select
          value={selectedId}
          onChange={(e) => onSelect(e.target.value)}
          disabled={copying}
        >
          {devices.length === 0 && <option value="">No device detected</option>}
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <button className="btn" onClick={onRefresh} disabled={copying} title="Refresh device list">
          ⟳
        </button>
      </div>
      {devices.length === 0 && (
        <p className="hint">
          {IS_WINDOWS
            ? "Plug in a phone with a USB cable (unlock it and choose \"File Transfer\" mode) or connect the customer's hard disk. Then press ⟳."
            : "Development mode: choose a local folder to act as the phone."}
        </p>
      )}

      {selectedDevice && storage?.freeBytes != null && (
        <div className="storage-info">
          <div className="storage-row">
            <span>Free space</span>
            <span className="storage-num">
              {formatBytes(storage.freeBytes)}
              {storage.totalBytes != null && (
                <span className="storage-total"> / {formatBytes(storage.totalBytes)}</span>
              )}
            </span>
          </div>
          {storage.totalBytes != null && storage.totalBytes > 0 && (
            <div className="storage-track">
              <div
                className="storage-fill used"
                style={{
                  width: `${Math.min(
                    100,
                    ((storage.totalBytes - storage.freeBytes) / storage.totalBytes) * 100
                  )}%`,
                }}
              />
              {totalBytes > 0 && (
                <div
                  className={`storage-fill order${fits === false ? " over" : ""}`}
                  style={{
                    width: `${Math.min(
                      (storage.freeBytes / storage.totalBytes) * 100,
                      (totalBytes / storage.totalBytes) * 100
                    )}%`,
                  }}
                />
              )}
            </div>
          )}
          {fits === true && (
            <p className="space-status ok">✓ This order fits in the free space</p>
          )}
          {fits === false && (
            <p className="space-status bad">
              Not enough space — {formatBytes(totalBytes - storage.freeBytes)} more needed
            </p>
          )}
        </div>
      )}
      {!IS_WINDOWS && (
        <button className="btn subtle" onClick={chooseFakePhone} disabled={copying}>
          Choose simulated phone folder…
        </button>
      )}

      {selectedDevice && (
        <div className="dest-folder-row">
          <span className="dest-label">Copy into</span>
          <span className="dest-value" title={destFolder ?? settings.destFolderName}>
            {destFolder ?? settings.destFolderName}
          </span>
          <button
            className="btn subtle"
            onClick={() => setShowFolderPicker(true)}
            disabled={copying}
            title="Choose a specific folder on this phone"
          >
            Change…
          </button>
          {destFolder !== null && (
            <button
              className="btn subtle"
              onClick={() => onDestFolderChange(null)}
              disabled={copying}
              title={`Back to the default folder (${settings.destFolderName})`}
            >
              Reset
            </button>
          )}
        </div>
      )}

      <div className="order-summary">
        <h4>Order</h4>
        <div className="order-row">
          <span>Items</span>
          <span>{items.length}</span>
        </div>
        <div className="order-row">
          <span>Videos</span>
          <span>{totalVideos}</span>
        </div>
        <div className="order-row">
          <span>Total size</span>
          <span>{formatBytes(totalBytes)}</span>
        </div>
        <div className="order-row total">
          <span>Total price</span>
          <span>{formatPrice(totalPrice)}</span>
        </div>
        {(pendingCount > 0 || notFoundCount > 0 || errorCount > 0) && (
          <div className="order-note">
            {pendingCount > 0 && (
              <span>
                {pendingCount} code{pendingCount === 1 ? "" : "s"} still searching
              </span>
            )}
            {notFoundCount > 0 && (
              <span>
                {notFoundCount} code{notFoundCount === 1 ? "" : "s"} not found
              </span>
            )}
            {errorCount > 0 && (
              <span>
                {errorCount} search error{errorCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
        )}
      </div>

      <button className="btn primary big" onClick={requestCopy} disabled={!canCopy || copying}>
        {isDisk ? (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z" />
            <path d="M2 12h20M6 16h.01M10 16h.01" />
          </svg>
        ) : (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <rect x="7" y="2" width="10" height="20" rx="2.5" />
            <path d="M11 18h2" />
          </svg>
        )}
        {copyLabel}
      </button>

      {confirmPartialCopy && (
        <div className="modal-overlay">
          <div className="modal confirm-modal">
            <h3>Copy now?</h3>
            <p className="confirm-text">
              Some codes are still being searched. Copy the{" "}
              <b>
                {items.length} currently found {itemWord}
              </b>
              ?
            </p>
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setConfirmPartialCopy(false)}>
                Wait
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  setConfirmPartialCopy(false);
                  onCopy();
                }}
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {showFolderPicker && selectedDevice && (
        <FolderPicker
          deviceId={selectedDevice.id}
          deviceName={selectedDevice.name}
          onSelect={(path) => {
            onDestFolderChange(path);
            setShowFolderPicker(false);
          }}
          onClose={() => setShowFolderPicker(false)}
        />
      )}
    </div>
  );
}
