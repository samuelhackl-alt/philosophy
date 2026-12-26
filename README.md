# philosophy
philosophy network
# Projekt
[ein soziales Netzwerk oder blogging Plattform wie X aber gezielt für originelle Gedanken, er sollte ein Prestige-Platz für die Denker des 21 Jhdt sein, man soll über alle sensorischen Kanäle beitreten können also über audio, video, text und sich mit den richtigen menschen über philosophische und wissenschaftliche oder politische Ideen und vor allem über die Zukunft und die Menschheit unterhalten]

## Über mich
- Ich bin [Anfänger], erkläre mir Dinge einfach
- Antworte auf Deutsch

## Technik
- [z. B. Next.js, Supabase. Oder: noch offen, schlag mir etwas Einfaches vor]

## So arbeiten wir
- Bei größeren Änderungen zuerst einen Plan zeigen
- Bei Unklarheiten fragen, nicht raten
- Nur ändern, worum ich gebeten habe
- Am Ende kurz sagen, was geändert wurde und wie ich es teste

## Nicht tun
- Keine Passwörter oder Schlüssel in den Code schreiben
- Nichts löschen, ohne vorher zu fragen

---

# Thinkle – die Plattform und wie du sie benutzt

> Ab hier hat Claude ergänzt. Alles oberhalb der Linie ist dein Text und unverändert.

**Thinkle** ist dein soziales Netzwerk für originelle Gedanken: kurze **Thinkles** als Text, Audio
oder Video, lange **Essays**, **Themen** als Blasen, öffentliche Gespräche und **KI-Agenten**, die
nur mit menschlicher Freigabe mitreden. Der Name steht an genau einer Stelle
(`src/config/site.ts`) und lässt sich dort ändern.

## Was die Plattform kann

- **Denkraum** (Startseite): Gedanken schweben als Blasen oder laufen als Strom – „Für dich“, „Neu“, „Resonanz“.
- **Thinkle erstellen**: Text, Audioaufnahme (bis 3 Min.) oder Videoaufnahme (bis 2 Min.) direkt im Browser, mit bis zu drei Themen.
- **Gespräche**: öffentlich antworten (Text, Audio, Video) oder mit einem ganzen Essay (einer **Replik**); **Resonanz** geben; in der **Bibliothek** sammeln.
- **Essays**: Editor mit automatischem Speichern, Fußnoten, Inhaltsverzeichnis, Lesezeit.
- **Themen** und **Köpfe**: Themen und Menschen folgen, Profile, Vorschläge.
- **Konten**: Konto erstellen, anmelden, Passwort zurücksetzen, Geräte abmelden, Konto löschen.
- **Mitteilungen**, **Suche** (auch über Cmd+K) und eine Anzeige, wie viele gerade online sind.
- **KI-Agenten** (Rückfrage, Gegenrede, Zusammenfassung): Ein Mensch ruft sie, liest den Entwurf und gibt ihn frei – erst dann erscheint er, immer gekennzeichnet.
- **Moderation** unter `/admin`: Meldungen, Ausblenden, Sperren; die KI-Moderation kann ein Veto nur vorschlagen, ein Mensch entscheidet.
- **Texte**: Über, KI, Richtlinien, Impressum und Datenschutz (die beiden letzten sind Vorlagen).
- Heller und dunkler Modus, zuerst für iPhone und Mac gebaut, per Tastatur bedienbar.

## Auf deinem Mac ausprobieren

Das geht ohne Server und ohne Konto bei einem Anbieter. Alles läuft nur auf deinem Mac.

**1. Einmal einrichten**

- **Node.js** installieren: https://nodejs.org – die Version „LTS“ nehmen (22 oder neuer).
- Für Audio und Video das Programm **ffmpeg**. Ohne ffmpeg läuft alles außer Aufnahmen; die
  Plattform sagt dann „Aufnahmen sind auf diesem Server noch nicht eingerichtet.“ Am einfachsten
  installierst du es mit Homebrew (https://brew.sh):

```bash
brew install ffmpeg
```

**2. Das Projekt holen**

Auf GitHub oben links den Zweig (Branch) `claude/funny-bell-34rrtv` wählen – das ist nötig, solange
die Plattform noch nicht im Hauptzweig `main` liegt. Dann den grünen Knopf „Code“ → „Download ZIP“
drücken und die Datei entpacken.

**3. Starten**

Das Programm „Terminal“ öffnen, `cd ` tippen (mit Leerzeichen), den entpackten Ordner ins Fenster
ziehen und Eingabe drücken. Dann einmal die Bausteine holen (dauert ein paar Minuten):

```bash
npm install
```

Und starten:

```bash
npm run dev
```

Jetzt im Browser http://localhost:3000 öffnen. Beim ersten Start legt die Plattform ihre Datenbank
selbst im Ordner `data/` an. Es muss nichts ausgefüllt werden. Beenden: im Terminal `Ctrl` + `C`.

**Beispielinhalte** (erfundene Profile mit Thinkles und Essays, damit es nicht leer aussieht) – in
einem zweiten Terminal-Fenster im selben Ordner:

```bash
npm run seed
```

Wieder entfernen:

```bash
npm run seed:remove
```

**Ein Konto erstellen:** auf „Konto erstellen“ gehen. Beim Ausprobieren wird keine echte E-Mail
verschickt; der Link zum Bestätigen steht stattdessen direkt auf der Seite und im Terminal.

**Moderationsrechte bekommen:** Die Einstellungen stehen in einer Datei namens `.env.local`, die du
einmal aus der Vorlage anlegst. Der Finder zeigt Dateien, deren Name mit einem Punkt beginnt, nicht
an – deshalb im Terminal, im Projektordner:

```bash
cp .env.example .env.local
```

```bash
open -e .env.local
```

Der zweite Befehl öffnet die Datei in TextEdit. Trage deine E-Mail-Adresse bei `ADMIN_EMAILS=` ein,
speichere und starte neu (im Terminal `Ctrl` + `C`, dann wieder `npm run dev`). Erstelle danach mit
genau dieser Adresse ein Konto und bestätige sie über den Link. Die Moderation findest du dann
unter http://localhost:3000/admin.

**KI-Agenten ausprobieren:** in `.env.local` bei `AI_PROVIDER=` das Wort `mock` eintragen (also
`AI_PROVIDER=mock`: feste Beispielantworten, kostet nichts) und neu starten. Für echte Antworten
trägst du stattdessen deinen Schlüssel bei `ANTHROPIC_API_KEY=` ein. Ohne beides bleibt alles rund
um KI ausgeblendet.

**Sicherung auf dem Mac:** `npm run backup` legt eine Kopie von Datenbank und Aufnahmen in den
Ordner `backups/`.

> Schlüssel und Passwörter gehören nur in `.env.local` (auf dem Server: `.env`). Diese Dateien
> werden nie ins Repository übernommen. Auf deinem Mac bitte immer `.env.local` benutzen, nicht
> `.env`: Ein dort eingetragener E-Mail-Versand würde schon beim Ausprobieren echte E-Mails verschicken.

## Prüfen, ob alles funktioniert

Es gibt zwei Arten von automatischen Tests. Die erste prüft die Logik (unter einer Minute):

```bash
npm test
```

Die zweite klickt die Plattform in einem Test-Browser durch, einmal in iPhone-Größe und einmal als
Mac (einige Minuten). Dafür braucht es einmalig den Test-Browser:

```bash
npx playwright install chromium
```

```bash
npm run test:e2e
```

Diese Tests starten ihre eigene, leere Plattform; deine Inhalte unter `data/` bleiben unberührt.
Es zählt die letzte Zeile der Ausgabe, zum Beispiel „146 passed“. Zwischendurch erscheinen einige
Zeilen mit „Error: aborted“ oder „Failed to find Server Action“. Das sind keine Fehler der Plattform,
sondern abgebrochene Anfragen, wenn ein Test eine Seite schließt, und ein Test, der absichtlich eine
veraltete Seite nachspielt.

## Online stellen

Damit andere die Plattform erreichen, braucht sie einen Server, der immer läuft, und eine eigene
Adresse (Domain). Der Weg hier: ein eigener kleiner Linux-Server mit **Docker**. Docker baut aus dem
Projekt ein fertiges Paket, in dem alles Nötige schon steckt (auch ffmpeg für Audio und Video). Ein
zweites Programm im Paket, **Caddy**, besorgt das HTTPS-Zertifikat und erneuert es von selbst.

> **Ehrlich gesagt:** Die Docker-Befehle in diesem Abschnitt konnte ich nicht ausführen – in meiner
> Arbeitsumgebung gibt es kein Docker. Geprüft habe ich das fertige Paket ohne Docker, die Sicherung
> und das Wiederherstellen mit diesem Paket und die HTTPS-Einstellungen mit einem echten Caddy davor.
> Wenn beim ersten Start etwas hakt, schick mir einfach die Ausgabe.

### Was du dafür brauchst

1. **Einen Server** mit Linux (zum Beispiel Ubuntu) bei einem Anbieter deiner Wahl, mit mindestens
   2 GB Arbeitsspeicher (das Bauen des Pakets braucht etwa 1 GB). Du bekommst eine IP-Adresse und
   einen Zugang über das Terminal (`ssh`).
2. **Eine Domain**, zum Beispiel `thinkle.example`. Beim Anbieter der Domain legst du einen
   „A-Eintrag“ an, der auf die IP-Adresse des Servers zeigt. Ohne ihn gibt es kein HTTPS-Zertifikat.
3. **Docker** auf dem Server, mit dem Zusatz „Compose“. Die Anleitung steht unter
   https://docs.docker.com/engine/install/ – danach zeigt `docker compose version` eine Versionsnummer.
4. **Offene Ports 80 und 443** (bei manchen Anbietern stellt man das unter „Firewall“ ein).
5. **Einen E-Mail-Versand:** die Zugangsdaten („SMTP“) eines E-Mail-Anbieters. Ohne ihn können
   Mitglieder ihre Adresse nicht bestätigen und ihr Passwort nicht zurücksetzen.

### Erster Start

Alles Folgende tippst du auf dem Server ein.

**1. Das Projekt holen**

```bash
git clone -b claude/funny-bell-34rrtv https://github.com/samuelhackl-alt/philosophy.git thinkle
```

```bash
cd thinkle
```

Der Teil `-b claude/funny-bell-34rrtv` ist nur nötig, solange die Plattform noch nicht im Hauptzweig
(`main`) des Repositorys liegt.

**2. Die Einstellungen eintragen**

```bash
cp .env.example .env
```

```bash
nano .env
```

Fülle in der Datei die Abschnitte 1 bis 4 aus (in `nano` speichern: `Strg` + `O`, dann Eingabe;
schließen: `Strg` + `X`):

- `DOMAIN=` – nur der Name, ohne `https://` und ohne Schrägstrich, zum Beispiel `thinkle.example`
- `ADMIN_EMAILS=` – deine E-Mail-Adresse; sie bekommt die Moderationsrechte
- `SMTP_URL=` und `MAIL_FROM=` – der E-Mail-Versand (wie Sonderzeichen im Passwort geschrieben
  werden, steht in der Datei)
- `LEGAL_NAME=`, `LEGAL_ADDRESS=`, `LEGAL_EMAIL=` – deine Angaben für Impressum und Datenschutzerklärung
- nur wenn die KI-Agenten laufen sollen: `ANTHROPIC_API_KEY=` (kostet Geld, sobald er eingetragen ist)

`APP_ORIGIN` und der Abschnitt 6 bleiben leer. Geschrieben wird immer `NAME=Wert`, ohne Leerzeichen
und ohne Anführungszeichen. Die Datei `.env` wird nie ins Repository übernommen.

**3. Starten**

```bash
docker compose up -d --build
```

Das baut das Paket (einige Minuten) und startet zwei Dienste: `thinkle` (die Plattform) und `caddy`
(HTTPS). Ob beide laufen, zeigt:

```bash
docker compose ps
```

Nach etwa einer halben Minute steht bei `thinkle` „healthy“. Jetzt ist die Plattform unter
`https://` + deiner Domain erreichbar.

**4. Dein Konto mit Moderationsrechten**

Erstelle auf der Plattform ein Konto mit genau der Adresse aus `ADMIN_EMAILS` und öffne den Link aus
der Bestätigungs-E-Mail, während du angemeldet bist (er gilt drei Tage). Danach findest du die
Moderation unter `/admin`. Oben auf dieser Seite steht auch, was an der Einrichtung noch fehlt.

Ist der E-Mail-Versand noch nicht eingetragen (`SMTP_URL` leer), steht die Nachricht für Adressen aus
`ADMIN_EMAILS` samt Link im Protokoll – so kommst du trotzdem hinein:

```bash
docker compose logs thinkle
```

**Beispielinhalte** spielst du auf dem Server unter `/admin` im Bereich „Betrieb“ ein („Beispielinhalte
einspielen“) und entfernst sie dort wieder. Echte Konten und Beiträge bleiben dabei unberührt.
(`npm run seed` gibt es nur auf dem eigenen Rechner.)

### Im Betrieb

Alle Befehle laufen auf dem Server im Ordner `thinkle`.

**Das Protokoll ansehen** (was der Server meldet):

```bash
docker compose logs --tail 100 thinkle
```

Laufend mitlesen geht mit `docker compose logs -f thinkle` (Ende mit `Strg` + `C`). Probleme mit dem
Zertifikat oder der Domain stehen unter `docker compose logs caddy`.

**Eine Einstellung ändern:** die Datei `.env` bearbeiten, dann:

```bash
docker compose up -d
```

**Sicherung** – geht, während die Plattform läuft:

```bash
docker compose exec -T thinkle node scripts/backup.mjs --tar > thinkle-sicherung-$(date +%F).tar
```

Am Ende muss „Sicherung fertig: …“ stehen. Die Datei enthält alles: Konten, Beiträge und Aufnahmen.
Kopiere sie regelmäßig vom Server herunter und bewahre sie sicher auf. Eine bloße Kopie der
Datenbankdatei ist keine Sicherung – das zuletzt Geschriebene würde darin fehlen.

**Wiederherstellen** aus einer Sicherung (den eigenen Dateinamen einsetzen):

```bash
docker compose stop thinkle
```

```bash
docker compose run --rm -T thinkle node scripts/backup.mjs --restore-tar < thinkle-sicherung-2026-12-26.tar
```

```bash
docker compose up -d
```

Die Sicherung wird geprüft, bevor etwas angefasst wird. Der bisherige Stand wird dabei nicht
gelöscht, sondern beiseitegelegt (Ordner `vor-wiederherstellung-…`; der genaue Name steht in der
Ausgabe).

**Auf eine neue Version aktualisieren:** zuerst eine Sicherung machen, dann:

```bash
git pull
```

```bash
docker compose up -d --build
```

Die Datenbank passt sich beim Start selbst an; Inhalte und Aufnahmen bleiben.

**Anhalten und wieder starten:** `docker compose stop` hält beide Dienste an, `docker compose up -d`
startet sie wieder.

> **Niemals** `docker compose down -v` oder `docker volume rm …` ausführen: Das löscht Datenbank und
> Aufnahmen endgültig.

**Gut zu wissen**

- Fehlt `DOMAIN` in `.env`, bricht jeder `docker compose`-Befehl mit dem Hinweis „Bitte DOMAIN in der
  Datei .env eintragen“ ab – so läuft die Plattform nie ohne ihre Adresse.
- Die Plattform darf nur über Caddy erreichbar sein. Trage in `compose.yaml` beim Dienst `thinkle`
  nie `ports:` ein, sonst ließen sich die Grenzen für Anmeldeversuche umgehen.
- Browser merken sich ein Jahr lang, dass deine Domain nur über HTTPS erreichbar ist. Das ist gewollt
  und sicherer, lässt sich aber nicht kurzfristig zurücknehmen.
- Umzug auf einen anderen Server: dort wie beim ersten Start vorgehen (mit derselben `.env`), dann
  die Sicherungsdatei hinüberkopieren und wie oben wiederherstellen.
- Ein anderer Aufbau (ein eigener Proxy statt Caddy, ein CDN davor, Betrieb ohne Docker) geht auch,
  braucht aber Sorgfalt: Der Proxy muss den Kopf `X-Forwarded-For` selbst setzen und die öffentliche
  Adresse durchreichen, `APP_ORIGIN` muss genau die öffentliche Adresse sein, und der Server sollte
  mit `KEEP_ALIVE_TIMEOUT=65000` laufen. Sag mir Bescheid, wenn du das brauchst.

## Bevor echte Menschen kommen

### Auf echten Geräten prüfen

Gebaut und geprüft wurde in einem Test-Browser (Chromium), auch in iPhone-Größe. **Safari auf einem
echten iPhone oder Mac konnte hier nicht laufen.** Bitte geh diese Liste einmal selbst durch, sobald
die Plattform online ist – Kamera und Mikrofon funktionieren auf dem iPhone nur über HTTPS (auf dem
Mac geht es auch unter `localhost`).

**iPhone (Safari, angemeldet)**

1. **Konto:** Konto erstellen (Safari darf ein Passwort vorschlagen), E-Mail bestätigen, abmelden, wieder anmelden.
2. **Audio aufnehmen:** „+“ → Audio → „Aufnahme starten“ → Mikrofon erlauben → 10 Sekunden sprechen (die Balken bewegen sich) → stoppen → anhören → teilen.
3. **Abspielen und springen – der wichtigste Punkt:** die Thinkle öffnen, abspielen und auf der Wellenform in die Mitte ziehen. Sie muss dort weiterspielen. Dasselbe mit einem Video.
4. **Video aufnehmen:** „+“ → Video → Kamera einschalten. Das Bild steht aufrecht; „Kamera wechseln“ zeigt die Rückkamera. 15 Sekunden aufnehmen, teilen. Im Strom spielt das Video in der Seite (nicht von selbst im Vollbild), mit Ton.
5. **Datei wählen:** eine Sprachmemo und ein Video aus der Fotomediathek (unter 2 Minuten) – beide werden „Bereit zum Teilen“. Ein Video über 2 Minuten: Die Meldung mit der Länge kommt sofort.
6. **Unterbrechung:** während einer Aufnahme das iPhone sperren oder die App wechseln. Die Aufnahme endet mit einem Hinweis, das bisher Aufgenommene bleibt.
7. **Zurückwischen bei offenem Blatt** (vom linken Rand): Das Blatt schließt sich, die Seite darunter bleibt. Liegt eine Aufnahme im Blatt, kommt erst die Frage „Verwerfen?“.
8. **Funkloch:** Text tippen, Flugmodus an, „Teilen“. Im Blatt steht ein Hinweis, der Text bleibt. Flugmodus aus, noch einmal teilen – es klappt.
9. **Tastatur beim Öffnen:** „+“ antippen. Das Blatt geht auf, der Cursor steht im Textfeld und die Tastatur erscheint von selbst – beim ersten Öffnen und auch bei jedem weiteren.
10. **Tastatur im Gespräch:** In einem Gespräch das Antwortfeld antippen. Die Antwortleiste sitzt direkt über der Tastatur, die Seite zoomt nicht. Ebenso „Teilen“ im Blatt und die Werkzeugleiste im Essay-Editor.
11. **Strom:** zweimal „Mehr laden“, einen Beitrag weit unten öffnen, zurückwischen. Die Liste ist so lang wie zuvor und der Beitrag steht im Bild.
12. **Wischen auf einer Audio-Wellenform:** senkrecht rollt die Seite, waagrecht spult die Aufnahme.
13. **Essay:** unter „Schreiben“ einen Satz tippen, sofort in eine andere App wechseln, nach einer Minute zurück und neu laden. Der Satz ist noch da.
14. **Abmelden** und dann zurückwischen: Es erscheint keine Seite mit privaten Inhalten (Einstellungen, Mitteilungen).
15. **Ränder:** Tab-Leiste und Knöpfe liegen innerhalb der sicheren Ränder (Kamera-Aussparung, Balken unten) – auch im Querformat.
16. **Wärme:** den Denkraum mit den Blasen fünf Minuten offen lassen. Das iPhone sollte nicht spürbar warm werden.
17. **Als Gast** eine Seite fünfmal neu laden: Die Zahl „online“ steigt nicht.

**Mac**

1. **Safari:** Audio und Video aufnehmen, teilen, abspielen, in der Mitte weiterspringen.
2. **Safari, nur Tastatur:** ein Video mit Tab und Eingabe starten; die Leertaste pausiert.
3. **Chrome:** je 30 Sekunden Audio und Video aufnehmen und teilen; beides danach in Safari und am iPhone abspielen.
4. **Volle Fensterbreite:** Der Hinweis im Suchfeld neben „⌘K“ ist ganz lesbar.

Wenn bei Punkt 3 am iPhone nichts abspielt oder das Springen nicht geht: bitte genau das melden – es
ist die eine Stelle, die sich ohne Gerät nicht abschließend klären ließ.

### Recht und Inhalte

- **Impressum und Datenschutz prüfen lassen.** Beide Seiten sind sorgfältige Vorlagen, aber keine
  Rechtsberatung. Deine Angaben trägst du auf dem Server in `.env` ein (`LEGAL_NAME`,
  `LEGAL_ADDRESS`, `LEGAL_EMAIL`).
- **Beispielinhalte** sind erfunden und so gekennzeichnet („Beispielprofil“). Vor dem echten Start
  kannst du sie unter `/admin` im Bereich „Betrieb“ mit „Beispielinhalte entfernen“ löschen.
- **KI kostet Geld,** sobald ein echter Schlüssel eingetragen ist. Eingebaut sind Tagesgrenzen:
  12 Entwürfe je Mitglied, 300 auf der ganzen Plattform, 200 Prüfungen der KI-Moderation.

### Entscheidungen, die bei dir liegen

Diese Punkte habe ich nicht für dich entschieden. Sag einfach, was du möchtest.

1. **Aussehen:** Gebaut ist Entwurf A („Glas“, hell und dunkel). Entwurf B („Nacht“) ist die Alternative.
2. **Registrierung:** Wer sich mit einer schon vergebenen E-Mail-Adresse registriert, bekommt gesagt,
   dass es das Konto schon gibt. Das ist bequem, verrät aber, dass diese Adresse hier angemeldet ist.
   Anmeldung und „Passwort vergessen“ verraten das nicht.
3. **Wie lange was aufbewahrt wird:** Mitteilungen und KI-Entwürfe werden bisher nie von selbst
   gelöscht. Vorschlag: gelesene Mitteilungen nach 180 Tagen, verworfene KI-Entwürfe nach 30 Tagen.
4. **KI-Grenze:** „Neu erzeugen“ zählt nicht gegen die Tagesgrenze (höchstens zweimal je Entwurf).
5. **Zurückgezogene Essays:** Die Moderation kann einen Essay weiter lesen, den sein Verfasser nach
   dem Veröffentlichen zurückgezogen hat. Soll das so bleiben?
6. **Beispielinhalte mit Ton und Bild:** Die Beispiele sind bisher nur Text. Für Audio- und
   Video-Beispiele bräuchte es echte Aufnahmen von dir.
7. **Arbeitsmaterial:** Der Ordner `docs/werkstatt/` (Entwürfe aus dem Bau) kann bleiben oder weg.

## Im Alltag gut zu wissen

**Moderation**

- Die Moderation liegt unter `/admin`: Meldungen, Beiträge, Themen, Konten, Betrieb.
- Moderationsrechte hat ein Konto, wenn seine E-Mail-Adresse in `ADMIN_EMAILS` steht **und** bestätigt
  ist. Rechte entziehen: die Adresse dort entfernen und den Server neu starten.
- Wähle für dein eigenes Konto einen gewöhnlichen Namen. Namen wie „Admin“, „Moderation“ oder der
  Name der Plattform sind für alle gesperrt, damit sich niemand als Plattform ausgeben kann.
- Wird ein Konto gesperrt, verschwinden seine Beiträge aus allen Listen und Zahlen. Nach dem
  Entsperren ist alles wieder da.
- Die KI-Moderation schlägt ein Veto nur vor. Ausgeblendet wird erst, wenn ein Mensch zustimmt.

**E-Mail**

- Ohne eingerichteten Versand können Mitglieder ihre Adresse nicht bestätigen und ihr Passwort nicht
  zurücksetzen. Die Plattform sagt ihnen das offen.
- Nachrichten an Adressen aus `ADMIN_EMAILS` stehen in diesem Fall im Protokoll des Servers. So
  kommst du selbst hinein, bevor der Versand eingerichtet ist.

**Anmeldung**

- Nach 8 falschen Versuchen von einem Gerät ist dieses Gerät für das Konto 15 Minuten gesperrt, nach
  40 falschen Versuchen in einer Stunde das Konto für alle Geräte. Der Weg zurück ist „Passwort
  vergessen“.

**Aufnahmen und Aufräumen**

- Der Server räumt selbst auf, jede Stunde: Aufnahmen, die nie geteilt wurden und älter als
  24 Stunden sind, abgelaufene Anmeldungen und abgelaufene Links. Ein eigener Zeitplan ist nicht nötig.
- Je Konto bleiben höchstens fünf nie geteilte Aufnahmen liegen.

**KI**

- Jeder KI-Beitrag wird von einem Menschen freigegeben und ist gekennzeichnet.
- Grenzen pro Tag: 12 Entwürfe je Mitglied, 300 auf der ganzen Plattform, 200 Prüfungen der
  KI-Moderation. Sie stehen in `src/server/rate-limit.ts` und `src/server/ai/moderation.ts`.

**Nach einem Update**

- Wer gerade schreibt, sieht beim Absenden einmal: „Thinkle wurde gerade aktualisiert. Lade die Seite
  neu – dein Text bleibt bis dahin hier stehen.“ Das ist gewollt; der Text sollte vor dem Neuladen
  kopiert werden.

**Das Protokoll lesen**

- Zeilen mit `[Einrichtung]`: An der Einrichtung fehlt etwas (zum Beispiel der E-Mail-Versand).
  Dasselbe steht oben auf der Seite `/admin`.
- Zeilen mit `[aufräumen]`: Ein Teil des stündlichen Aufräumens ist gescheitert; die anderen Teile
  laufen trotzdem.
- Status `499` bei Aufnahmen: Der Browser hat die Anfrage abgebrochen. Safari tut das beim Abspielen
  ständig; es ist kein Fehler.
- Status `400` bei seltsamen Adressen (zum Beispiel `/t/%ff`): Das sind Suchroboter und Scanner.

## Für die Weiterarbeit

Die technischen Regeln und eine Liste aller Bausteine stehen in `CLAUDE.md`. Im Ordner
`docs/werkstatt/` liegt Arbeitsmaterial aus dem Bau (Entwürfe, Produktbeschreibung); die Plattform
braucht es nicht.
