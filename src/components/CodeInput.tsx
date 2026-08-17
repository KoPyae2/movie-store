import { useMemo, useState } from "react";
import { parseCodes } from "../lib/useOrderSearch";

interface Props {
  onAdd: (codes: string[]) => void;
  /** Codes already in the order — previewed chips mark these as duplicates */
  existingCodes: string[];
}

/** Multi-code entry card: spaces, commas, tabs and new lines all separate
 *  codes. Detected codes preview live as chips; duplicates show amber.
 *  Stays enabled while searches run — codes can be added at any time. */
export default function CodeInput({ onAdd, existingCodes }: Props) {
  const [input, setInput] = useState("");
  const codes = useMemo(() => parseCodes(input), [input]);
  const existing = useMemo(() => new Set(existingCodes), [existingCodes]);

  const submit = () => {
    if (codes.length === 0) return;
    onAdd(codes);
    setInput("");
  };

  return (
    <div className="code-input-card">
      <div className="search-bar">
        <div className="search-field">
          <svg
            className="search-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
            <path d="M8 8v8M12 8v8M16 8v8" />
          </svg>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Enter movie codes — separate with spaces, commas, or new lines"
            aria-label="Movie codes"
            rows={2}
            autoFocus
          />
        </div>
        <button
          className="btn primary search-btn"
          onClick={submit}
          disabled={codes.length === 0}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          {codes.length === 0
            ? "Add codes"
            : `Add ${codes.length} code${codes.length === 1 ? "" : "s"}`}
        </button>
      </div>

      {codes.length > 0 ? (
        <div className="code-preview" aria-label="Detected codes">
          {codes.map((c) => {
            const dup = existing.has(c);
            return (
              <span
                key={c}
                className={`code-pill${dup ? " dup" : ""}`}
                title={dup ? "Already in this order — will be skipped" : undefined}
              >
                {c}
                {dup && " · added"}
              </span>
            );
          })}
        </div>
      ) : (
        <div className="input-hint">
          <kbd>Enter</kbd> to add
          <span className="hint-sep">·</span>
          <kbd>Shift</kbd>+<kbd>Enter</kbd> for a new line
          <span className="hint-sep">·</span>
          paste many codes at once
        </div>
      )}
    </div>
  );
}
