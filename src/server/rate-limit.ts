import "server-only";

/**
 * Einfache Begrenzung „höchstens N Versuche pro Zeitfenster“. Die Zähler liegen nur im
 * Arbeitsspeicher des Servers: es wird nichts gespeichert (auch keine IP-Adresse), und nach einem
 * Neustart beginnen alle Fenster neu. Das genügt für einen einzelnen Serverprozess.
 */
type Bucket = { count: number; resetAt: number };

const globalStore = globalThis as typeof globalThis & { __thinkleRateLimits?: Map<string, Bucket> };
const buckets = (globalStore.__thinkleRateLimits ??= new Map<string, Bucket>());

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

function sweep(now: number) {
  if (buckets.size < 5000) return;
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
}

/** Zählt einen Versuch und sagt, ob er noch erlaubt ist. */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  sweep(now);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true };
  }
  if (bucket.count >= limit) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { ok: true };
}

/** Setzt einen Zähler zurück, z. B. nach einer erfolgreichen Anmeldung. */
export function clearRateLimit(key: string) {
  buckets.delete(key);
}

/**
 * Nimmt einen gezählten Versuch zurück – für Zähler, die nur Fehlversuche festhalten sollen.
 * Gezählt wird trotzdem vor der Prüfung: so umgehen viele gleichzeitige Anfragen die Grenze nicht.
 */
export function refundRateLimit(key: string) {
  const bucket = buckets.get(key);
  if (bucket && bucket.count > 0) bucket.count -= 1;
}

export function resetAllRateLimits() {
  buckets.clear();
}

/** „in 3 Minuten“ / „in 40 Sekunden“ / „in einer Sekunde“ für Fehlermeldungen. */
export function retryText(seconds: number): string {
  if (seconds <= 1) return "in einer Sekunde";
  if (seconds < 90) return `in ${seconds} Sekunden`;
  return `in ${Math.ceil(seconds / 60)} Minuten`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Die Grenzen an einer Stelle, damit sie zusammen überblickt und angepasst werden können. */
export const RATE = {
  /** Anmeldeversuche je Gerät, über alle Konten hinweg. */
  loginPerClient: { limit: 20, windowMs: 15 * MINUTE },
  /** Fehlversuche für ein Konto von einem Gerät: danach ist nur dieses Gerät gesperrt. */
  loginPerAccountAndClient: { limit: 8, windowMs: 15 * MINUTE },
  /** Fehlversuche für ein Konto von allen Geräten zusammen (gegen verteiltes Raten). */
  loginPerAccount: { limit: 40, windowMs: HOUR },
  registerPerClient: { limit: 5, windowMs: HOUR },
  passwordResetPerClient: { limit: 5, windowMs: HOUR },
  passwordResetPerAccount: { limit: 3, windowMs: HOUR },
  verifyMailPerAccount: { limit: 3, windowMs: HOUR },
  postPerUser: { limit: 30, windowMs: 10 * MINUTE },
  /** Der Essay-Editor speichert alle paar Sekunden von selbst. */
  essaySavePerUser: { limit: 400, windowMs: 10 * MINUTE },
  uploadPerUser: { limit: 20, windowMs: 10 * MINUTE },
  reportPerUser: { limit: 10, windowMs: HOUR },
  followPerUser: { limit: 120, windowMs: 10 * MINUTE },
  /** Profil speichern: Ein neuer Anzeigename trägt jeden Beitrag des Mitglieds neu in den Suchindex ein. */
  profilePerUser: { limit: 20, windowMs: 10 * MINUTE },
  reactionPerUser: { limit: 240, windowMs: 10 * MINUTE },
  searchPerClient: { limit: 120, windowMs: MINUTE },
  usernameCheckPerClient: { limit: 60, windowMs: MINUTE },
  /**
   * KI-Agenten: Anfragen eines Mitglieds, die ein Modell aufrufen können – neue Entwürfe und
   * „Neu erzeugen“ zusammen. Die zweite Linie neben den Grenzen pro Tag (die im Verbrauchsbuch
   * `ai_usage` gezählt werden und einen Neustart überstehen).
   */
  agentRequestPerUser: { limit: 10, windowMs: 10 * MINUTE },
  /** Neue Entwürfe je Mitglied in 24 Stunden. */
  agentPerUserPerDay: 12,
  /** Neue Entwürfe aller Mitglieder zusammen in 24 Stunden. */
  agentGlobalPerDay: 300,
  /** So oft lässt sich ein Entwurf neu erzeugen. */
  agentRegenerations: 2,
} as const;
