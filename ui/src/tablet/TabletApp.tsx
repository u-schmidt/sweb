/** The page a tablet opens: pairing, then the open story to read and correct. */

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { applyLanguage } from "../i18n";
import { ApiError, isPaired, loadStory, pair, waitForChange, type TabletStory } from "./api";
import Reader from "./Reader";

const RETRY = 3000;

export default function TabletApp() {
  const { t } = useTranslation();
  const [paired, setPaired] = useState(isPaired);
  const [story, setStory] = useState<TabletStory | null>(null);
  const [reachable, setReachable] = useState(true);
  const reload = useRef(() => {});

  // Loads the story and again after each change, as long as the page is paired.
  useEffect(() => {
    if (!paired) return;
    let ended = false;
    let wake = () => {};
    let waiting = new AbortController();
    const pause = () => new Promise<void>((resolve) => {
      wake = resolve;
      setTimeout(resolve, RETRY);
    });
    reload.current = () => {
      waiting.abort();
      wake();
    };
    const onVisible = () => { if (!document.hidden) reload.current(); };
    document.addEventListener("visibilitychange", onVisible);
    void (async () => {
      while (!ended) {
        waiting = new AbortController();
        try {
          const loaded = await loadStory();
          if (ended) return;
          await applyLanguage(loaded.language);
          setStory(loaded);
          setReachable(true);
          while (!ended && !waiting.signal.aborted && (await waitForChange(loaded.version, waiting.signal)).version === loaded.version);
        } catch (error) {
          if (ended) return;
          if (error instanceof ApiError && error.code === "not_paired") return setPaired(false);
          if (waiting.signal.aborted) continue;
          setReachable(false);
          await pause();
        }
      }
    })();
    return () => {
      ended = true;
      document.removeEventListener("visibilitychange", onVisible);
      reload.current();
    };
  }, [paired]);

  if (!paired) return <Pairing onPaired={() => setPaired(true)} />;
  const message = !story
    ? t(reachable ? "tablet.loading" : "tablet.unreachable")
    : !story.story ? t("tablet.noStory")
      : story.needs_migration ? t("tablet.needsMigration") : null;
  if (!story?.story || message) return <p className="p-8 text-center text-ink-secondary" role="status">{message}</p>;
  return (
    <Reader
      key={story.story}
      story={story}
      reachable={reachable}
      onSaved={(scene, text) => {
        // Shown at once; the reload brings whatever else has changed.
        if (text) setStory((s) => s && { ...s, scenes: s.scenes.map((x) => (x.id === scene ? { ...x, ...text } : x)) });
        reload.current();
      }}
      onRemarks={(scene, remarks) => setStory((s) => s && { ...s, scenes: s.scenes.map((x) => (x.id === scene ? { ...x, remarks } : x)) })}
      onUnpaired={() => setPaired(false)}
    />
  );
}

function Pairing({ onPaired }: { onPaired: () => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await pair(code);
      onPaired();
    } catch (e) {
      const known = e instanceof ApiError && ["wrong_code", "no_code", "unreachable"].includes(e.code);
      setError(t(`tablet.pairing.${known ? (e as ApiError).code : "failed"}`));
      setCode("");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-sm px-6 pt-[18vh] text-center text-ink">
      <img src="/favicon.svg" alt="" className="w-14 h-14 mx-auto" />
      <h1 className="mt-4 text-xl font-semibold">{t("tablet.pairing.title")}</h1>
      <p className="mt-2 text-sm text-ink-secondary">{t("tablet.pairing.help")}</p>
      <input
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        aria-label={t("tablet.pairing.code")}
        placeholder="000000"
        className="mt-6 w-full rounded border border-line-strong bg-surface-0 px-3 py-3 text-center text-3xl tracking-[0.3em] text-ink placeholder:text-ink-faint focus:outline-none focus:border-ink-muted"
      />
      {error && <p role="alert" className="mt-3 text-sm text-negative-text">{error}</p>}
      <button
        disabled={code.length !== 6 || busy}
        className="mt-4 w-full rounded bg-ink py-3 text-sm font-medium text-surface-0 disabled:opacity-40"
      >
        {t("tablet.pairing.submit")}
      </button>
    </form>
  );
}
