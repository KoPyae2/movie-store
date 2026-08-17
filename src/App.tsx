import { useCallback, useEffect, useState } from "react";
import "./App.css";

import CodeInput from "./components/CodeInput";
import ResultCard from "./components/ResultCard";
import SearchStatusCard from "./components/SearchStatusCard";
import OrderStatusSummary from "./components/OrderStatusSummary";
import Toasts from "./components/Toasts";
import DevicePanel from "./components/DevicePanel";
import Dashboard from "./components/Dashboard";
import CopyProgress, {
  initialCopyState,
  reduceCopyEvent,
  type CopyState,
  type OrderTotals,
} from "./components/CopyProgress";
import SettingsDialog from "./components/SettingsDialog";

import {
  cancelCopy,
  copyToDevice,
  getSettings,
  listDevices,
  onCopyProgress,
  recordSale,
  saveSettings,
  type DeviceInfo,
  type Settings,
} from "./lib/api";
import { effectiveStats } from "./lib/cart";
import { useOrderSearch } from "./lib/useOrderSearch";

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const {
    entries,
    notices,
    foundItems,
    counts,
    addCodes,
    removeEntry,
    removeItem,
    setEpisodes,
    retryEntry,
    editEntryCode,
    dismissNotice,
    clearAll,
  } = useOrderSearch();
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  // Folder picked on the phone for this order; null = default from settings
  const [destFolder, setDestFolder] = useState<string | null>(null);
  const [saleError, setSaleError] = useState("");
  const [copyState, setCopyState] = useState<CopyState | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [view, setView] = useState<"home" | "store">("home");
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    localStorage.getItem("theme") === "dark" ? "dark" : "light"
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);

  // "New Order": clear the whole list and reset transient state for the next customer
  const doRestart = useCallback(() => {
    clearAll();
    setSaleError("");
    setCopyState((s) => (s?.phase === "running" ? s : null));
    setConfirmRestart(false);
  }, [clearAll]);

  const requestRestart = useCallback(() => {
    if (entries.length === 0) {
      doRestart();
    } else {
      setConfirmRestart(true);
    }
  }, [entries.length, doRestart]);

  const refreshDevices = useCallback(async () => {
    try {
      const list = await listDevices();
      setDevices(list);
      setSelectedDeviceId((prev) =>
        list.some((d) => d.id === prev) ? prev : list[0]?.id ?? ""
      );
    } catch {
      setDevices([]);
    }
  }, []);

  // A picked folder belongs to one specific phone — drop it if the device changes
  useEffect(() => {
    setDestFolder(null);
  }, [selectedDeviceId]);

  useEffect(() => {
    getSettings().then(setSettings);
    refreshDevices();
    const unlistenPromise = onCopyProgress((e) => {
      setCopyState((s) => (s ? reduceCopyEvent(s, e) : s));
    });
    return () => {
      unlistenPromise.then((unlisten) => unlisten());
    };
  }, [refreshDevices]);

  const handleSaveSettings = async (s: Settings) => {
    await saveSettings(s);
    setSettings(s);
    setShowSettings(false);
    refreshDevices();
  };

  const handleFallbackDirChange = async (s: Settings) => {
    await saveSettings(s);
    setSettings(s);
    refreshDevices();
  };

  const handleCopy = async () => {
    if (!selectedDeviceId || foundItems.length === 0) return;
    setCopyState({ ...initialCopyState });
    try {
      await copyToDevice(
        selectedDeviceId,
        foundItems.map((i) => ({ path: i.path, episodes: i.selectedEpisodes })),
        destFolder
      );
    } catch {
      // The backend also emits an "error" event which the listener renders;
      // this catch only prevents an unhandled rejection.
    }
  };

  // Totals of the found items only, honouring episode selections — pending,
  // not-found and error cards never contribute. Shown on the finished-copy
  // receipt and written to the sales ledger.
  const orderTotals = foundItems.map(effectiveStats).reduce<OrderTotals>(
    (acc, s) => ({
      items: acc.items + 1,
      videos: acc.videos + s.videos,
      bytes: acc.bytes + s.bytes,
      price: acc.price + s.price,
    }),
    { items: 0, videos: 0, bytes: 0, price: 0 }
  );

  // Successful copy confirmed: save the sale, then reset for the next customer
  const handleFinishOrder = async () => {
    try {
      const lines = foundItems.map((i) => {
        const s = effectiveStats(i);
        return { name: i.name, kind: i.kind, videos: s.videos, bytes: s.bytes, price: s.price };
      });
      await recordSale(
        orderTotals.items,
        orderTotals.videos,
        orderTotals.bytes,
        orderTotals.price,
        lines
      );
    } catch (e) {
      setSaleError(`Sale could not be saved to the report: ${e}`);
    }
    clearAll();
    setDestFolder(null);
    setCopyState(null);
  };

  if (!settings) {
    return <main className="app loading">Loading…</main>;
  }

  const copying = copyState?.phase === "running";

  return (
    <main className="app">
      <header className="topbar">
        <div className="brand">
          <img src="/logo-small.png" alt="" className="brand-logo" />
          <h1>
            Movie <span>Store</span>
          </h1>
        </div>
        <nav className="nav-tabs">
          <button
            className={view === "home" ? "active" : ""}
            onClick={() => setView("home")}
          >
            Home
          </button>
          <button
            className={view === "store" ? "active" : ""}
            onClick={() => setView("store")}
          >
            Store
          </button>
        </nav>
        <div className="topbar-actions">
          <button
            className="btn ghost"
            onClick={() => {
              setView("store");
              requestRestart();
            }}
            disabled={copying}
            title="Clear the list and start a fresh order"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 12a9 9 0 1 0 2.64-6.36" />
              <path d="M3 4v5h5" />
            </svg>
            New Order
          </button>
          <button
            className="btn ghost icon-action"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            {theme === "dark" ? (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </svg>
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
              </svg>
            )}
          </button>
          <button className="btn ghost" onClick={() => setShowSettings(true)}>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" />
              <path d="M1.5 14h5M9.5 8h5M17.5 16h5" />
            </svg>
            Settings
          </button>
        </div>
      </header>

      {view === "home" ? (
        <Dashboard onNewOrder={() => setView("store")} />
      ) : (
        <div className="layout">
        <section className="left">
          <CodeInput onAdd={addCodes} existingCodes={entries.map((e) => e.code)} />
          {saleError && <div className="banner error">{saleError}</div>}
          <OrderStatusSummary counts={counts} onClear={clearAll} />
          <div className="results">
            {entries.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <rect x="2" y="4" width="20" height="16" rx="2.5" />
                    <path d="M7 4v16M17 4v16M2 9h5M2 15h5M17 9h5M17 15h5" />
                  </svg>
                </div>
                <p className="empty-title">No codes added yet</p>
                <p className="hint">
                  Enter movie or series codes above to start an order.
                </p>
              </div>
            ) : (
              entries.map((entry) => {
                if (entry.status !== "found") {
                  return (
                    <SearchStatusCard
                      key={entry.id}
                      entry={entry}
                      onRemove={removeEntry}
                      onRetry={retryEntry}
                      onEditCode={editEntryCode}
                    />
                  );
                }
                if (entry.items.length === 1) {
                  return (
                    <ResultCard
                      key={entry.items[0].path}
                      item={entry.items[0]}
                      onRemove={removeItem}
                      onEpisodesChange={setEpisodes}
                    />
                  );
                }
                // One code matched several releases/folders — group them so
                // the extra copies can be removed one by one
                return (
                  <div className="result-group" key={entry.id}>
                    <div className="group-head">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="m12 2 9 5-9 5-9-5 9-5Z" />
                        <path d="m3 12 9 5 9-5" />
                        <path d="m3 17 9 5 9-5" />
                      </svg>
                      <span className="code-chip">{entry.code}</span>
                      <span className="group-title">
                        {entry.items.length} matches for this code — remove the
                        ones the customer doesn't want
                      </span>
                      <button
                        className="btn icon"
                        onClick={() => removeEntry(entry.id)}
                        title="Remove all matches for this code"
                        aria-label={`Remove all matches for ${entry.code}`}
                      >
                        ✕
                      </button>
                    </div>
                    {entry.items.map((item) => (
                      <ResultCard
                        key={item.path}
                        item={item}
                        onRemove={removeItem}
                        onEpisodesChange={setEpisodes}
                      />
                    ))}
                  </div>
                );
              })
            )}
          </div>
        </section>

        <aside className="right">
          <DevicePanel
            devices={devices}
            selectedId={selectedDeviceId}
            onSelect={setSelectedDeviceId}
            onRefresh={refreshDevices}
            onCopy={handleCopy}
            copying={!!copying}
            items={foundItems}
            pendingCount={counts.pending}
            notFoundCount={counts.notFound}
            errorCount={counts.errors}
            settings={settings}
            onSettingsChange={handleFallbackDirChange}
            destFolder={destFolder}
            onDestFolderChange={setDestFolder}
          />
        </aside>
        </div>
      )}

      <Toasts notices={notices} onDismiss={dismissNotice} />

      {copyState && (
        <CopyProgress
          state={copyState}
          order={orderTotals}
          target={
            devices.find((d) => d.id === selectedDeviceId)?.kind === "disk"
              ? "hard disk"
              : "phone"
          }
          onCancel={() => cancelCopy()}
          onClose={() => setCopyState(null)}
          onFinish={handleFinishOrder}
        />
      )}

      {showSettings && (
        <SettingsDialog
          settings={settings}
          onSave={handleSaveSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {confirmRestart && (
        <div className="modal-overlay">
          <div className="modal confirm-modal">
            <div className="confirm-icon">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M3 12a9 9 0 1 0 2.64-6.36" />
                <path d="M3 4v5h5" />
              </svg>
            </div>
            <h3>Start a new order?</h3>
            <p className="confirm-text">
              This clears the whole list
              {entries.length > 0 && (
                <>
                  {" "}— <b>
                    {entries.length} card{entries.length === 1 ? "" : "s"}
                  </b>{" "}
                  will be removed
                </>
              )}
              .
            </p>
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setConfirmRestart(false)}>
                Cancel
              </button>
              <button className="btn primary" onClick={doRestart}>
                Yes, start new
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
