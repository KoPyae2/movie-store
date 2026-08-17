import { memo, useState } from "react";
import { parseCodes, type OrderEntry } from "../lib/useOrderSearch";

interface Props {
  entry: OrderEntry;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  onEditCode: (id: string, code: string) => void;
}

const STATUS_TEXT: Record<string, string> = {
  queued: "Waiting to search…",
  searching: "Searching movie library…",
  not_found: "No matching movie or series found",
};

function StatusIcon({ status }: { status: OrderEntry["status"] }) {
  if (status === "searching") return <span className="spinner" aria-hidden="true" />;
  if (status === "queued") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    );
  }
  if (status === "not_found") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
    );
  }
  // error
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4M12 16h.01" />
    </svg>
  );
}

/** Card for a code that hasn't (yet) produced order items:
 *  queued, searching, not found, or a technical search error. */
export default memo(function SearchStatusCard({
  entry,
  onRemove,
  onRetry,
  onEditCode,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.code);

  const startEdit = () => {
    setDraft(entry.code);
    setEditing(true);
  };

  const confirmEdit = () => {
    const code = parseCodes(draft)[0];
    if (!code) return;
    setEditing(false);
    if (code === entry.code) {
      onRetry(entry.id);
    } else {
      onEditCode(entry.id, code);
    }
  };

  const canRetry = entry.status === "not_found" || entry.status === "error";

  return (
    <div className={`result-card status-card ${entry.status}`}>
      <div className="result-main">
        <div className={`status-icon ${entry.status}`}>
          <StatusIcon status={entry.status} />
        </div>
        <div className="result-info">
          <div className="result-name code-line">{entry.code}</div>
          {editing ? (
            <div className="edit-code-row">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    confirmEdit();
                  } else if (e.key === "Escape") {
                    setEditing(false);
                  }
                }}
                aria-label={`New code for ${entry.code}`}
                autoFocus
              />
              <button
                className="btn small"
                onClick={confirmEdit}
                disabled={parseCodes(draft).length === 0}
              >
                Search
              </button>
              <button className="btn small ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          ) : entry.status === "error" ? (
            <div
              className="status-text error-msg"
              title={entry.errorMessage ?? "Search failed"}
            >
              {entry.errorMessage ?? "Search failed"}
            </div>
          ) : (
            <div className="status-text">{STATUS_TEXT[entry.status]}</div>
          )}
        </div>
        <div className="card-actions">
          {canRetry && !editing && (
            <button
              className="btn small"
              onClick={() => onRetry(entry.id)}
              title="Search this code again"
            >
              Retry
            </button>
          )}
          {entry.status === "not_found" && !editing && (
            <button
              className="btn small"
              onClick={startEdit}
              title="Correct the code and search again"
            >
              Edit code
            </button>
          )}
          <button
            className="btn icon"
            onClick={() => onRemove(entry.id)}
            title={entry.status === "searching" ? "Cancel and remove" : "Remove"}
            aria-label={`Remove ${entry.code}`}
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
});
