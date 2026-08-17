import { useEffect, useState } from "react";
import { clearSales, deleteSale, listSales, type SaleRecord } from "../lib/api";
import { formatBytes, formatPrice } from "../lib/format";
import {
  addDays,
  addSale,
  dayLabel,
  shortDate,
  startOfDay,
  startOfWeek,
  totalsBetween,
  ZERO_TOTALS,
} from "../lib/report";
import ExportDialog from "./ExportDialog";

interface Props {
  onNewOrder: () => void;
}

/** Formats money amounts; the "hide balance" eye swaps it for dots. */
type MoneyFn = (v: number) => string;

const timeLabel = (ms: number) =>
  new Date(ms).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** Round up to a clean axis maximum (1/1.5/2/2.5/3/4/5/6/8 × 10^n). */
function niceCeil(v: number): number {
  if (v <= 0) return 1000;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (m * pow >= v) return m * pow;
  }
  return 10 * pow;
}

const compactNum = (v: number) =>
  v >= 1_000_000
    ? `${+(v / 1_000_000).toFixed(1)}M`
    : v >= 10_000
      ? `${+(v / 1_000).toFixed(0)}K`
      : v.toLocaleString("en-US");

/* ---------------- icons ---------------- */

const IconBanknote = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="6" width="20" height="12" rx="2" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M6 12h.01M18 12h.01" />
  </svg>
);

const IconCalendar = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2v4M16 2v4M3 10h18" />
    <rect x="3" y="4" width="18" height="18" rx="2" />
  </svg>
);

const IconCalendarDays = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2v4M16 2v4M3 10h18" />
    <rect x="3" y="4" width="18" height="18" rx="2" />
    <path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" />
  </svg>
);

const IconTrendingUp = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M22 7 13.5 15.5 8.5 10.5 2 17" />
    <path d="M16 7h6v6" />
  </svg>
);

const IconBag = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
    <path d="M3 6h18" />
    <path d="M16 10a4 4 0 0 1-8 0" />
  </svg>
);

const IconEye = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const IconEyeOff = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m3 3 18 18" />
    <path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a16.9 16.9 0 0 1-3 3.9" />
    <path d="M6.6 6.6A16.7 16.7 0 0 0 2 12s3.5 7 10 7a9.9 9.9 0 0 0 5.4-1.6" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  </svg>
);

const IconDownload = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </svg>
);

function KindIcon({ kind }: { kind: string }) {
  return (
    <div className={`kind-icon small ${kind}`} aria-hidden="true">
      {kind === "series" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="7" width="20" height="14" rx="2" />
          <path d="m9 2 3 4 3-4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="4" width="20" height="16" rx="2.5" />
          <path d="M7 4v16M17 4v16M2 9h5M2 15h5M17 9h5M17 15h5" />
        </svg>
      )}
    </div>
  );
}

/* ---------------- KPI card ---------------- */

function StatCard({
  label,
  icon,
  tone,
  value,
  sub,
  delta,
  highlight,
}: {
  label: string;
  icon: React.ReactNode;
  tone: "green" | "blue" | "violet" | "amber";
  value: string;
  sub: string;
  delta?: { up: boolean; text: string } | null;
  highlight?: boolean;
}) {
  return (
    <div className={`stat-card${highlight ? " highlight" : ""}`}>
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        <span className={`stat-chip ${tone}`} aria-hidden="true">
          {icon}
        </span>
      </div>
      <span className="stat-value">{value}</span>
      <span className="stat-sub">{sub}</span>
      {delta && (
        <span className={`stat-delta ${delta.up ? "up" : "down"}`}>
          {delta.up ? "▲" : "▼"} {delta.text}
        </span>
      )}
    </div>
  );
}

/* ---------------- income chart ----------------
   Single-series column chart: no legend (the title names the series),
   ≤24px columns rounded at the data end only, hairline gridlines, per-band
   hover tooltip. Bar hue #3b82f6 — validated against the dark surface. */

function IncomeChart({
  sales,
  money,
  axisNum,
}: {
  sales: SaleRecord[];
  money: MoneyFn;
  axisNum: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const now = new Date();

  const days = Array.from({ length: 14 }, (_, i) => {
    const day = addDays(startOfDay(now), i - 13); // oldest → today
    return { day, totals: totalsBetween(sales, day, addDays(day, 1)) };
  });
  const periodTotal = days.reduce((s, d) => s + d.totals.price, 0);
  const max = niceCeil(Math.max(...days.map((d) => d.totals.price)));

  return (
    <section className="panel-card">
      <div className="panel-head">
        <h3>
          Income <span>last 14 days</span>
        </h3>
        <span className="chart-total">{money(periodTotal)}</span>
      </div>
      <div className="chart-area">
        <div className="chart-y">
          <span>{axisNum(max)}</span>
          <span>{axisNum(max / 2)}</span>
          <span>0</span>
        </div>
        <div className="chart-plot">
          <div className="grid-line" style={{ top: 0 }} />
          <div className="grid-line" style={{ top: "50%" }} />
          <div className="grid-line baseline" style={{ bottom: 0 }} />
          <div className="chart-bars">
            {days.map(({ day, totals }, i) => (
              <div
                key={day.getTime()}
                className="chart-band"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover((h) => (h === i ? null : h))}
              >
                {totals.price > 0 && (
                  <div
                    className={`chart-bar${hover === i ? " hovered" : ""}`}
                    style={{ height: `${(totals.price / max) * 100}%` }}
                  />
                )}
              </div>
            ))}
          </div>
          {hover !== null && (
            <div className="chart-tooltip" style={{ left: `${((hover + 0.5) / 14) * 100}%` }}>
              <span className="tip-date">
                {hover === 13 ? "Today" : dayLabel(days[hover].day)}
              </span>
              <span className="tip-value">{money(days[hover].totals.price)}</span>
              <span className="tip-sub">
                {days[hover].totals.orders} order
                {days[hover].totals.orders === 1 ? "" : "s"}
                {days[hover].totals.orders > 0 &&
                  ` · ${formatBytes(days[hover].totals.bytes)}`}
              </span>
            </div>
          )}
        </div>
      </div>
      <div className="chart-x">
        {days.map(({ day }, i) => (
          <span key={day.getTime()}>
            {i === 13 ? "Today" : i % 3 === 0 && i < 12 ? shortDate(day) : ""}
          </span>
        ))}
      </div>
    </section>
  );
}

/* ---------------- recent sales ---------------- */

function RecentSales({
  sales,
  money,
  onClearAll,
  onDeleteOne,
}: {
  sales: SaleRecord[];
  money: MoneyFn;
  onClearAll: () => void;
  onDeleteOne: (timestamp: number) => void;
}) {
  const [expanded, setExpanded] = useState<number | null>(null);
  const recent = [...sales].sort((a, b) => b.timestamp - a.timestamp).slice(0, 10);

  return (
    <section className="panel-card">
      <div className="panel-head">
        <h3>
          Recent sales <span>last {recent.length} · click for details</span>
        </h3>
        <button className="btn small ghost" onClick={onClearAll}>
          Clear history
        </button>
      </div>
      <div className="sale-list">
        {recent.map((s) => {
          const open = expanded === s.timestamp;
          return (
            <div className="sale-entry" key={s.timestamp}>
              <div
                className={`sale-item${open ? " open" : ""}`}
                onClick={() => setExpanded(open ? null : s.timestamp)}
              >
                <div className="sale-avatar">
                  <IconBag />
                </div>
                <div className="sale-info">
                  <span className="sale-title">
                    {s.items} item{s.items === 1 ? "" : "s"} · {s.videos} video
                    {s.videos === 1 ? "" : "s"}
                  </span>
                  <span className="sale-time">
                    {timeLabel(s.timestamp)} · {formatBytes(s.bytes)}
                  </span>
                </div>
                <span className="sale-price">{money(s.price)}</span>
                <svg
                  className="row-chevron"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m9 6 6 6-6 6" />
                </svg>
              </div>
              {open && (
                <div className="sale-lines">
                  {s.lines.length === 0 ? (
                    <p className="hint no-lines">
                      No item details were recorded for this sale.
                    </p>
                  ) : (
                    s.lines.map((l, i) => (
                      <div className="sale-line" key={i}>
                        <KindIcon kind={l.kind} />
                        <span className="sale-line-name" title={l.name}>
                          {l.name}
                        </span>
                        <span className="sale-line-meta">
                          {l.kind === "series"
                            ? `${l.videos} episode${l.videos === 1 ? "" : "s"} · `
                            : ""}
                          {formatBytes(l.bytes)}
                        </span>
                        <span className="sale-line-price">{money(l.price)}</span>
                      </div>
                    ))
                  )}
                  <button
                    className="btn subtle delete-sale"
                    onClick={() => onDeleteOne(s.timestamp)}
                  >
                    Delete this sale
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ---------------- reports (tabbed) ---------------- */

type ReportTab = "daily" | "weekly" | "monthly" | "yearly";

function Reports({ sales, money }: { sales: SaleRecord[]; money: MoneyFn }) {
  const [tab, setTab] = useState<ReportTab>("daily");
  const now = new Date();

  const rows =
    tab === "daily"
      ? Array.from({ length: 7 }, (_, i) => {
          const day = addDays(startOfDay(now), -i);
          return {
            key: day.getTime(),
            label: i === 0 ? "Today" : i === 1 ? "Yesterday" : dayLabel(day),
            totals: totalsBetween(sales, day, addDays(day, 1)),
          };
        })
      : tab === "weekly"
        ? Array.from({ length: 8 }, (_, i) => {
            const start = addDays(startOfWeek(now), -7 * i);
            return {
              key: start.getTime(),
              label:
                i === 0
                  ? "This week"
                  : `${shortDate(start)} – ${shortDate(addDays(start, 6))}`,
              totals: totalsBetween(sales, start, addDays(start, 7)),
            };
          })
        : tab === "monthly"
          ? Array.from({ length: 6 }, (_, i) => {
              const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
              const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
              return {
                key: start.getTime(),
                label:
                  i === 0
                    ? "This month"
                    : start.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
                totals: totalsBetween(sales, start, end),
              };
            })
          : Array.from({ length: 5 }, (_, i) => {
              const start = new Date(now.getFullYear() - i, 0, 1);
              const end = new Date(now.getFullYear() - i + 1, 0, 1);
              return {
                key: start.getTime(),
                label: i === 0 ? "This year" : String(now.getFullYear() - i),
                totals: totalsBetween(sales, start, end),
              };
            });

  const firstCol =
    tab === "daily" ? "Date" : tab === "weekly" ? "Week" : tab === "monthly" ? "Month" : "Year";

  return (
    <section className="panel-card">
      <div className="panel-head">
        <h3>Reports</h3>
        <div className="seg">
          {(["daily", "weekly", "monthly", "yearly"] as ReportTab[]).map((t) => (
            <button
              key={t}
              className={tab === t ? "active" : ""}
              onClick={() => setTab(t)}
            >
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <table className="report-table">
        <thead>
          <tr>
            <th>{firstCol}</th>
            <th>Orders</th>
            <th>Videos</th>
            <th>Size</th>
            <th>Income</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, label, totals }) => (
            <tr key={key} className={totals.orders === 0 ? "dim-row" : ""}>
              <td>{label}</td>
              <td>{totals.orders}</td>
              <td>{totals.videos}</td>
              <td>{totals.orders ? formatBytes(totals.bytes) : "—"}</td>
              <td className="num">{totals.orders ? money(totals.price) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/* ---------------- dashboard ---------------- */

export default function Dashboard({ onNewOrder }: Props) {
  const [sales, setSales] = useState<SaleRecord[] | null>(null);
  // "all" = clear whole history; a number = delete that one sale
  const [confirmClear, setConfirmClear] = useState<"all" | number | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [hidden, setHidden] = useState(
    () => localStorage.getItem("hideAmounts") === "1"
  );

  const toggleHidden = () =>
    setHidden((h) => {
      localStorage.setItem("hideAmounts", h ? "0" : "1");
      return !h;
    });

  const money: MoneyFn = (v) => (hidden ? "•••••• Ks" : formatPrice(v));
  const axisNum = (v: number) => (hidden ? "•" : compactNum(v));

  useEffect(() => {
    listSales()
      .then(setSales)
      .catch(() => setSales([]));
  }, []);

  const doClear = async () => {
    if (sales === null || confirmClear === null) return;
    try {
      if (confirmClear === "all") {
        await clearSales();
        setSales([]);
      } else {
        await deleteSale(confirmClear);
        setSales(sales.filter((s) => s.timestamp !== confirmClear));
      }
    } catch {
      // Keep the list as-is if the delete failed
    }
    setConfirmClear(null);
  };

  if (sales === null) {
    return <div className="dashboard loading-pane">Loading reports…</div>;
  }

  const now = new Date();
  const today = totalsBetween(sales, startOfDay(now), addDays(startOfDay(now), 1));
  const yesterday = totalsBetween(sales, addDays(startOfDay(now), -1), startOfDay(now));
  const week = totalsBetween(sales, startOfWeek(now), addDays(startOfWeek(now), 7));
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const month = totalsBetween(
    sales,
    monthStart,
    new Date(now.getFullYear(), now.getMonth() + 1, 1)
  );
  const allTime = sales.reduce(addSale, ZERO_TOTALS);
  const delta = today.price - yesterday.price;
  const showDelta = today.orders > 0 || yesterday.orders > 0;

  const orderWord = (n: number) => `${n} order${n === 1 ? "" : "s"}`;

  return (
    <div className="dashboard">
      <div className="dash-inner">
        <div className="dash-head">
          <div>
            <h2>Dashboard</h2>
            <p className="hint">
              {now.toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </p>
          </div>
          <div className="dash-actions">
            <button
              className="btn ghost icon-action"
              onClick={toggleHidden}
              title={hidden ? "Show amounts" : "Hide amounts"}
              aria-label={hidden ? "Show amounts" : "Hide amounts"}
              aria-pressed={hidden}
            >
              {hidden ? <IconEyeOff /> : <IconEye />}
            </button>
            <button
              className="btn ghost"
              onClick={() => setShowExport(true)}
              disabled={sales.length === 0}
              title="Export a sales report as CSV or PDF"
            >
              <IconDownload />
              Export
            </button>
            <button className="btn primary" onClick={onNewOrder}>
              + New Order
            </button>
          </div>
        </div>

        <div className="stat-grid">
          <StatCard
            label="Today"
            icon={<IconBanknote />}
            tone="green"
            value={money(today.price)}
            sub={`${orderWord(today.orders)} · ${today.videos} videos`}
            delta={
              showDelta
                ? {
                    up: delta >= 0,
                    text: `${money(Math.abs(delta))} vs yesterday`,
                  }
                : null
            }
          />
          <StatCard
            label="This week"
            icon={<IconCalendar />}
            tone="blue"
            value={money(week.price)}
            sub={`${orderWord(week.orders)} · ${week.videos} videos`}
          />
          <StatCard
            label="This month"
            icon={<IconCalendarDays />}
            tone="violet"
            value={money(month.price)}
            sub={`${orderWord(month.orders)} · ${month.videos} videos`}
          />
          <StatCard
            label="Total income"
            icon={<IconTrendingUp />}
            tone="amber"
            value={money(allTime.price)}
            sub={`${orderWord(allTime.orders)} all time · ${formatBytes(allTime.bytes)}`}
            highlight
          />
        </div>

        {sales.length === 0 ? (
          <div className="empty-state dash-empty">
            <p className="empty-title">No sales yet</p>
            <p className="hint">
              Finish an order in the Store and it will appear here automatically.
            </p>
          </div>
        ) : (
          <>
            <IncomeChart sales={sales} money={money} axisNum={axisNum} />
            <RecentSales
              sales={sales}
              money={money}
              onClearAll={() => setConfirmClear("all")}
              onDeleteOne={(ts) => setConfirmClear(ts)}
            />
            <Reports sales={sales} money={money} />
          </>
        )}
      </div>

      {showExport && (
        <ExportDialog sales={sales} onClose={() => setShowExport(false)} />
      )}

      {confirmClear !== null && (
        <div className="modal-overlay">
          <div className="modal confirm-modal">
            <h3>{confirmClear === "all" ? "Clear sales history?" : "Delete this sale?"}</h3>
            <p className="confirm-text">
              {confirmClear === "all" ? (
                <>
                  All <b>{sales.length}</b> recorded sale{sales.length === 1 ? "" : "s"} and
                  every report will be removed. This cannot be undone.
                </>
              ) : (
                <>The sale is removed from the history and all reports. This cannot be undone.</>
              )}
            </p>
            <div className="modal-actions">
              <button className="btn" onClick={() => setConfirmClear(null)}>
                Cancel
              </button>
              <button className="btn danger" onClick={doClear}>
                {confirmClear === "all" ? "Clear everything" : "Delete sale"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
