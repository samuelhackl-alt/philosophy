import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Page, SideBlock } from "@/components/shell/page";
import { HereCount, OnlineCount } from "@/components/shell/presence";
import { SearchForm } from "@/components/shell/search-form";
import { ThemeSwitch, ThemeToggle } from "@/components/shell/theme";
import { Avatar, type AvatarSize } from "@/components/ui/avatar";
import { Badge, DemoBadge, KiBadge } from "@/components/ui/badge";
import { Button, IconButton, IconLink, LinkButton } from "@/components/ui/button";
import { vars } from "@/components/ui/cx";
import { EmptyState } from "@/components/ui/empty-state";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/field";
import { Icon, iconNames } from "@/components/ui/icon";
import { LoadMore } from "@/components/ui/load-more";
import { LoginPrompt } from "@/components/ui/login-prompt";
import { FormMessage, Notice } from "@/components/ui/notice";
import { RelativeTime } from "@/components/ui/relative-time";
import { Skeleton, StreamSkeleton } from "@/components/ui/skeleton";
import { LoginPromptDemo, MenuDemo, OverlayDemo, PlayerDemo, ToastDemo, ToggleDemo } from "@/components/ui/stilprobe-demos";
import { SubmitButton } from "@/components/ui/submit-button";
import { Tabs } from "@/components/ui/tabs";
import { TopicChip, TopicDot, TopicList, TopicMark, type TopicLike } from "@/components/ui/topic";
import { site } from "@/config/site";
import { formatNumber } from "@/lib/format";

/** Im Betrieb gibt es diese Adresse nicht: dann trägt sie auch den Titel der Seite „Nicht gefunden“. */
export function generateMetadata(): Metadata {
  if (process.env.NODE_ENV === "production") return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  return { title: "Stilprobe", robots: { index: false } };
}

const sections = [
  ["farben", "Farben"],
  ["schrift", "Schrift"],
  ["glas", "Glas"],
  ["icons", "Icons"],
  ["knoepfe", "Knöpfe"],
  ["formulare", "Formulare"],
  ["koepfe", "Köpfe und Themen"],
  ["reiter", "Reiter und Kennzeichen"],
  ["fenster", "Menü, Dialog, Blatt, Meldungen"],
  ["zustaende", "Leere und ladende Zustände"],
  ["beitraege", "Beiträge"],
  ["text", "Textseiten und Tabellen"],
  ["darstellung", "Hell und dunkel"],
  ["rahmen", "Rahmen der Seite"],
] as const;

const colors: Array<[token: string, role: string]> = [
  ["--space", "die Luft: Hintergrund"],
  ["--space-2", "Mulden, Maschinenflächen"],
  ["--surface", "Leisten, Blätter, Felder"],
  ["--ink", "Text"],
  ["--ink-2", "zweitrangiger Text"],
  ["--ink-3", "Meta"],
  ["--line", "Haarlinien"],
  ["--line-2", "Umrisse"],
  ["--field-line", "Rand von Feldern"],
  ["--accent", "der nächste Schritt"],
  ["--accent-soft", "gewählt, leise"],
  ["--live", "live"],
  ["--danger", "Fehler, Unwiderrufliches"],
  ["--danger-soft", "Fehlerfläche"],
];

const thoughtSizes: Array<[token: string, use: string]> = [
  ["--th-4xl", "Essay-Titel am Mac"],
  ["--th-3xl", "Essay-Titel am iPhone"],
  ["--th-2xl", "Seitentitel am Mac"],
  ["--th-xl", "Seitentitel am iPhone"],
  ["--th-l", "Abschnitt, Thinkle groß"],
  ["--th-m", "eine Thinkle im Strom"],
  ["--th-s", "Antwort, Zitat"],
];

const uiSizes: Array<[token: string, use: string]> = [
  ["--t-xl", "hervorgehobene Zahl"],
  ["--t-l", "Formulartext (nie kleiner)"],
  ["--t-m", "Grundgröße"],
  ["--t-s", "Beschriftungen, kleine Knöpfe"],
  ["--t-xs", "Meta, Hinweise, Kennzeichen, Tab-Leiste (kleiner wird nichts gesetzt)"],
];

/* Themen der Stilprobe: feste Beispiele, unabhängig von der Datenbank */
const topics: TopicLike[] = [
  { slug: "technik-ki", name: "Technik & KI", hue: 215 },
  { slug: "erkenntnis", name: "Erkenntnis", hue: 55 },
  { slug: "ethik", name: "Ethik", hue: 150 },
  { slug: "zeit", name: "Zeit", hue: 35 },
  { slug: "bewusstsein", name: "Bewusstsein", hue: 285 },
  { slug: "politik", name: "Politik", hue: 335 },
];

const people = ["Helene Brandt", "Tariq Weiss", "Ada Sommerfeld", "Jonas Okafor", "Mira Varga", "Li Wei"];
const avatarSizes: AvatarSize[] = [20, 28, 32, 40, 44, 72, 104];

/* Zeitpunkte für die Beispiele: „vor 12 Min.“, „gestern“, ein Datum */
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
function ago(milliseconds: number): number {
  return Date.now() - milliseconds;
}

type StilprobeProps = { searchParams: Promise<{ reiter?: string; ansicht?: string; rahmen?: string }> };

export default async function Stilprobe({ searchParams }: StilprobeProps) {
  // Die Stilprobe gehört zur Entwicklung; im Betrieb gibt es diese Adresse nicht.
  if (process.env.NODE_ENV === "production") notFound();

  const params = await searchParams;
  const tab = params.reiter === "essays" || params.reiter === "antworten" ? params.reiter : "thinkles";
  const view = params.ansicht === "strom" ? "strom" : "blasen";
  // ?rahmen=… zeigt dieselbe Seite mit weniger Rahmen oder mit Seitenspalte (Abschnitt „Rahmen der Seite“).
  const frame = params.rahmen === "sub" || params.rahmen === "bare" || params.rahmen === "spalte" ? params.rahmen : "app";

  return (
    <Page
      title="Stilprobe"
      lead={`Alle Bausteine von ${site.name} in jedem Zustand – hell und dunkel, am iPhone und am Mac.`}
      meta={<OnlineCount />}
      tools={<ThemeToggle />}
      width="wide"
      chrome={frame === "sub" || frame === "bare" ? frame : "app"}
      back={frame === "sub" || frame === "bare" ? { href: "/stilprobe#rahmen", label: "Stilprobe" } : undefined}
      backTools={frame === "sub" ? <IconLink icon="teilen" label="Teilen" href="#rahmen" /> : undefined}
      asideLabel="Beispiel einer Seitenspalte"
      aside={
        frame === "spalte" ? (
          <>
            <SideBlock title="Seitenspalte">
              <p className="sp__note">Am Mac steht sie rechts und läuft mit; am iPhone folgt sie unter dem Inhalt (oder davor, oder gar nicht – je nach asideOn).</p>
            </SideBlock>
            <SideBlock title="Themen">
              <div className="chips">
                {topics.map((topic) => (
                  <TopicChip key={topic.slug} topic={topic} href="#rahmen" />
                ))}
              </div>
            </SideBlock>
          </>
        ) : undefined
      }
    >
      <div className="sp">
        <nav className="sp__toc" aria-label="Abschnitte der Stilprobe">
          {sections.map(([id, name]) => (
            <a key={id} className="sitefoot__link" href={`#${id}`}>
              {name}
            </a>
          ))}
        </nav>

        <section className="sp__section" id="farben" aria-labelledby="farben-h">
          <h2 id="farben-h">Farben</h2>
          <p className="sp__note">Jede Farbe hat eine Rolle und zwei gleichwertige Fassungen. Eine Akzentfarbe (Ultramarin) für das, was man als Nächstes tut; ein Signal (Grün) für „live“.</p>
          <div className="sp__swatches">
            {colors.map(([token, role]) => (
              <div key={token} className="sp__swatch" style={vars({ "--c": `var(${token})` })}>
                <code>{token}</code>
                {role}
              </div>
            ))}
          </div>
        </section>

        <section className="sp__section" id="schrift" aria-labelledby="schrift-h">
          <h2 id="schrift-h">Schrift</h2>
          <p className="sp__note">Serife = ein Gedanke. Grotesk = die Oberfläche und jede Zahl. Mono = die Maschine.</p>
          <div className="sp__cols">
            <div className="sp__type">
              {thoughtSizes.map(([token, use]) => (
                <div key={token}>
                  <span>
                    {token} · {use}
                  </span>
                  <p style={{ font: `300 var(${token})/1.12 var(--font-thought)`, letterSpacing: "-0.015em" }}>Wissen fängt dort an</p>
                </div>
              ))}
              <div>
                <span>Inria Serif 300 · 400 · 700 · kursiv</span>
                <p className="thought">
                  <span style={{ fontWeight: 300 }}>Leicht für große Titel, </span>normal für den Gedanken, <b>fett für Betonung</b> und <em>kursiv für das Zitat</em>.
                </p>
              </div>
            </div>
            <div className="sp__type">
              {uiSizes.map(([token, use]) => (
                <div key={token}>
                  <span>
                    {token} · {use}
                  </span>
                  <p style={{ font: `500 var(${token})/1.3 var(--font-ui)` }}>Resonanz geben · 17 Antworten · vor 12 Min.</p>
                </div>
              ))}
              <div>
                <span>Zahlen stehen in der Grotesk, in Tabellen gleich breit (.num)</span>
                <p className="num" style={{ font: "500 var(--t-xl)/1.3 var(--font-ui)" }}>
                  {formatNumber(1248)} · {formatNumber(96)} · 0:48 · 1:42
                </p>
              </div>
              <div>
                <span>--font-machine · der KI-Agent</span>
                <p style={{ font: "400 14px/1.55 var(--font-machine)" }}>Vor wem steht jemand gerade, der allein forscht?</p>
              </div>
            </div>
          </div>
        </section>

        <section className="sp__section" id="glas" aria-labelledby="glas-h">
          <h2 id="glas-h">Glas</h2>
          <p className="sp__note">Glas gehört den Blasen und sonst niemandem. Die Größe einer Blase zeigt die Resonanz, der Farbton das Thema (--h). Ohne backdrop-filter: nur Verläufe und Schatten.</p>
          <div className="sp__block">
            <h3>Größen: .glass--s · .glass · .glass--m · .glass--l</h3>
            <div className="sp__bubbles">
              <span className="sp__bubble glass glass--s" style={vars({ "--d": "36px", "--h": 215 })} />
              <span className="sp__bubble glass glass--s" style={vars({ "--d": "50px", "--h": 215, "--rot": 60 })} />
              <span className="sp__bubble glass" style={vars({ "--d": "88px", "--h": 215, "--rot": 140 })}>
                <span>Zögern</span>
              </span>
              <span className="sp__bubble glass" style={vars({ "--d": "124px", "--h": 215, "--rot": 220 })}>
                <span>Wer fragt, hat schon halb gedacht.</span>
              </span>
              <span className="sp__bubble sp__bubble--text glass glass--m" style={vars({ "--d": "184px", "--h": 215, "--rot": 300 })}>
                <span>Eine Antwort, die nichts kostet, ist noch kein Wissen.</span>
              </span>
              <span className="sp__bubble sp__bubble--l glass glass--l" style={vars({ "--d": "288px", "--h": 215, "--rot": 20 })}>
                <span>Wissen fängt dort an, wo ich für einen Satz geradestehen muss.</span>
              </span>
            </div>
          </div>
          <div className="sp__block">
            <h3>Farbtöne der Themen</h3>
            <div className="sp__bubbles">
              {[0, 35, 55, 95, 150, 185, 215, 250, 285, 335].map((hue, index) => (
                <span key={hue} className="sp__bubble glass" style={vars({ "--d": "96px", "--h": hue, "--rot": index * 47 })}>
                  <span className="num">{hue}</span>
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="sp__section" id="icons" aria-labelledby="icons-h">
          <h2 id="icons-h">Icons</h2>
          <p className="sp__note">24er-Raster, eine Strichstärke, runde Enden. Größen: Standard 24 px, „s“ 18 px, „xs“ 14 px.</p>
          <ul className="sp__icons">
            {iconNames.map((name) => (
              <li key={name}>
                <Icon name={name} />
                <code>{name}</code>
              </li>
            ))}
          </ul>
          <div className="sp__row">
            <Icon name="antwort" />
            <Icon name="antwort" size="s" />
            <Icon name="antwort" size="xs" />
          </div>
        </section>

        <section className="sp__section" id="knoepfe" aria-labelledby="knoepfe-h">
          <h2 id="knoepfe-h">Knöpfe</h2>
          <div className="sp__block">
            <h3>Arten</h3>
            <div className="sp__row">
              <Button variant="primary">Teilen</Button>
              <Button>Entwurf speichern</Button>
              <Button variant="quiet">Abbrechen</Button>
              <Button variant="danger">Löschen</Button>
            </div>
          </div>
          <div className="sp__block">
            <h3>Größen</h3>
            <div className="sp__row">
              <Button variant="primary" size="s">
                Klein
              </Button>
              <Button variant="primary">Normal</Button>
              <Button variant="primary" size="l">
                Groß
              </Button>
              <Button size="s">Klein</Button>
              <Button>Normal</Button>
              <Button size="l">Groß</Button>
            </div>
          </div>
          <div className="sp__block">
            <h3>Mit Icon, als Link, beschäftigt, nicht verfügbar</h3>
            <div className="sp__row">
              <Button variant="primary" icon="plus">
                Neue Thinkle
              </Button>
              <Button iconEnd="weiter">Weiter</Button>
              <LinkButton href="#knoepfe" icon="essay">
                Essay schreiben
              </LinkButton>
              <Button variant="primary" busy>
                Teilen
              </Button>
              <Button busy>Speichern</Button>
              <Button variant="primary" disabled>
                Teilen
              </Button>
              <Button disabled>Speichern</Button>
            </div>
          </div>
          <div className="sp__block">
            <h3>Volle Breite</h3>
            <div className="sp__narrow sp__block">
              <Button variant="primary" size="l" wide>
                Konto erstellen
              </Button>
              <Button wide>Anmelden</Button>
            </div>
          </div>
          <div className="sp__block">
            <h3>Nur Icon (immer beschriftet) und Textlink</h3>
            <div className="sp__row">
              <IconButton icon="teilen" label="Teilen" />
              <IconButton icon="bibliothek" label="In die Bibliothek" pressed={false} />
              <IconButton icon="bibliothek" label="Aus der Bibliothek entfernen" pressed />
              <IconButton icon="mehr" label="Mehr" disabled />
              <IconLink icon="suche" label="Suche" href="#knoepfe" />
              <ThemeToggle />
              <a className="link" href="#knoepfe">
                Ein Link im Text
              </a>
            </div>
          </div>
          <div className="sp__block">
            <h3>Umschalter: Resonanz, Folgen, Bibliothek, Themen, laufende Aktion</h3>
            <ToggleDemo topics={topics} />
          </div>
        </section>

        <section className="sp__section" id="formulare" aria-labelledby="formulare-h">
          <h2 id="formulare-h">Formulare</h2>
          <div className="sp__cols">
            <form className="form sp__narrow" action="/stilprobe" method="get">
              <FormMessage state={{ ok: false, message: "Bitte prüf die markierten Felder." }} />
              <Input label="Name" name="name" defaultValue="Helene Brandt" autoComplete="name" />
              <Input label="E-Mail" name="email" type="email" inputMode="email" autoComplete="email" placeholder="du@beispiel.de" help="Nur für die Anmeldung. Niemand sonst sieht sie." />
              <Input label="Passwort" name="password" type="password" autoComplete="new-password" defaultValue="kurz" error="Das Passwort braucht mindestens 10 Zeichen." />
              <Input label="Webseite" name="website" type="url" optional placeholder="https://" />
              <Input label="Benutzername" name="username" defaultValue="helene" disabled help="Lässt sich später nicht mehr ändern." />
              <Select label="Rolle des KI-Agenten" name="role" defaultValue="rueckfrage">
                <option value="rueckfrage">Rückfrage</option>
                <option value="gegenrede">Gegenrede</option>
                <option value="zusammenfassung">Zusammenfassung</option>
              </Select>
              <Textarea label="Über dich" name="bio" optional rows={3} maxLength={600} defaultValue="Schreibt über Wissen, Zweifel und die Frage, wer für einen Satz geradesteht." />
              <Checkbox name="consent" label="Ich bin mit den Richtlinien einverstanden." help="Sie sind kurz: freundlich bleiben, eigene Gedanken teilen." defaultChecked />
              <Checkbox name="mail" label="Mitteilungen auch per E-Mail" error="Bestätige zuerst deine E-Mail-Adresse." />
              <fieldset>
                <legend className="field__label">Sichtbarkeit</legend>
                <Checkbox type="radio" name="visibility" value="public" label="Öffentlich" defaultChecked />
                <Checkbox type="radio" name="visibility" value="draft" label="Entwurf" />
                <Checkbox type="radio" name="visibility" value="off" label="Nicht verfügbar" disabled />
              </fieldset>
              <div className="form__actions">
                <SubmitButton>Speichern</SubmitButton>
                <LinkButton href="#formulare" variant="quiet">
                  Abbrechen
                </LinkButton>
              </div>
              <p className="form__note">
                Mit dem Speichern gelten die <a href="#formulare">Richtlinien</a>.
              </p>
            </form>
            <div className="sp__block sp__narrow">
              <h3>Hinweise zu einem Formular</h3>
              <Notice>Wir haben dir eine E-Mail geschickt, falls es ein Konto mit dieser Adresse gibt.</Notice>
              <Notice tone="success">Gespeichert.</Notice>
              <Notice tone="error">Das hat nicht geklappt. Bitte versuch es noch einmal.</Notice>
              <h3>Suche</h3>
              <SearchForm />
              <h3>Darstellung</h3>
              <ThemeSwitch />
              <h3>Schmale Seite für Formulare</h3>
              <p className="sp__note">
                Anmelden, Konto erstellen und ähnliche Seiten benutzen <code>{'<Page width="form">'}</code>: 420 px, mittig.
              </p>
            </div>
          </div>
        </section>

        <section className="sp__section" id="koepfe" aria-labelledby="koepfe-h">
          <h2 id="koepfe-h">Köpfe und Themen</h2>
          <div className="sp__block">
            <h3>Profilbild: matte, zweifarbige Scheibe aus dem Namen – nie Glas</h3>
            <div className="sp__row sp__row--end">
              {avatarSizes.map((size) => (
                <Avatar key={size} name="Helene Brandt" size={size} label={`Helene Brandt, ${size} Pixel`} />
              ))}
            </div>
            <div className="sp__row">
              {people.map((name) => (
                <span key={name} className="who">
                  <Avatar name={name} />
                  {name}
                </span>
              ))}
            </div>
          </div>
          <div className="sp__block">
            <h3>Thema: Punkt, Marke, Liste, Chip</h3>
            <div className="sp__row">
              {topics.map((topic) => (
                <TopicDot key={topic.slug} hue={topic.hue} />
              ))}
              <TopicMark topic={topics[0]!} />
            </div>
            <TopicList topics={topics.slice(0, 3)} />
            <div className="chips">
              {topics.map((topic, index) => (
                <TopicChip key={topic.slug} topic={topic} href="#koepfe" current={index === 1} />
              ))}
            </div>
          </div>
        </section>

        <section className="sp__section" id="reiter" aria-labelledby="reiter-h">
          <h2 id="reiter-h">Reiter und Kennzeichen</h2>
          <div className="sp__block">
            <h3>Reiter sind Links: vom Server gerendert, mit aria-current</h3>
            <Tabs
              label="Inhalte dieses Profils"
              current={`/stilprobe?reiter=${tab}#reiter`}
              items={[
                { href: "/stilprobe?reiter=thinkles#reiter", label: "Thinkles", count: 128 },
                { href: "/stilprobe?reiter=essays#reiter", label: "Essays", count: 7 },
                { href: "/stilprobe?reiter=antworten#reiter", label: "Antworten", count: 1248 },
              ]}
            />
            <div className="sp__row">
              <Tabs
                label="Ansicht des Denkraums"
                variant="seg"
                current={`/stilprobe?ansicht=${view}#reiter`}
                items={[
                  { href: "/stilprobe?ansicht=blasen#reiter", label: "Blasen" },
                  { href: "/stilprobe?ansicht=strom#reiter", label: "Strom" },
                ]}
              />
            </div>
          </div>
          <div className="sp__block">
            <h3>Kennzeichen, Anwesenheit, Zeit</h3>
            <div className="sp__row">
              <DemoBadge />
              <Badge>Entwurf</Badge>
              <Badge variant="accent">Neu</Badge>
              <Badge variant="danger">Gesperrt</Badge>
              <Badge variant="live">Live</Badge>
              <Badge variant="count">12</Badge>
              <KiBadge />
            </div>
            <div className="sp__row">
              <span className="live">
                <span className="live__dot" />
                <span>
                  <span className="num">{formatNumber(1248)}</span> online
                </span>
              </span>
              <span className="live">
                <span className="live__dot" />
                <span>
                  <span className="num">3</span> hier
                </span>
              </span>
              <OnlineCount />
              <HereCount postId="stilprobe" />
            </div>
            <p className="sp__note">
              Die ersten beiden sind feste Beispiele. Daneben stehen die echten Anzeigen <code>{"<OnlineCount />"}</code> und <code>{"<HereCount />"}</code>; sie erscheinen erst, wenn der Server geantwortet hat.
            </p>
            <div className="sp__row">
              <RelativeTime timestamp={ago(12 * MINUTE)} className="sp__note" />
              <RelativeTime timestamp={ago(5 * 60 * MINUTE)} className="sp__note" />
              <RelativeTime timestamp={ago(DAY)} className="sp__note" />
              <RelativeTime timestamp={ago(40 * DAY)} className="sp__note" />
              <RelativeTime timestamp={ago(500 * DAY)} className="sp__note" />
            </div>
          </div>
        </section>

        <section className="sp__section" id="fenster" aria-labelledby="fenster-h">
          <h2 id="fenster-h">Menü, Dialog, Blatt, Meldungen</h2>
          <div className="sp__block">
            <h3>Menü</h3>
            <MenuDemo />
          </div>
          <div className="sp__block">
            <h3>Dialog (Rückfrage) und Blatt (am iPhone von unten, ab 700 px mittig)</h3>
            <OverlayDemo />
          </div>
          <div className="sp__block">
            <h3>Meldungen am unteren Rand</h3>
            <ToastDemo />
          </div>
          <div className="sp__block">
            <h3>Einladung für Gäste</h3>
            <LoginPromptDemo />
          </div>
        </section>

        <section className="sp__section" id="zustaende" aria-labelledby="zustaende-h">
          <h2 id="zustaende-h">Leere und ladende Zustände</h2>
          <div className="sp__cols">
            <EmptyState as="h3" title="Deine Bibliothek ist noch leer." text="Was du aufhebst, findest du hier wieder – Thinkles ebenso wie Essays." hue={55}>
              <LinkButton href="#zustaende" variant="primary">
                Zum Denkraum
              </LinkButton>
            </EmptyState>
            <EmptyState as="h3" icon="suche" title="Nichts gefunden für „Zögern“." text="Versuch es mit einem anderen Wort oder sieh dich in den Themen um.">
              <LinkButton href="#zustaende">Themen ansehen</LinkButton>
            </EmptyState>
            <EmptyState as="h3" align="start" title="Noch keine Antworten." text="Der erste Einwand ist oft der wertvollste." />
            <LoginPrompt as="h3" next="/stilprobe" compact />
          </div>
          <div className="sp__cols">
            <div className="sp__frame">
              <StreamSkeleton count={2} />
            </div>
            <div className="sp__block">
              <div className="sp__row">
                <Skeleton variant="circle" width={44} height={44} />
                <Skeleton variant="line" width={180} />
              </div>
              <Skeleton height={120} />
              <LoadMore href="#zustaende" />
            </div>
          </div>
        </section>

        <section className="sp__section" id="beitraege" aria-labelledby="beitraege-h">
          <h2 id="beitraege-h">Beiträge</h2>
          <p className="sp__note">Rund = Mensch, eckig = Maschine. Der KI-Agent spricht in Mono und trägt immer sein Zeichen und die Freigabe.</p>
          <div className="sp__cols">
            <div className="sp__frame stream">
              <article className="post">
                <header className="post__head">
                  <span className="who">
                    <Avatar name="Helene Brandt" />
                    Helene Brandt
                  </span>
                  <RelativeTime timestamp={ago(12 * MINUTE)} className="post__age" />
                </header>
                <a className="post__body" href="#beitraege">
                  <p className="thought">Eine Antwort, die nichts kostet, ist noch kein Wissen. Wissen fängt dort an, wo ich für einen Satz geradestehen muss.</p>
                </a>
                <TopicList topics={topics.slice(0, 2)} />
                <footer className="post__foot">
                  <button className="reso" type="button" aria-pressed="false" aria-label="Resonanz geben. Bisher 248 Resonanz.">
                    <span className="reso__orb glass glass--s">
                      <span className="num">248</span>
                    </span>{" "}
                    Resonanz
                  </button>
                  <a className="replies" href="#beitraege">
                    <Icon name="antwort" />
                    <span>
                      <span className="num">17</span> Antworten
                    </span>
                  </a>
                  <IconButton className="post__save" icon="bibliothek" label="In die Bibliothek" pressed={false} />
                </footer>
              </article>
              <article className="post">
                <header className="post__head">
                  <span className="who">
                    <Avatar name="Mira Varga" />
                    Mira Varga
                  </span>
                  <RelativeTime timestamp={ago(47 * MINUTE)} className="post__age" />
                  <span className="post__kind" role="img" aria-label="Audio">
                    <Icon name="mic" />
                    <span className="post__kindtext">Audio</span>
                  </span>
                </header>
                <PlayerDemo />
                <a className="post__body" href="#beitraege">
                  <p className="thought">Über das Zögern – und warum es keine Schwäche ist.</p>
                </a>
                <TopicList topics={topics.slice(3, 5)} />
              </article>
            </div>
            <div className="sp__frame">
              <article className="ki" aria-label="Beitrag eines KI-Agenten, freigegeben von Helene Brandt">
                <header className="ki__head">
                  <KiBadge />
                  <span className="ki__role">KI-Agent · Rückfrage</span>
                  <RelativeTime timestamp={ago(5 * MINUTE)} />
                </header>
                <p className="ki__text">Wenn Wissen heißt, für einen Satz geradezustehen: Vor wem steht jemand gerade, der allein forscht? Und wäre ein Satz, den niemand anzweifelt, deshalb weniger gewusst?</p>
                <p className="ki__ok">
                  <Icon name="check" />
                  <span>
                    freigegeben von <b>Helene Brandt</b>
                  </span>
                </p>
              </article>
              <article className="reply">
                <header className="reply__head">
                  <span className="who">
                    <Avatar name="Jonas Okafor" />
                    Jonas Okafor
                  </span>
                  <RelativeTime timestamp={ago(3 * MINUTE)} className="post__age" />
                </header>
                <p className="thought">Der zweite Teil der Rückfrage trifft etwas. Vielleicht ist Wissen nicht das Geradestehen selbst, sondern die Bereitschaft dazu – auch wenn niemand fragt.</p>
              </article>
              <p className="veto">
                <Icon name="verborgen" />
                <span>
                  <b>Eine Antwort ist ausgeblendet.</b> Die KI-Moderation hat ein Veto vorgeschlagen (persönlicher Angriff); ein Mensch aus der Moderation hat es bestätigt.
                </span>
              </p>
            </div>
          </div>
        </section>

        <section className="sp__section" id="text" aria-labelledby="text-h">
          <h2 id="text-h">Textseiten und Tabellen</h2>
          <div className="sp__cols">
            <div className="prose prose--ui">
              <p className="prose__lead">Textseiten wie Richtlinien, Impressum und Datenschutz benutzen .prose.prose--ui in einer Seite mit width=&quot;text&quot;.</p>
              <h2>Was hier zählt</h2>
              <p>
                Ein Gedanke gehört dem, der ihn äußert – und er wird besser, wenn jemand widerspricht. Darum sind Gespräche öffentlich und <a href="#text">Antworten</a> erwünscht, auch scharfe, solange sie beim Gedanken bleiben.
              </p>
              <h3>Drei Bitten</h3>
              <ul>
                <li>Teile eigene Gedanken und nenne Quellen, wenn du zitierst.</li>
                <li>Greif Argumente an, nicht Menschen.</li>
                <li>Kennzeichne, was eine Maschine geschrieben hat.</li>
              </ul>
              <ol>
                <li>Die KI-Moderation schlägt ein Veto vor.</li>
                <li>Ein Mensch aus der Moderation entscheidet.</li>
              </ol>
              <blockquote>
                <p>„Wissen fängt dort an, wo ich für einen Satz geradestehen muss.“</p>
              </blockquote>
              <p>
                Technische Angaben stehen in Mono: <code>POST /api/pulse</code>.
              </p>
              <hr />
              <p>
                <small>Stand: Dezember 2026</small>
              </p>
            </div>
            <div className="sp__block">
              <div className="tablewrap">
                <table className="table">
                  <caption>Offene Meldungen</caption>
                  <thead>
                    <tr>
                      <th scope="col">Beitrag</th>
                      <th scope="col">Grund</th>
                      <th scope="col" className="num">
                        Meldungen
                      </th>
                      <th scope="col">
                        <span className="visually-hidden">Aktionen</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>
                        <span className="table__main">Tariq Weiss</span>
                        <span className="table__sub">„Zeit ist, was übrig bleibt …“</span>
                      </td>
                      <td>
                        Beleidigung <Badge variant="accent">Veto vorgeschlagen</Badge>
                      </td>
                      <td className="num">3</td>
                      <td>
                        <div className="table__actions">
                          <Button size="s">Ansehen</Button>
                          <Button size="s" variant="danger">
                            Ausblenden
                          </Button>
                        </div>
                      </td>
                    </tr>
                    <tr>
                      <td>
                        <span className="table__main">Li Wei</span>
                        <span className="table__sub">Antwort auf „Über das Zögern“</span>
                      </td>
                      <td>Spam oder Werbung</td>
                      <td className="num">1</td>
                      <td>
                        <div className="table__actions">
                          <Button size="s">Ansehen</Button>
                          <Button size="s" variant="danger">
                            Ausblenden
                          </Button>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <dl className="facts">
                <dt>Mitglied seit</dt>
                <dd>3. März 2026</dd>
                <dt>E-Mail</dt>
                <dd>bestätigt</dd>
                <dt>Beiträge</dt>
                <dd className="num">{formatNumber(1248)}</dd>
              </dl>
              <SideBlock title="Block der Seitenspalte">
                <p className="sp__note">
                  Seiten bekommen mit <code>aside</code> eine zweite Spalte; ihre Blöcke sind <code>{"<SideBlock>"}</code>.
                </p>
              </SideBlock>
            </div>
          </div>
        </section>

        <section className="sp__section" id="darstellung" aria-labelledby="darstellung-h">
          <h2 id="darstellung-h">Hell und dunkel</h2>
          <p className="sp__note">Beide Fassungen nebeneinander, unabhängig von der gewählten Darstellung: data-theme an einem Element schaltet nur diesen Bereich um.</p>
          <div className="sp__cols">
            {(["light", "dark"] as const).map((theme) => (
              <div key={theme} className="sp__island" data-theme={theme}>
                <h3>{theme === "light" ? "Hell" : "Dunkel"}</h3>
                <div className="sp__bubbles">
                  <span className="sp__bubble glass" style={vars({ "--d": "110px", "--h": 215, "--rot": 140 })}>
                    <span>Zögern ist keine Schwäche.</span>
                  </span>
                  <span className="sp__bubble glass" style={vars({ "--d": "84px", "--h": 35, "--rot": 300 })} />
                  <span className="sp__bubble glass glass--s" style={vars({ "--d": "44px", "--h": 150 })} />
                </div>
                <p className="thought">Wissen fängt dort an, wo ich für einen Satz geradestehen muss.</p>
                <div className="sp__row">
                  <Button variant="primary">Teilen</Button>
                  <Button>Speichern</Button>
                  <Button variant="danger">Löschen</Button>
                  <KiBadge />
                  <span className="live">
                    <span className="live__dot" />
                    <span>
                      <span className="num">42</span> online
                    </span>
                  </span>
                </div>
                <Input label="E-Mail" type="email" placeholder="du@beispiel.de" error="Das ist keine gültige E-Mail-Adresse." />
                <div className="chips">
                  {topics.slice(0, 4).map((topic, index) => (
                    <TopicChip key={topic.slug} topic={topic} href="#darstellung" current={index === 0} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="sp__section" id="rahmen" aria-labelledby="rahmen-h">
          <h2 id="rahmen-h">Rahmen der Seite</h2>
          <p className="sp__note">
            Jede Seite ist eine <code>{"<Page>"}</code>. Sie bestimmt, wie viel Navigation sie braucht und ob sie eine Seitenspalte hat. Diese Seite in allen Fassungen:
          </p>
          <div className="sp__row">
            <LinkButton href="/stilprobe#rahmen" size="s" aria-current={frame === "app" ? "page" : undefined}>
              Voller Rahmen
            </LinkButton>
            <LinkButton href="/stilprobe?rahmen=spalte#rahmen" size="s" aria-current={frame === "spalte" ? "page" : undefined}>
              Mit Seitenspalte
            </LinkButton>
            <LinkButton href="/stilprobe?rahmen=sub#rahmen" size="s" aria-current={frame === "sub" ? "page" : undefined}>
              Unterseite (chrome=&quot;sub&quot;)
            </LinkButton>
            <LinkButton href="/stilprobe?rahmen=bare#rahmen" size="s" aria-current={frame === "bare" ? "page" : undefined}>
              Ohne Navigation (chrome=&quot;bare&quot;)
            </LinkButton>
          </div>
          <p className="sp__note">
            Zurück zum{" "}
            <Link className="link" href="/">
              Denkraum
            </Link>
            .
          </p>
</section>
      </div>
    </Page>
  );
}
