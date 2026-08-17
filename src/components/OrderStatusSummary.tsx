import { memo } from "react";
import type { OrderCounts } from "../lib/useOrderSearch";

interface Props {
  counts: OrderCounts;
  onClear: () => void;
}

/** Compact status line above the order list:
 *  "8 codes · 5 found · 2 searching · 1 not found" — only non-zero counts. */
export default memo(function OrderStatusSummary({ counts, onClear }: Props) {
  if (counts.total === 0) return null;

  return (
    <div className="cart-summary">
      <div className="cart-actions">
        <span className="status-summary">
          <span className="cart-count">
            <b>{counts.total}</b> code{counts.total === 1 ? "" : "s"}
          </span>
          {counts.found > 0 && (
            <span className="status-bit found">
              <i className="status-dot" aria-hidden="true" />
              {counts.found} found
            </span>
          )}
          {counts.pending > 0 && (
            <span className="status-bit searching">
              <i className="status-dot" aria-hidden="true" />
              {counts.pending} searching
            </span>
          )}
          {counts.notFound > 0 && (
            <span className="status-bit notfound">
              <i className="status-dot" aria-hidden="true" />
              {counts.notFound} not found
            </span>
          )}
          {counts.errors > 0 && (
            <span className="status-bit error">
              <i className="status-dot" aria-hidden="true" />
              {counts.errors} error{counts.errors === 1 ? "" : "s"}
            </span>
          )}
        </span>
        <button className="btn subtle" onClick={onClear}>
          Clear all
        </button>
      </div>
    </div>
  );
});
