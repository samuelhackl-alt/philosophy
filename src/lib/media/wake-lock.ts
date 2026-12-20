/**
 * Hält den Bildschirm während einer Aufnahme wach. Ein iPhone sperrt sich sonst nach kurzer Zeit
 * ohne Berührung, hält die Seite an und schneidet die Aufnahme ab. Gibt es die Funktion nicht
 * (ältere Browser) oder verweigert das Gerät sie (Stromsparmodus), läuft die Aufnahme trotzdem.
 */
export type WakeLockHandle = { release(): void };

export async function keepScreenAwake(): Promise<WakeLockHandle> {
  let sentinel: WakeLockSentinel | null = null;
  let released = false;

  const acquire = async () => {
    if (released || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    try {
      sentinel = await navigator.wakeLock.request("screen");
    } catch {
      sentinel = null;
    }
  };

  // Der Browser gibt die Sperre frei, sobald die Seite verdeckt ist: beim Zurückkommen neu holen.
  const onVisibility = () => {
    if (document.visibilityState === "visible") void acquire();
  };

  await acquire();
  document.addEventListener("visibilitychange", onVisibility);

  return {
    release() {
      released = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel?.release().catch(() => {});
      sentinel = null;
    },
  };
}
