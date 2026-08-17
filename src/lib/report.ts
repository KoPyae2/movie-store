import type { SaleRecord } from "./api";
import { formatBytes } from "./format";

export interface Totals {
  orders: number;
  videos: number;
  bytes: number;
  price: number;
}

export const ZERO_TOTALS: Totals = { orders: 0, videos: 0, bytes: 0, price: 0 };

export function addSale(t: Totals, s: SaleRecord): Totals {
  return {
    orders: t.orders + 1,
    videos: t.videos + s.videos,
    bytes: t.bytes + s.bytes,
    price: t.price + s.price,
  };
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Monday 00:00 of the week containing `d`. */
export function startOfWeek(d: Date): Date {
  const day = startOfDay(d);
  const dow = (day.getDay() + 6) % 7; // Mon = 0
  day.setDate(day.getDate() - dow);
  return day;
}

export function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

export function totalsBetween(sales: SaleRecord[], from: Date, to: Date): Totals {
  const a = from.getTime();
  const b = to.getTime();
  return sales
    .filter((s) => s.timestamp >= a && s.timestamp < b)
    .reduce(addSale, ZERO_TOTALS);
}

export const shortDate = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric" });

export const dayLabel = (d: Date) =>
  d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

/* ---------------- export periods ---------------- */

export type ReportPeriod = "daily" | "weekly" | "monthly" | "yearly" | "all";

export const PERIOD_LABELS: Record<ReportPeriod, string> = {
  daily: "Today",
  weekly: "This week",
  monthly: "This month",
  yearly: "This year",
  all: "All time",
};

export interface PeriodInfo {
  /** null = no lower bound (all time) */
  from: Date | null;
  /** Human description, e.g. "This week (Aug 3 – Aug 9, 2026)" */
  label: string;
}

export function periodInfo(period: ReportPeriod, now: Date): PeriodInfo {
  switch (period) {
    case "daily":
      return {
        from: startOfDay(now),
        label: `Today (${now.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
        })})`,
      };
    case "weekly": {
      const from = startOfWeek(now);
      return {
        from,
        label: `This week (${shortDate(from)} – ${shortDate(addDays(from, 6))}, ${now.getFullYear()})`,
      };
    }
    case "monthly":
      return {
        from: new Date(now.getFullYear(), now.getMonth(), 1),
        label: `This month (${now.toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
        })})`,
      };
    case "yearly":
      return {
        from: new Date(now.getFullYear(), 0, 1),
        label: `This year (${now.getFullYear()})`,
      };
    case "all":
      return { from: null, label: "All time" };
  }
}

/** Sales within the period, oldest first. */
export function salesInPeriod(
  sales: SaleRecord[],
  period: ReportPeriod,
  now: Date
): SaleRecord[] {
  const { from } = periodInfo(period, now);
  const a = from?.getTime() ?? 0;
  return sales
    .filter((s) => s.timestamp >= a)
    .sort((x, y) => x.timestamp - y.timestamp);
}

/* ---------------- CSV ---------------- */

export const friendlyDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

export const friendlyTime = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export const kindWord = (kind: string) => (kind === "series" ? "Series" : "Movie");

function csvField(v: string | number): string {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const csvRow = (...cells: (string | number)[]) => cells.map(csvField).join(",");

/** Readable CSV report: summary block, numbered orders, then every sold
 *  item referencing its order number. Money stays numeric so Excel can sum. */
export function buildCsv(sales: SaleRecord[], periodLabel: string, now: Date): string {
  const totals = sales.reduce(addSale, ZERO_TOTALS);
  const itemsSum = sales.reduce((a, s) => a + s.items, 0);

  const lines: string[] = [
    csvRow("MOVIE STORE \u2014 SALES REPORT"),
    csvRow("Period", periodLabel),
    csvRow("Exported", `${friendlyDate(now.getTime())} ${friendlyTime(now.getTime())}`),
    "",
    csvRow("SUMMARY"),
    csvRow("Orders", totals.orders),
    csvRow("Items sold", itemsSum),
    csvRow("Videos", totals.videos),
    csvRow("Total size", formatBytes(totals.bytes)),
    csvRow("Total income (Ks)", totals.price),
    "",
    csvRow("ORDERS"),
    csvRow("No.", "Date", "Time", "Items", "Videos", "Size", "Income (Ks)"),
  ];
  sales.forEach((s, i) => {
    lines.push(
      csvRow(i + 1, friendlyDate(s.timestamp), friendlyTime(s.timestamp),
        s.items, s.videos, formatBytes(s.bytes), s.price)
    );
  });
  lines.push(
    csvRow("TOTAL", "", "", itemsSum, totals.videos, formatBytes(totals.bytes), totals.price)
  );

  if (sales.some((s) => s.lines.length > 0)) {
    lines.push("", csvRow("ITEMS SOLD"),
      csvRow("Order no.", "Date", "Item", "Type", "Videos", "Size", "Price (Ks)"));
    sales.forEach((s, i) => {
      for (const l of s.lines) {
        lines.push(
          csvRow(i + 1, friendlyDate(s.timestamp), l.name, kindWord(l.kind),
            l.videos, formatBytes(l.bytes), l.price)
        );
      }
    });
  }

  // BOM so Excel opens UTF-8 names (e.g. Myanmar titles) correctly
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
