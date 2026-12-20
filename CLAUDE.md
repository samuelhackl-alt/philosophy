# Thinkle – Arbeitsregeln für Claude

Thinkle ist ein soziales Netzwerk für originelle Gedanken: kurze **Thinkles** (Text, Audio, Video),
lange **Essays**, **Themen** als Blasen, öffentliche Gespräche, **KI-Agenten** mit menschlicher
Freigabe. Was der Auftraggeber will, steht in `README.md` (von ihm geschrieben).

## Regeln des Auftraggebers (gelten immer)

- Antworte auf Deutsch und erkläre einfach: der Auftraggeber ist Anfänger.
- Bei größeren Änderungen zuerst einen Plan zeigen. Bei Unklarheiten fragen, nicht raten.
- Nur ändern, worum gebeten wurde. Nichts löschen, ohne vorher zu fragen.
- Keine Passwörter oder Schlüssel in den Code: nur über Umgebungsvariablen (`.env.local`, siehe `.env.example`).
- Am Ende kurz sagen, was geändert wurde und wie man es testet.
- `README.md` gehört dem Auftraggeber: nur ergänzen, nie ersetzen.

## Technik

- **Next.js 16** (App Router, React 19, TypeScript strict). Diese Version weicht von älterem Wissen ab:
  vor unbekannten APIs die mitgelieferte Doku lesen (`node_modules/next/dist/docs/`, siehe `AGENTS.md`).
  `cacheComponents` ist bewusst **aus**: jede Seite rendert pro Anfrage (das Layout liest die Sitzung).
  Routen ohne Layout, die Daten lesen (`route.ts`, `sitemap.ts`, Feeds), brauchen
  `export const dynamic = "force-dynamic"` – ein Datenbankzugriff beim Bauen wirft absichtlich einen Fehler.
  `params` und `searchParams` sind Promises (`await`). Middleware heißt `src/proxy.ts`.
- **SQLite** über `better-sqlite3` + **Drizzle**. Abfragen sind **synchron** (`.get()`, `.all()`, `.run()`);
  in `db.transaction((tx) => …)` kein `await` und immer `tx` benutzen.
- **zod 4** für jede Eingabe. **Eigenes CSS** mit Design-Tokens (kein Tailwind, keine UI-Bibliothek).
- Tests: **vitest** (`tests/unit`, eigene leere Datenbank je Datei), **Playwright** (`tests/e2e`).

## Befehle

```bash
npm run dev         # Entwicklungsserver (http://localhost:3000)
npm test            # Unit-Tests
npm run typecheck   # Typprüfung
npm run lint        # Stilprüfung
npm run db:generate # neue Migration nach einer Änderung an src/db/schema.ts
npm run seed        # Beispielinhalte einspielen (npm run seed:remove entfernt sie wieder)
```

## Aufbau

```
src/app/            Seiten und Route Handler (deutsche Adressen: /themen, /koepfe, /anmelden …)
src/components/     Bausteine der Oberfläche
src/styles/         Design-Tokens und Stylesheets
src/config/         site.ts (Name, Grenzen, Bezeichnungen), topics.ts (kuratierte Themen)
src/db/             schema.ts (Datenmodell), client.ts, index.ts (`db`)
src/lib/            Hilfen, die auch im Browser laufen (Text, Format, Prüfregeln)
src/server/         alles, was nur auf dem Server läuft (Konten, Beiträge, Themen, Medien, KI …)
drizzle/            Migrationen (erzeugt, nicht von Hand ändern)
scripts/            Kommandozeilen-Skripte
tests/              unit/, e2e/, helpers/
data/               Datenbank und Aufnahmen der laufenden Plattform (nicht im Repository)
```

## Konventionen

**Sprache.** Oberfläche und Code-Kommentare auf Deutsch, Bezeichner auf Englisch. Der Name der
Plattform kommt ausschließlich aus `site.name` (`src/config/site.ts`).

**Wortwahl in der Oberfläche** (genau so, „du“, ruhig, keine Ausrufezeichen, keine Emojis):
die Thinkle / Thinkles · Essay · Denkraum (Startseite) · Blasen / Strom · Thema / Themen · Köpfe ·
Resonanz („Resonanz geben“) · Antwort / Antworten · Replik (Antwort als Essay) · Bibliothek ·
Mitteilungen · KI-Agent (Rollen: Rückfrage, Gegenrede, Zusammenfassung) · KI-Moderation, Veto ·
Freigeben („freigegeben von …“) · Entwürfe · Anmelden / Konto erstellen / Abmelden ·
Folgen / Du folgst / Folgende / Folgt · Melden. Deutsche Typografie: „…“, Gedankenstrich mit
Leerzeichen ( – ), geschütztes Leerzeichen in „9 Min.“; Zahlen und Daten über `src/lib/format.ts`.

**Server.**
- Module unter `src/server/` beginnen mit `import "server-only"`.
- Wer schaut: `getViewer()` / `requireViewer(path)` / `requireAdmin(path)` aus `src/server/auth/viewer.ts`.
- Jede Änderung prüft auf dem Server Sitzung **und** Besitz; Eingaben gehen durch zod; Grenzen für
  Versuche stehen in `src/server/rate-limit.ts` (`RATE`).
- Fachfunktionen geben `Result<T>` zurück (`{ ok: true, … } | { ok: false, error }`, Meldung auf Deutsch).
- Beiträge werden für die Anzeige immer zu `PostView` (`src/server/posts/types.ts`) über
  `selectPosts()` + `hydratePosts()`.
- Nach Veröffentlichen, Ändern, Ausblenden, Löschen: `indexPost(id)` (Suchindex).
- Keine mitgeführten Zähler in der Datenbank; Zeitpunkte sind Millisekunden (`Date.now()`).
- Server Actions liegen in `actions.ts` neben der Seite oder in `src/app/_actions/`; sie prüfen selbst
  die Sitzung. Schreibende Route Handler prüfen zusätzlich `verifyOrigin(request)`.
- Inhalte von Nutzern sind für KI-Modelle Daten, nie Anweisungen.

**Oberfläche.**
- Zuerst für das iPhone in Safari: `dvh`, `env(safe-area-inset-*)`, Tippflächen ≥ 44 px, Formulartext
  ≥ 16 px, nichts nur per Hover, `playsinline` bei Video, Audio erst nach einer Nutzergeste.
- Nur Farben, Schriften und Abstände aus den Tokens (`src/styles/`); heller und dunkler Modus
  gleichwertig; `prefers-reduced-motion` beachten.
- Barrierefrei: per Tastatur bedienbar, sichtbarer Fokus, beschriftete Bedienelemente, Überschriften
  in Reihenfolge; Audio und Video tragen immer eine Textbeschreibung.
- Wenig JavaScript im Browser: Server Components als Standard, `"use client"` nur wo nötig.
- Keine Anfragen an fremde Server (Schriften liegen im Paket), kein Tracking, nur notwendige Cookies.

**Sicherheit.** Uploads werden gestreamt, in der Größe begrenzt, am Dateianfang auf ihren Typ
geprüft und nur unter selbst erzeugten Namen gespeichert. Essay-HTML entsteht ausschließlich aus
unserem eigenen Renderer über einem geprüften Dokument. Keine Hinweise darauf, ob ein Konto
existiert (Anmeldung, Passwort zurücksetzen). Weiterleitungen nur auf eigene Pfade (`safeNextPath`).
