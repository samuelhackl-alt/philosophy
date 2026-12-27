/**
 * Die Beispielprofile: vierzehn erfundene Köpfe aus verschiedenen Fächern, Altern und
 * Temperamenten. Keine von ihnen gibt es wirklich; in der Oberfläche tragen sie den Hinweis
 * „Beispielprofil“ und können sich nicht anmelden.
 *
 * Die Biografie füllt auf der Plattform jedes Mitglied selbst aus. Deshalb sind diese hier nicht
 * nach einem Muster gebaut: manche in der Ich-Form, manche in der dritten Person, kurz oder
 * ausführlicher, mit oder ohne Wohnort und Eigenheit.
 */
import type { DemoPerson } from "./types";

export const demoPeople: DemoPerson[] = [
  {
    username: "helenebrandt",
    name: "Helene Brandt",
    tagline: "Erkenntnistheorie und Technikphilosophie",
    bio: "Früher habe ich in Leipzig Prüfsoftware entwickelt; seither lese ich jede Fehlermeldung bis zum Ende. Heute frage ich, was wir eigentlich wissen, wenn eine Maschine es für uns herausgefunden hat, und schreibe über Vertrauen in Modelle, über Messfehler und über die Bequemlichkeit, Ergebnissen zu glauben.",
    joinedDaysAgo: 41,
    topics: ["technik-ki", "erkenntnis", "wahrheit", "wissenschaft", "logik"],
    follows: ["viktorhallstroem", "adasommerfeld", "miracastellan", "friedrichtannert", "yukibrandstetter", "jonasokafor"],
  },
  {
    username: "jonasokafor",
    name: "Jonas Okafor",
    tagline: "Ethik der Aufmerksamkeit, digitale Öffentlichkeit",
    bio: "Jonas Okafor schreibt darüber, was wir einander schulden, wenn wir zuhören, wegsehen oder weiterwischen. Ihn beschäftigt, wie Plattformen Aufmerksamkeit verteilen und was dabei aus dem öffentlichen Gespräch wird. Er lebt in Hamburg.",
    joinedDaysAgo: 40,
    topics: ["ethik", "medien-oeffentlichkeit", "gesellschaft", "lebenskunst"],
    follows: ["helenebrandt", "leonaachterberg", "emilvarga", "miracastellan", "martakowalczyk", "clarayildirim"],
  },
  {
    username: "adasommerfeld",
    name: "Ada Sommerfeld",
    tagline: "Philosophie des Geistes, Willensfreiheit",
    bio: "Ich untersuche, was es heißt, sich zu entscheiden, und ob ein Gehirn, das Naturgesetzen folgt, dafür Raum lässt – in kleinen Schritten, jede Prämisse an einem Gedankenexperiment geprüft. Nebenbei spiele ich Fernschach, bei dem ein Zug eine Woche dauern darf.",
    joinedDaysAgo: 40,
    topics: ["freiheit", "bewusstsein", "metaphysik", "ethik", "logik"],
    follows: ["viktorhallstroem", "helenebrandt", "emilvarga", "yukibrandstetter", "martakowalczyk"],
  },
  {
    username: "tariqweiss",
    name: "Tariq Weiss",
    tagline: "Politische Philosophie der Zeit",
    bio: "Tariq Weiss fragt, wie Demokratien mit Zeit umgehen: mit Wahlperioden, Fristen und Versprechen, die länger halten sollen als eine Regierung. Er schreibt über Parlamente und Gerichte, die langsam sein dürfen, und über Reformen, die zu spät kommen. In Wien sammelt er alte Fahrpläne und Amtskalender.",
    joinedDaysAgo: 39,
    topics: ["politik", "zeit", "zukunft", "gerechtigkeit", "ideengeschichte"],
    follows: ["nooralbrecht", "leonaachterberg", "helenebrandt", "jonasokafor", "friedrichtannert", "miracastellan"],
  },
  {
    username: "nooralbrecht",
    name: "Noor Albrecht",
    tagline: "Klimaethik und Generationengerechtigkeit",
    bio: "Was schulden die Lebenden den Späteren, und wie lässt sich das beziffern, ohne es kleinzurechnen? Ich prüfe Emissionsbudgets, Diskontsätze und Klimazusagen und misstraue Erklärungen, die mehr versprechen, als sie kosten.",
    joinedDaysAgo: 38,
    topics: ["natur-klima", "gerechtigkeit", "zukunft", "politik", "ethik"],
    follows: ["tariqweiss", "inescarvalho", "friedrichtannert", "leonaachterberg", "jonasokafor"],
  },
  {
    username: "emilvarga",
    name: "Emil Varga",
    tagline: "Existenzphilosophie, Endlichkeit, Religion",
    bio: "Emil Varga denkt über das nach, was ein Leben begrenzt und ihm dadurch Gestalt gibt: Sterblichkeit, Abschied, die Sprache des Glaubens. Die religiöse Überlieferung liest er als Denkform, nicht als Besitz. In Graz hat er viele Jahre ehrenamtlich Sterbende besucht.",
    joinedDaysAgo: 38,
    topics: ["tod-endlichkeit", "existenz-sinn", "religion", "lebenskunst", "zeit"],
    follows: ["martakowalczyk", "clarayildirim", "adasommerfeld", "jonasokafor", "friedrichtannert"],
  },
  {
    username: "clarayildirim",
    name: "Clara Yıldırım",
    tagline: "Ästhetik und Wahrnehmung",
    bio: "Ich schreibe über das Sehen, Hören und Tasten, bevor ein Urteil dazukommt, und über Bilder, die niemand gemalt hat. Erst beschreiben, spät entscheiden.",
    joinedDaysAgo: 37,
    topics: ["aesthetik", "bewusstsein", "sprache", "lebenskunst"],
    follows: ["miracastellan", "emilvarga", "adasommerfeld", "helenebrandt", "jonasokafor"],
  },
  {
    username: "viktorhallstroem",
    name: "Viktor Hallström",
    tagline: "Logik, Metaphysik, Wissenschaftsphilosophie",
    bio: "Viktor Hallström nimmt Fragen auseinander, bevor er sie beantwortet, und prüft, was aus einer Annahme folgt und was nur stillschweigend mitläuft. Er schreibt über Schlussformen, Naturgesetze und die Frage, was eine Theorie erklärt und was sie bloß benennt. In Göteborg aufgewachsen, lebt er in Kiel und korrigiert Speisekarten mit dem Bleistift aus seiner Jackentasche.",
    joinedDaysAgo: 37,
    topics: ["logik", "metaphysik", "wissenschaft", "erkenntnis", "wahrheit", "sprache"],
    follows: ["adasommerfeld", "helenebrandt", "friedrichtannert", "yukibrandstetter", "miracastellan"],
  },
  {
    username: "miracastellan",
    name: "Mira Castellan",
    tagline: "Sprachphilosophie und Medien",
    bio: "Mich interessiert, welche Wörter eine Debatte tragen und welche Metaphern unbemerkt mitentscheiden. Ich schreibe über Bedeutung, Schlagzeilen und Maschinen, die Sätze bilden, ohne etwas zu meinen.",
    joinedDaysAgo: 36,
    topics: ["sprache", "medien-oeffentlichkeit", "wahrheit", "technik-ki", "aesthetik"],
    follows: ["helenebrandt", "jonasokafor", "clarayildirim", "viktorhallstroem", "tariqweiss", "leonaachterberg"],
  },
  {
    username: "leonaachterberg",
    name: "Leona Achterberg",
    tagline: "Sozialphilosophie, Arbeit, Ökonomie",
    bio: "Aufgewachsen in einer Bäckerei in Duisburg, stehe ich noch immer vor fünf Uhr auf. Über Arbeit denke ich nach, indem ich hinsehe, was Menschen dabei tatsächlich tun: pflegen, ausliefern, verwalten, reparieren. Mich beschäftigen Anerkennung, Lohn und die Frage, wem eine Wirtschaft dient.",
    joinedDaysAgo: 36,
    topics: ["gesellschaft", "gerechtigkeit", "politik", "ethik"],
    follows: ["jonasokafor", "tariqweiss", "nooralbrecht", "martakowalczyk", "inescarvalho"],
  },
  {
    username: "friedrichtannert",
    name: "Friedrich Tannert",
    tagline: "Physik, Kosmologie, Wissenschaftsgeschichte",
    bio: "Friedrich Tannert hat vier Jahrzehnte lang Messreihen ausgewertet und dabei gelernt, wie selten die Natur tut, was im Antrag stand. Seit dem Ruhestand schreibt er über das, was die Physik erklärt, was sie offenlässt und was sie nie behauptet hat. In Göttingen führt er das Wetterbuch seines Vaters weiter – mit demselben Thermometer.",
    joinedDaysAgo: 35,
    topics: ["wissenschaft", "metaphysik", "zeit", "ideengeschichte", "erkenntnis", "menschheit"],
    follows: ["viktorhallstroem", "helenebrandt", "nooralbrecht", "emilvarga", "yukibrandstetter", "inescarvalho"],
  },
  {
    username: "yukibrandstetter",
    name: "Yuki Brandstetter",
    tagline: "Mathematik, maschinelles Lernen, Zukunftsfragen",
    bio: "Mathematikstudentin in Darmstadt. Ich will wissen, was ein Beweis noch wert ist, wenn ihn eine Maschine findet, die ihn niemandem erklären kann. Ich schreibe kurz, frage direkt und nehme eine These zurück, sobald ein Gegenbeispiel auf dem Tisch liegt.",
    joinedDaysAgo: 33,
    topics: ["technik-ki", "zukunft", "logik", "wissenschaft", "bewusstsein"],
    follows: ["helenebrandt", "viktorhallstroem", "adasommerfeld", "friedrichtannert", "tariqweiss"],
  },
  {
    username: "martakowalczyk",
    name: "Marta Kowalczyk",
    tagline: "Medizin, Alltagsethik, Sterblichkeit",
    bio: "Marta Kowalczyk ist Hausärztin in der Uckermark und kennt viele der Menschen, die zu ihr kommen, seit dreißig Jahren. Sie schreibt über Entscheidungen, für die es keine Leitlinie gibt: wann man behandelt, wann man wartet und wie man eine schlechte Nachricht sagt.",
    joinedDaysAgo: 32,
    topics: ["ethik", "tod-endlichkeit", "lebenskunst", "wahrheit", "gesellschaft"],
    follows: ["emilvarga", "jonasokafor", "leonaachterberg", "adasommerfeld", "helenebrandt"],
  },
  {
    username: "inescarvalho",
    name: "Ines Carvalho",
    tagline: "Evolutionsbiologie und Anthropologie",
    bio: "Ines Carvalho erforscht, wie Zusammenarbeit entsteht: bei Ameisen, bei Schimpansen und in Hausgemeinschaften mit gemeinsamer Waschküche. Sie misstraut Sätzen, die mit „Der Mensch ist von Natur aus“ beginnen, und sammelt Gegenbeispiele. In Bremen als Tochter portugiesischer Eltern aufgewachsen, verbringt sie jeden Sommer einige Wochen im Watt und zählt, was sich bewegt.",
    joinedDaysAgo: 31,
    topics: ["menschheit", "natur-klima", "wissenschaft", "gesellschaft", "zukunft"],
    follows: ["nooralbrecht", "friedrichtannert", "leonaachterberg", "helenebrandt", "emilvarga", "jonasokafor"],
  },
];
