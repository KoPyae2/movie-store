import { useCallback, useEffect, useState } from "react";
import { listDeviceFolders } from "../lib/api";

interface Props {
  deviceId: string;
  deviceName: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

/** Modal browser for the folders on the connected phone, so an order can be
 *  copied into a specific folder instead of the default one from settings. */
export default function FolderPicker({ deviceId, deviceName, onSelect, onClose }: Props) {
  const [segments, setSegments] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(
    async (segs: string[]) => {
      setLoading(true);
      setError("");
      try {
        setFolders(await listDeviceFolders(deviceId, segs.join("/")));
        setSegments(segs);
      } catch (e) {
        setError(String(e));
      } finally {
        setLoading(false);
      }
    },
    [deviceId]
  );

  useEffect(() => {
    load([]);
  }, [load]);

  const atRoot = segments.length === 0;

  return (
    <div className="modal-overlay">
      <div className="modal folder-picker">
        <div className="modal-head">
          <h3>Choose folder on phone</h3>
          <button className="btn icon close" onClick={onClose} title="Close">
            ✕
          </button>
        </div>

        <div className="crumbs">
          <button
            className="crumb"
            onClick={() => load([])}
            disabled={loading || atRoot}
            title={deviceName}
          >
            {deviceName}
          </button>
          {segments.map((seg, i) => (
            <span key={i} className="crumb-step">
              <span className="crumb-sep">/</span>
              <button
                className="crumb"
                onClick={() => load(segments.slice(0, i + 1))}
                disabled={loading || i === segments.length - 1}
              >
                {seg}
              </button>
            </span>
          ))}
        </div>

        {error && <div className="banner error">{error}</div>}

        {loading ? (
          <p className="hint">Loading folders…</p>
        ) : (
          <ul className="volume-list folder-list">
            {folders.length === 0 && !error && (
              <p className="hint">No folders inside — movies will go directly here.</p>
            )}
            {folders.map((name) => (
              <li key={name}>
                <button
                  className="volume-item folder-item"
                  onClick={() => load([...segments, name])}
                >
                  <svg
                    className="volume-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
                  </svg>
                  <span className="volume-name">{name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {atRoot && (
          <p className="hint">Open a folder to copy the movies into it.</p>
        )}

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            onClick={() => onSelect(segments.join("/"))}
            disabled={loading || atRoot}
          >
            Use “{segments[segments.length - 1] ?? ""}”
          </button>
        </div>
      </div>
    </div>
  );
}
