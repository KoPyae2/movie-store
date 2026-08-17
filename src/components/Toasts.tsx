import { memo, useEffect } from "react";
import type { Notice } from "../lib/useOrderSearch";

interface Props {
  notices: Notice[];
  onDismiss: (id: number) => void;
}

function ToastItem({ notice, onDismiss }: { notice: Notice; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const t = setTimeout(() => onDismiss(notice.id), 4000);
    return () => clearTimeout(t);
  }, [notice.id, onDismiss]);

  return (
    <div className="toast" role="status">
      {notice.message}
    </div>
  );
}

/** Small self-dismissing messages (duplicate codes skipped, etc.) */
export default memo(function Toasts({ notices, onDismiss }: Props) {
  if (notices.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite">
      {notices.map((n) => (
        <ToastItem key={n.id} notice={n} onDismiss={onDismiss} />
      ))}
    </div>
  );
});
