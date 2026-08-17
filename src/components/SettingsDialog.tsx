import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { listVolumes, type Settings, type VolumeInfo } from "../lib/api";

interface Props {
  settings: Settings;
  onSave: (s: Settings) => void;
  onClose: () => void;
}

function DriveIcon() {
  return (
    <svg
      className="volume-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z" />
      <path d="M2 12h20M6 16h.01M10 16h.01" />
    </svg>
  );
}

export default function SettingsDialog({ settings, onSave, onClose }: Props) {
  const [draft, setDraft] = useState<Settings>({ ...settings });
  const [extText, setExtText] = useState(settings.videoExtensions.join(", "));
  const [volumes, setVolumes] = useState<VolumeInfo[]>([]);

  const refreshVolumes = () => listVolumes().then(setVolumes);

  useEffect(() => {
    refreshVolumes();
  }, []);

  const toggleRoot = (path: string) => {
    setDraft((d) => ({
      ...d,
      catalogRoots: d.catalogRoots.includes(path)
        ? d.catalogRoots.filter((r) => r !== path)
        : [...d.catalogRoots, path],
    }));
  };

  const addFolder = async () => {
    const dir = await open({ directory: true, title: "Choose catalog folder" });
    if (typeof dir === "string" && !draft.catalogRoots.includes(dir)) {
      setDraft({ ...draft, catalogRoots: [...draft.catalogRoots, dir] });
    }
  };

  // Roots that aren't one of the mounted drives (folders added manually,
  // or drives currently unplugged)
  const volumePaths = new Set(volumes.map((v) => v.path));
  const extraRoots = draft.catalogRoots.filter((r) => !volumePaths.has(r));

  const save = () => {
    const videoExtensions = extText
      .split(/[,\s]+/)
      .map((e) => e.trim().replace(/^\./, "").toLowerCase())
      .filter(Boolean);
    onSave({ ...draft, videoExtensions });
  };

  return (
    <div className="modal-overlay">
      <div className="modal settings-modal">
        <div className="modal-head">
          <h3>Settings</h3>
          <button className="btn icon close" onClick={onClose} title="Close">
            ✕
          </button>
        </div>

        <section className="settings-section">
          <div className="section-title">
            <span>Catalog drives</span>
            <i className="rule" />
            <button className="btn small ghost" onClick={refreshVolumes} title="Refresh drive list">
              ⟳ Refresh
            </button>
          </div>
          <p className="hint">
            Tick the hard drive that holds the movies. Plug it in and press Refresh if it is
            not listed.
          </p>
          <ul className="volume-list">
            {volumes.map((v) => {
              const checked = draft.catalogRoots.includes(v.path);
              return (
                <li key={v.path}>
                  <label className={`volume-item${checked ? " selected" : ""}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleRoot(v.path)}
                    />
                    <DriveIcon />
                    <span className="volume-name">{v.name}</span>
                    <span className="volume-path">{v.path}</span>
                  </label>
                </li>
              );
            })}
            {volumes.length === 0 && <li className="hint">No drives detected.</li>}
          </ul>

          {extraRoots.length > 0 && (
            <ul className="root-list">
              {extraRoots.map((r) => (
                <li key={r}>
                  <span className="root-path">{r}</span>
                  <button className="btn icon" onClick={() => toggleRoot(r)} title="Remove">
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button className="btn small ghost" onClick={addFolder}>
            + Add a specific folder instead…
          </button>
        </section>

        <section className="settings-section">
          <div className="section-title">
            <span>Pricing &amp; phone</span>
            <i className="rule" />
          </div>
          <div className="field-grid">
            <label>
              Movie price
              <div className="input-affix">
                <input
                  type="number"
                  min={0}
                  value={draft.moviePrice}
                  onChange={(e) =>
                    setDraft({ ...draft, moviePrice: Number(e.target.value) || 0 })
                  }
                />
                <span>Ks</span>
              </div>
            </label>
            <label>
              Price per episode
              <div className="input-affix">
                <input
                  type="number"
                  min={0}
                  value={draft.episodePrice}
                  onChange={(e) =>
                    setDraft({ ...draft, episodePrice: Number(e.target.value) || 0 })
                  }
                />
                <span>Ks</span>
              </div>
            </label>
            <label>
              Folder name on phone
              <input
                type="text"
                value={draft.destFolderName}
                onChange={(e) => setDraft({ ...draft, destFolderName: e.target.value })}
              />
            </label>
            <label>
              Video extensions
              <input type="text" value={extText} onChange={(e) => setExtText(e.target.value)} />
            </label>
          </div>
        </section>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            onClick={save}
            disabled={!draft.destFolderName.trim()}
          >
            Save settings
          </button>
        </div>
      </div>
    </div>
  );
}
