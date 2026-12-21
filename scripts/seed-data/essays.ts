/**
 * Die Beispiel-Essays. Die Texte liegen als HTML-Schnipsel unter scripts/seed-data/essays/ und
 * werden beim Einspielen mit `htmlFragmentToDoc` in das Essay-Dokument der Plattform gewandelt
 * (Fußnoten stehen dort als <fn>…</fn>).
 *
 * Drei Essays sind überarbeitete Fassungen vorhandener Entwürfe, fünf sind neu. Einer ist eine
 * Replik auf einen anderen Essay, einer ist aus einer Thinkle ausgebaut.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import type { DemoEssay } from "./types";

export const demoEssays: DemoEssay[] = [
  {
    key: "freiheit-ohne-alternative",
    author: "adasommerfeld",
    title: "Freiheit ohne Alternative",
    subtitle: "Warum es für Freiheit und Verantwortung nicht darauf ankommt, ob wir in derselben Lage auch anders gekonnt hätten.",
    file: "freiheit-ohne-alternative.html",
    topics: ["freiheit", "metaphysik", "ethik"],
    at: { daysAgo: 26, time: "09:12" },
    resonance: 9,
    bookmarks: 5,
  },
  {
    key: "wem-gehoert-die-aufmerksamkeit",
    author: "jonasokafor",
    title: "Wem gehört die Aufmerksamkeit?",
    subtitle: "Ablenkung gilt als Privatsache. Ihre Kosten tragen aber oft die, denen wir gerade nicht zuhören.",
    file: "wem-gehoert-die-aufmerksamkeit.html",
    topics: ["ethik", "medien-oeffentlichkeit", "gerechtigkeit"],
    at: { daysAgo: 21, time: "18:40" },
    resonance: 11,
    bookmarks: 6,
  },
  {
    key: "der-zins-auf-die-zukunft",
    author: "nooralbrecht",
    title: "Der Zins auf die Zukunft",
    subtitle: "Eine einzige Zahl entscheidet in Klimarechnungen, wie viel ein Mensch in hundert Jahren zählt. Sie heißt Diskontsatz und ist keine technische Größe.",
    file: "der-zins-auf-die-zukunft.html",
    topics: ["natur-klima", "gerechtigkeit", "zukunft"],
    at: { daysAgo: 17, time: "07:55" },
    resonance: 7,
    bookmarks: 4,
  },
  {
    key: "zuhoeren-ist-arbeit",
    author: "leonaachterberg",
    title: "Zuhören ist Arbeit",
    subtitle: "Wer Aufmerksamkeit als Gabe beschreibt, übersieht, wer sie liefern muss. Eine Replik auf Jonas Okafor.",
    file: "zuhoeren-ist-arbeit.html",
    topics: ["gesellschaft", "gerechtigkeit", "ethik"],
    at: { daysAgo: 15, time: "06:20" },
    replyTo: "wem-gehoert-die-aufmerksamkeit",
    resonance: 8,
    bookmarks: 3,
  },
  {
    key: "die-zukunft-hat-keinen-wahlkreis",
    author: "tariqweiss",
    title: "Die Zukunft hat keinen Wahlkreis",
    subtitle: "Demokratien gelten als zu langsam für lange Probleme. Ihre Langsamkeit ist nicht der Fehler – ihnen fehlt etwas anderes.",
    file: "die-zukunft-hat-keinen-wahlkreis.html",
    topics: ["politik", "zukunft", "zeit"],
    at: { daysAgo: 11, time: "20:15" },
    resonance: 6,
    bookmarks: 3,
    replies: [
      {
        author: "nooralbrecht",
        afterMinutes: 750,
        text: `Der Buchführung stimme ich zu, sie ist das am meisten unterschätzte Werkzeug der Klimapolitik. Bei der dritten Vorkehrung bin ich skeptischer. Eine Stimme mit Rederecht wird gehört, solange es nichts kostet. Ich würde ihr wenigstens ein aufschiebendes Veto geben: einmal zurück an den Ausschuss, mit Pflicht zur Begründung. Das wäre ganz in deinem Sinn, es macht das Verfahren langsamer.`,
      },
    ],
  },
  {
    key: "was-die-frist-aus-einem-leben-macht",
    author: "emilvarga",
    title: "Was die Frist aus einem Leben macht",
    subtitle: "Die Sterblichkeit nimmt uns die Zeit. Sie gibt ihr aber auch das Gewicht, das wir an ihr verteidigen.",
    file: "was-die-frist-aus-einem-leben-macht.html",
    topics: ["tod-endlichkeit", "existenz-sinn", "zeit"],
    at: { daysAgo: 7, time: "10:30" },
    expandedFrom: "frist",
    resonance: 9,
    bookmarks: 5,
  },
  {
    key: "die-maschine-zweifelt-nicht",
    author: "helenebrandt",
    title: "Die Maschine zweifelt nicht",
    subtitle: "Sprachmodelle antworten flüssig auf alles. Was ihnen fehlt, ist nicht Wissen, sondern jemand, der für den Satz einsteht.",
    file: "die-maschine-zweifelt-nicht.html",
    topics: ["technik-ki", "erkenntnis", "wahrheit"],
    at: { daysAgo: 4, time: "08:05" },
    featured: true,
    resonance: 12,
    bookmarks: 7,
    replies: [
      {
        author: "yukibrandstetter",
        afterMinutes: 215,
        text: `Eine Stelle überzeugt mich nicht. Auch das Eichamt ist für mich nur ein Wort auf einem Aufkleber; ich habe nie geprüft, ob es prüft. Meine Kette von Zeugen endet genauso im Vertrauen wie die Kette derer, die dem Modell glauben. Der Unterschied wäre dann keiner der Art, sondern einer der Länge.`,
        replies: [
          {
            author: "helenebrandt",
            afterMinutes: 96,
            resonance: 6,
            text: `Der Unterschied liegt nicht in der Länge, sondern darin, was passiert, wenn du am Ende der Kette ziehst. Beim Eichamt gibt es eine Akte, eine zuständige Person und notfalls ein Gericht. Du musst das nie in Anspruch nehmen; es genügt, dass du es könntest und dass die Beteiligten das wissen. Vertrauen ohne Prüfung ist vernünftig, solange jemand haftet. Beim Modell ziehst du an der Kette und hältst das lose Ende in der Hand.`,
          },
        ],
      },
    ],
  },
  {
    key: "das-bild-das-niemand-gemalt-hat",
    author: "clarayildirim",
    title: "Das Bild, das niemand gemalt hat",
    subtitle: "Vor einem erzeugten Bild fehlt dem Blick etwas, das er vor einem gemalten voraussetzt. Ein Versuch, es zu benennen, ohne die Maschine zu verachten.",
    file: "das-bild-das-niemand-gemalt-hat.html",
    topics: ["aesthetik", "technik-ki"],
    at: { daysAgo: 2, time: "16:45" },
    resonance: 7,
    bookmarks: 4,
    replies: [
      {
        author: "friedrichtannert",
        afterMinutes: 1010,
        text: `Ich habe ein Berufsleben lang Bilder angesehen, die niemand gemalt hat: Spuren in Detektoren, Aufnahmen vom Himmel. Schön waren manche, entschieden war keines, da gebe ich dir recht. Aber die Frage „Warum ist das so?“ hatte dort immer eine Antwort, nur eben keine, die nach einer Absicht fragt. Vielleicht gibt es zwischen dem Gemälde und der Wolke eine dritte Art des Hinsehens: die, bei der man einen Grund sucht und mit einer Ursache zufrieden sein muss.`,
      },
    ],
  },
];

/**
 * Ordner mit den HTML-Schnipseln. Aus der laufenden Plattform heraus (Moderation → Betrieb) ist
 * diese Datei gebündelt und liegt nicht mehr neben den Texten; darum zuerst vom Arbeitsordner
 * aus suchen (dorthin legt auch das Produktionspaket die Texte), sonst neben dieser Datei.
 */
export function essaysDir(): string {
  const fromRoot = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "seed-data", "essays");
  if (existsSync(fromRoot)) return fromRoot;
  return path.join(/* turbopackIgnore: true */ __dirname, "essays");
}

/** Liest den Text eines Beispiel-Essays. */
export function readEssayHtml(file: string): string {
  if (!/^[a-z0-9-]+\.html$/.test(file)) throw new Error(`Ungültiger Dateiname für einen Beispiel-Essay: ${file}`);
  return readFileSync(path.join(essaysDir(), file), "utf8");
}
