import { memo, useState } from "react";
import type { CartItem } from "../lib/cart";
import { effectiveStats } from "../lib/cart";
import { formatBytes, formatPrice } from "../lib/format";

interface Props {
  item: CartItem;
  onRemove: (path: string) => void;
  onEpisodesChange: (path: string, episodes: string[] | null) => void;
}

// Memoized: copy-progress events re-render App ~10×/s — cards must not re-render
export default memo(function ResultCard({ item, onRemove, onEpisodesChange }: Props) {
  const [expanded, setExpanded] = useState(false);
  const isSeries = item.kind === "series";
  const stats = effectiveStats(item);

  // null selection = everything ticked
  const selSet =
    item.selectedEpisodes == null ? null : new Set(item.selectedEpisodes);
  const isChecked = (relPath: string) => selSet == null || selSet.has(relPath);
  const selCount = selSet == null ? item.videoCount : selSet.size;
  const allSelected = selCount === item.videoCount;
  const partial = selCount > 0 && !allSelected;

  const toggleAll = () => {
    onEpisodesChange(item.path, allSelected ? [] : null);
  };

  const toggleEpisode = (relPath: string) => {
    const next = new Set(
      selSet ?? item.episodes.map((e) => e.relPath)
    );
    if (next.has(relPath)) {
      next.delete(relPath);
    } else {
      next.add(relPath);
    }
    // Preserve episode order in the stored selection
    onEpisodesChange(
      item.path,
      item.episodes.filter((e) => next.has(e.relPath)).map((e) => e.relPath)
    );
  };

  return (
    <div className="result-card">
      <div className="result-main">
        <div className={`kind-icon ${item.kind}`} aria-hidden="true">
          {isSeries ? (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="2" y="7" width="20" height="14" rx="2" />
              <path d="m9 2 3 4 3-4" />
            </svg>
          ) : (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="2" y="4" width="20" height="16" rx="2.5" />
              <path d="M7 4v16M17 4v16M2 9h5M2 15h5M17 9h5M17 15h5" />
            </svg>
          )}
        </div>
        <div className="result-info">
          <div className="result-name" title={item.path}>
            {item.name}
          </div>
          <div className="result-meta">
            <span className="code-chip">{item.code}</span>
            <span className="meta-bit">{isSeries ? "Series" : "Movie"}</span>
            {isSeries && (
              <span className="meta-bit">
                {allSelected
                  ? `${item.videoCount} episode${item.videoCount === 1 ? "" : "s"}`
                  : `${stats.videos} of ${item.videoCount} episodes`}
              </span>
            )}
            <span className="meta-bit">{formatBytes(stats.bytes)}</span>
            {isSeries && item.videoCount > 0 && (
              <button
                className={`episodes-toggle${expanded ? " open" : ""}`}
                onClick={() => setExpanded(!expanded)}
              >
                Episodes
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
            )}
          </div>
        </div>
        <div className="result-price">{formatPrice(stats.price)}</div>
        <button
          className="btn icon"
          title="Remove"
          aria-label={`Remove ${item.name}`}
          onClick={() => onRemove(item.path)}
        >
          ✕
        </button>
      </div>
      {expanded && (
        <div className="episode-panel">
          <label className="ep-row select-all">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = partial;
              }}
              onChange={toggleAll}
            />
            <span>Select all</span>
            <span className="ep-count">
              {selCount} of {item.videoCount} selected
            </span>
          </label>
          <ul className="episode-list">
            {item.episodes.map((ep) => (
              <li key={ep.relPath}>
                <label className="ep-row">
                  <input
                    type="checkbox"
                    checked={isChecked(ep.relPath)}
                    onChange={() => toggleEpisode(ep.relPath)}
                  />
                  <span className="ep-name" title={ep.relPath}>
                    {ep.relPath}
                  </span>
                  <span className="ep-size">{formatBytes(ep.sizeBytes)}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
});
