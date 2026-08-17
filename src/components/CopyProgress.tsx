import { useEffect, useRef, useState } from "react";
import type { CopyEvent } from "../lib/api";
import { formatBytes, formatPrice } from "../lib/format";

export interface CopyState {
  phase: "running" | "done" | "error";
  totalFiles: number;
  totalBytes: number;
  totalCopied: number;
  fileName: string;
  fileIndex: number;
  fileBytes: number;
  fileCopied: number;
  skipped: string[];
  errorMessage: string;
  copiedFiles: number;
  skippedFiles: number;
  cancelled: boolean;
}

export const initialCopyState: CopyState = {
  phase: "running",
  totalFiles: 0,
  totalBytes: 0,
  totalCopied: 0,
  fileName: "",
  fileIndex: 0,
  fileBytes: 0,
  fileCopied: 0,
  skipped: [],
  errorMessage: "",
  copiedFiles: 0,
  skippedFiles: 0,
  cancelled: false,
};

export function reduceCopyEvent(state: CopyState, e: CopyEvent): CopyState {
  switch (e.type) {
    case "started":
      return { ...initialCopyState, totalFiles: e.totalFiles, totalBytes: e.totalBytes };
    case "progress":
      return {
        ...state,
        fileName: e.fileName,
        fileIndex: e.fileIndex,
        fileBytes: e.fileBytes,
        fileCopied: e.fileCopied,
        totalCopied: e.totalCopied,
      };
    case "fileDone":
      return { ...state, fileIndex: e.fileIndex, fileName: e.fileName, fileCopied: 0 };
    case "skipped":
      return { ...state, skipped: [...state.skipped, e.fileName] };
    case "error":
      return { ...state, phase: "error", errorMessage: e.message };
    case "done":
      return {
        ...state,
        phase: "done",
        copiedFiles: e.copiedFiles,
        skippedFiles: e.skippedFiles,
        cancelled: e.cancelled,
      };
  }
}

function formatEta(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return "";
  if (seconds < 15) return "a few seconds left";
  if (seconds < 90) return "about a minute left";
  if (seconds < 3600) return `about ${Math.round(seconds / 60)} min left`;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return `about ${h} h ${m} min left`;
}

const RING_R = 44;
const RING_C = 2 * Math.PI * RING_R;

function ProgressRing({ pct }: { pct: number }) {
  return (
    <div className="ring-wrap">
      <svg viewBox="0 0 100 100" className="ring" aria-hidden="true">
        <defs>
          <linearGradient id="ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" style={{ stopColor: "var(--ring-grad-from)" }} />
            <stop offset="100%" style={{ stopColor: "var(--ring-grad-to)" }} />
          </linearGradient>
        </defs>
        <circle className="ring-track" cx="50" cy="50" r={RING_R} />
        <circle
          className="ring-fill"
          cx="50"
          cy="50"
          r={RING_R}
          stroke="url(#ring-grad)"
          strokeDasharray={RING_C}
          strokeDashoffset={RING_C * (1 - pct / 100)}
        />
      </svg>
      <div className="ring-label">
        <span className="ring-pct">{Math.round(pct)}</span>
        <span className="ring-unit">%</span>
      </div>
    </div>
  );
}

export interface OrderTotals {
  items: number;
  videos: number;
  bytes: number;
  price: number;
}

interface Props {
  state: CopyState;
  /** Totals of the order being copied, for the receipt + sale record */
  order: OrderTotals;
  /** What is being copied to: "phone" or "hard disk" */
  target: string;
  onCancel: () => void;
  /** Plain close — used after a cancelled or failed copy */
  onClose: () => void;
  /** Successful copy confirmed: record the sale and start a fresh order */
  onFinish: () => void;
}

export default function CopyProgress({
  state,
  order,
  target,
  onCancel,
  onClose,
  onFinish,
}: Props) {
  const running = state.phase === "running";
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);

  // Rolling ~5s window over progress events → smoothed transfer speed
  const samplesRef = useRef<{ t: number; b: number }[]>([]);
  const [speed, setSpeed] = useState<number | null>(null);

  useEffect(() => {
    if (!running) {
      samplesRef.current = [];
      setSpeed(null);
      return;
    }
    const now = performance.now();
    const arr = samplesRef.current;
    arr.push({ t: now, b: state.totalCopied });
    while (arr.length > 2 && now - arr[0].t > 5000) arr.shift();
    const first = arr[0];
    const last = arr[arr.length - 1];
    const dt = (last.t - first.t) / 1000;
    if (dt >= 0.8 && last.b > first.b) {
      setSpeed((last.b - first.b) / dt);
    }
  }, [running, state.totalCopied]);

  const overallPct =
    state.totalBytes > 0 ? Math.min(100, (state.totalCopied / state.totalBytes) * 100) : 0;
  const filePct =
    state.fileBytes > 0 ? Math.min(100, (state.fileCopied / state.fileBytes) * 100) : 0;
  const etaText =
    speed && state.totalBytes > 0
      ? formatEta((state.totalBytes - state.totalCopied) / speed)
      : "";

  return (
    <div className="modal-overlay">
      <div className="modal progress-modal">
        {state.phase === "running" && (
          <>
            <div className="progress-hero">
              <ProgressRing pct={overallPct} />
              <h3>Copying to {target}…</h3>
              <p className="progress-stats">
                <b>{formatBytes(state.totalCopied)}</b>
                <span className="dim"> of </span>
                {formatBytes(state.totalBytes)}
                {speed != null && (
                  <>
                    <span className="dim"> · </span>
                    {formatBytes(speed)}/s
                  </>
                )}
              </p>
              <p className="progress-eta">{etaText || " "}</p>
            </div>

            <div className="file-card">
              <div className="file-card-head">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <rect x="2" y="4" width="20" height="16" rx="2.5" />
                  <path d="M7 4v16M17 4v16M2 9h5M2 15h5M17 9h5M17 15h5" />
                </svg>
                <span className="file-name" title={state.fileName}>
                  {state.fileName || "Preparing…"}
                </span>
                <span className="file-count">
                  {state.fileIndex || 0}/{state.totalFiles}
                </span>
              </div>
              <div className="progress-track small">
                <div className="progress-fill shimmer" style={{ width: `${filePct}%` }} />
              </div>
            </div>

            {!confirmingCancel ? (
              <button className="btn danger" onClick={() => setConfirmingCancel(true)}>
                Cancel
              </button>
            ) : (
              <div className="cancel-confirm">
                <p className="cancel-question">Cancel this copy?</p>
                <p className="hint">Files already copied stay on the {target}.</p>
                <div className="modal-actions">
                  <button className="btn" onClick={() => setConfirmingCancel(false)}>
                    Keep copying
                  </button>
                  <button className="btn danger" onClick={onCancel}>
                    Yes, cancel
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {state.phase === "done" && (
          <>
            <div className="progress-hero">
              <div className={`status-badge ${state.cancelled ? "neutral" : "ok"}`}>
                {state.cancelled ? (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12h14" />
                  </svg>
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path className="check-draw" pathLength={1} d="M20 6 9 17l-5-5" />
                  </svg>
                )}
              </div>
              <h3>{state.cancelled ? "Copy cancelled" : "All done"}</h3>
              <p className="progress-stats">
                <b>{state.copiedFiles}</b> file{state.copiedFiles === 1 ? "" : "s"} copied
                {state.skippedFiles > 0 && (
                  <>
                    <span className="dim"> · </span>
                    {state.skippedFiles} already on {target}
                  </>
                )}
              </p>
            </div>

            {!state.cancelled && (
              <div className="done-summary">
                <div className="order-row">
                  <span>Items</span>
                  <span>{order.items}</span>
                </div>
                <div className="order-row">
                  <span>Videos</span>
                  <span>{order.videos}</span>
                </div>
                <div className="order-row">
                  <span>Total size</span>
                  <span>{formatBytes(order.bytes)}</span>
                </div>
                <div className="order-row total">
                  <span>Total price</span>
                  <span>{formatPrice(order.price)}</span>
                </div>
              </div>
            )}

            {state.cancelled ? (
              <button className="btn primary" onClick={onClose}>
                Close
              </button>
            ) : !confirmingClose ? (
              <button className="btn primary" onClick={() => setConfirmingClose(true)}>
                Close
              </button>
            ) : (
              <div className="finish-confirm">
                <p className="cancel-question">Finish this order?</p>
                <p className="hint">
                  The sale is saved to the reports and the list is cleared for the next
                  customer.
                </p>
                <div className="modal-actions">
                  <button className="btn" onClick={() => setConfirmingClose(false)}>
                    Not yet
                  </button>
                  <button className="btn primary" onClick={onFinish}>
                    Finish order
                  </button>
                </div>
                <button className="btn subtle skip-save" onClick={onClose}>
                  Close without saving the sale
                </button>
              </div>
            )}
          </>
        )}

        {state.phase === "error" && (
          <>
            <div className="progress-hero">
              <div className="status-badge bad">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </div>
              <h3>Copy failed</h3>
              <p className="error-text">{state.errorMessage}</p>
            </div>
            <button className="btn primary" onClick={onClose}>
              Close
            </button>
          </>
        )}
      </div>
    </div>
  );
}
