/** Reading on a tablet: switching the access on and off, its address, pairing, and the
 *  paired devices. Everything here takes effect at once and is not part of the settings
 *  that the page saves. TabletIndicator shows in the header that the access is open. */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Tablet } from "lucide-react";
import { invoke, listen } from "../runtime/tauri";

interface TabletStatus {
  enabled: boolean;
  running: boolean;
  error: "port_in_use" | "start_failed" | null;
  port: number;
  code: string | null;
  devices: { id: string; name: string; paired_at: number }[];
  addresses: string[];
}

function useTabletStatus(): [TabletStatus | null, () => void] {
  const [status, setStatus] = useState<TabletStatus | null>(null);
  const [asked, setAsked] = useState(0);
  const ask = () => setAsked((n) => n + 1);
  useEffect(() => {
    let current = true;
    invoke<TabletStatus>("tablet_status")
      .then((found) => { if (current) setStatus(found); })
      .catch((e) => console.warn("tablet_status:", e));
    return () => { current = false; };
  }, [asked]);
  useEffect(() => {
    const unlisten = listen("tablet-status-changed", ask);
    return () => { void unlisten.then((stop) => stop()); };
  }, []);
  return [status, ask];
}

export function TabletIndicator({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const [status] = useTabletStatus();
  if (!status?.running) return null;
  return (
    <button
      title={t("tabletSettings.on")}
      aria-label={t("tabletSettings.on")}
      onClick={onClick}
      className="w-7 h-7 rounded inline-flex items-center justify-center text-positive-text hover:bg-surface-1"
    >
      <Tablet size={14} />
    </button>
  );
}

export default function TabletSettingsSection() {
  const { t, i18n } = useTranslation();
  const [status, ask] = useTabletStatus();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // A code ends on its own, and the network can change.
  const running = !!status?.running;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(ask, 15_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  async function run(command: string, args?: Record<string, unknown>) {
    setError(null);
    setBusy(true);
    try {
      await invoke(command, args);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      ask();
    }
  }

  const button = "text-xs border border-line-strong hover:border-ink-muted px-2 py-1.5 rounded text-ink-secondary hover:text-ink shrink-0 disabled:opacity-50";
  return (
    <section>
      <h2 className="text-xs font-medium text-ink-secondary uppercase tracking-wide mb-3 flex items-center gap-2">
        <Tablet size={13} /> {t("tabletSettings.title")}
      </h2>
      <div className="space-y-3 text-sm">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={status?.enabled ?? false}
            disabled={!status || busy}
            onChange={(e) => void run("tablet_enable", { enabled: e.target.checked })}
            className="accent-ink-secondary mt-1"
          />
          <span>
            <span className="text-ink-secondary">{t("tabletSettings.enable")}</span>
            <span className="block text-xs text-ink-muted">{t("tabletSettings.help")}</span>
            <span className="block text-xs text-ink-muted">{t("tabletSettings.network")}</span>
          </span>
        </label>
        {(error || status?.error) && (
          <p role="alert" className="pl-7 text-xs text-negative-text">
            {error ?? t(`tabletSettings.${status!.error}`, { port: status!.port })}
          </p>
        )}
        {status?.running && (
          <div className="pl-7 space-y-3">
            <div>
              <span className="text-ink-muted text-xs">{t("tabletSettings.address")}</span>
              <p className="mt-1 text-ink select-text">
                {status.addresses.length === 0 && t("tabletSettings.noAddress")}
                {status.addresses.map((address, i) => (
                  <span key={address}>
                    {i > 0 && <span className="text-ink-muted"> {t("tabletSettings.or")} </span>}
                    <span className="font-mono">{address}</span>
                  </span>
                ))}
              </p>
            </div>
            {status.code ? (
              <div className="flex items-center gap-4 rounded border border-line bg-surface-1 px-3 py-2">
                <span className="font-mono text-2xl tracking-widest text-ink select-text">{status.code}</span>
                <span className="flex-1 text-xs text-ink-muted">{t("tabletSettings.code")}</span>
                <button className={button} onClick={() => void run("tablet_cancel_code")}>{t("tabletSettings.cancelCode")}</button>
              </div>
            ) : (
              <button className={button} disabled={busy} onClick={() => void run("tablet_new_code")}>{t("tabletSettings.newCode")}</button>
            )}
          </div>
        )}
        {!!status?.devices.length && (
          <div className="pl-7">
            <span className="text-ink-muted text-xs">{t("tabletSettings.devices")}</span>
            <ul className="mt-1 space-y-1">
              {status.devices.map((device) => (
                <li key={device.id} className="flex items-center gap-3">
                  <span className="text-ink-secondary">{device.name || "—"}</span>
                  <span className="flex-1 text-xs text-ink-muted">
                    {t("tabletSettings.pairedAt", { date: new Date(device.paired_at * 1000).toLocaleDateString(i18n.resolvedLanguage) })}
                  </span>
                  <button className={button} disabled={busy} onClick={() => void run("tablet_remove_device", { id: device.id })}>
                    {t("tabletSettings.remove")}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
