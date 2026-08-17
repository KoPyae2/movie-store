import { useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { exportReportFile, type SaleRecord } from "../lib/api";
import { formatBytes, formatPrice } from "../lib/format";
import {
  addSale,
  buildCsv,
  friendlyDate,
  friendlyTime,
  kindWord,
  periodInfo,
  salesInPeriod,
  PERIOD_LABELS,
  ZERO_TOTALS,
  type ReportPeriod,
} from "../lib/report";

interface Props {
  sales: SaleRecord[];
  onClose: () => void;
}

type ExportFormat = "csv" | "pdf";

/** Hidden on screen; the only thing visible when the print dialog opens.
 *  "Export PDF" and "Print" both route through the system print dialog —
 *  PDF via the "Microsoft Print to PDF" printer. */
function PrintableReport({
  sales,
  label,
  exportedAt,
}: {
  sales: SaleRecord[];
  label: string;
  exportedAt: Date;
}) {
  const totals = sales.reduce(addSale, ZERO_TOTALS);
  const itemsSum = sales.reduce((a, s) => a + s.items, 0);
  const anyLines = sales.some((s) => s.lines.length > 0);

  return (
    <div className="print-report">
      <div className="pr-brand" />
      <h1>Movie Store — Sales Report</h1>
      <p className="pr-meta">
        {label} · exported {friendlyDate(exportedAt.getTime())},{" "}
        {friendlyTime(exportedAt.getTime())}
      </p>
      <div className="pr-stats">
        <div>
          <span>Orders</span>
          <b>{totals.orders}</b>
        </div>
        <div>
          <span>Items</span>
          <b>{itemsSum}</b>
        </div>
        <div>
          <span>Videos</span>
          <b>{totals.videos}</b>
        </div>
        <div>
          <span>Total size</span>
          <b>{formatBytes(totals.bytes)}</b>
        </div>
        <div>
          <span>Total income</span>
          <b>{formatPrice(totals.price)}</b>
        </div>
      </div>

      <h2>Orders</h2>
      <table className="pr-table">
        <thead>
          <tr>
            <th className="pr-num">No.</th>
            <th>Date</th>
            <th>Time</th>
            <th className="pr-num">Items</th>
            <th className="pr-num">Videos</th>
            <th className="pr-num">Size</th>
            <th className="pr-num">Income</th>
          </tr>
        </thead>
        <tbody>
          {sales.map((s, i) => (
            <tr key={s.timestamp}>
              <td className="pr-num">{i + 1}</td>
              <td>{friendlyDate(s.timestamp)}</td>
              <td>{friendlyTime(s.timestamp)}</td>
              <td className="pr-num">{s.items}</td>
              <td className="pr-num">{s.videos}</td>
              <td className="pr-num">{formatBytes(s.bytes)}</td>
              <td className="pr-num">{formatPrice(s.price)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3}>Total</td>
            <td className="pr-num">{itemsSum}</td>
            <td className="pr-num">{totals.videos}</td>
            <td className="pr-num">{formatBytes(totals.bytes)}</td>
            <td className="pr-num">{formatPrice(totals.price)}</td>
          </tr>
        </tfoot>
      </table>

      {anyLines && (
        <>
          <h2>Items sold</h2>
          <table className="pr-table">
            <thead>
              <tr>
                <th className="pr-num">Order</th>
                <th>Item</th>
                <th>Type</th>
                <th className="pr-num">Videos</th>
                <th className="pr-num">Size</th>
                <th className="pr-num">Price</th>
              </tr>
            </thead>
            <tbody>
              {sales.flatMap((s, i) =>
                s.lines.map((l, j) => (
                  <tr key={`${s.timestamp}-${j}`}>
                    <td className="pr-num">{i + 1}</td>
                    <td>{l.name}</td>
                    <td>{kindWord(l.kind)}</td>
                    <td className="pr-num">{l.videos}</td>
                    <td className="pr-num">{formatBytes(l.bytes)}</td>
                    <td className="pr-num">{formatPrice(l.price)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

const IconTable = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
  </svg>
);

const IconFileText = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
    <path d="M14 2v6h6M9 13h6M9 17h6" />
  </svg>
);

const IconPrinter = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 9V3h12v6" />
    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
    <rect x="6" y="14" width="12" height="8" rx="1" />
  </svg>
);

/** Pick a period and a format (CSV or PDF), then export — or print on paper. */
export default function ExportDialog({ sales, onClose }: Props) {
  const [period, setPeriod] = useState<ReportPeriod>("daily");
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [savedPath, setSavedPath] = useState("");
  const [error, setError] = useState("");

  const now = new Date();
  const { label } = periodInfo(period, now);
  const filtered = salesInPeriod(sales, period, now);
  const totals = filtered.reduce(addSale, ZERO_TOTALS);
  const empty = filtered.length === 0;

  const choosePeriod = (p: ReportPeriod) => {
    setPeriod(p);
    setSavedPath("");
    setError("");
  };

  const exportCsv = async () => {
    setSavedPath("");
    setError("");
    try {
      const path = await save({
        title: "Save sales report",
        defaultPath: `movie-store-report-${period}-${new Date()
          .toLocaleDateString("en-CA")}.csv`,
        filters: [{ name: "CSV spreadsheet", extensions: ["csv"] }],
      });
      if (!path) return;
      await exportReportFile(path, buildCsv(filtered, label, now));
      setSavedPath(path);
    } catch (e) {
      setError(String(e));
    }
  };

  // PDF export and paper printing both open the system print dialog; the
  // backend has no silent PDF writer, so "Save as PDF" happens there
  const exportPdf = () => window.print();

  return (
    <>
      <div className="modal-overlay">
        <div className="modal export-modal">
          <div className="modal-head">
            <h3>Export report</h3>
            <button
              className="btn icon close"
              onClick={onClose}
              title="Close"
              aria-label="Close export dialog"
            >
              ✕
            </button>
          </div>

          <div className="export-section-label">Period</div>
          <div className="seg export-periods">
            {(Object.keys(PERIOD_LABELS) as ReportPeriod[]).map((p) => (
              <button
                key={p}
                className={period === p ? "active" : ""}
                onClick={() => choosePeriod(p)}
              >
                {PERIOD_LABELS[p]}
              </button>
            ))}
          </div>

          <div className="export-preview">
            <span className="export-label">{label}</span>
            {empty ? (
              <span className="export-totals dim">No sales in this period</span>
            ) : (
              <span className="export-totals">
                {totals.orders} order{totals.orders === 1 ? "" : "s"} ·{" "}
                {totals.videos} video{totals.videos === 1 ? "" : "s"} ·{" "}
                {formatBytes(totals.bytes)} · <b>{formatPrice(totals.price)}</b>
              </span>
            )}
          </div>

          <div className="export-section-label">Format</div>
          <div className="export-formats" role="radiogroup" aria-label="Export format">
            <button
              className={`format-option${format === "csv" ? " selected" : ""}`}
              role="radio"
              aria-checked={format === "csv"}
              onClick={() => setFormat("csv")}
            >
              <span className="format-icon">
                <IconTable />
              </span>
              <span className="format-text">
                <b>CSV spreadsheet</b>
                <span>Opens in Excel — easy to sort and sum</span>
              </span>
            </button>
            <button
              className={`format-option${format === "pdf" ? " selected" : ""}`}
              role="radio"
              aria-checked={format === "pdf"}
              onClick={() => setFormat("pdf")}
            >
              <span className="format-icon">
                <IconFileText />
              </span>
              <span className="format-text">
                <b>PDF document</b>
                <span>Clean report for sharing or records</span>
              </span>
            </button>
          </div>

          {format === "pdf" && (
            <p className="export-note dim">
              In the dialog that opens, choose “Microsoft Print to PDF” as the
              printer, then Save.
            </p>
          )}
          {savedPath && (
            <p className="export-note ok" title={savedPath}>
              ✓ Saved to {savedPath}
            </p>
          )}
          {error && <p className="export-note bad">{error}</p>}

          <div className="modal-actions split">
            <button
              className="btn"
              onClick={() => window.print()}
              disabled={empty}
              title="Print this report on paper"
            >
              <IconPrinter />
              Print…
            </button>
            <button className="btn ghost" onClick={onClose}>
              Close
            </button>
            <button
              className="btn primary"
              onClick={format === "csv" ? exportCsv : exportPdf}
              disabled={empty}
            >
              {format === "csv" ? "Export CSV…" : "Export PDF…"}
            </button>
          </div>
        </div>
      </div>
      {/* Sibling of the modal (not inside it) — the modal's animation transform
          would otherwise break the print layout */}
      <PrintableReport sales={filtered} label={label} exportedAt={now} />
    </>
  );
}
