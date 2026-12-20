/**
 * Die kuratierten Themen. Beim Start wird jedes Thema angelegt, das es noch nicht gibt
 * (siehe src/server/topics.ts). `hue` ist der Farbton (0–359), aus dem das Design die
 * Farbe der Blase ableitet. Die Reihenfolge hier ist die Reihenfolge in der Oberfläche.
 */
export type TopicSeed = { slug: string; name: string; hue: number; description: string };

export const topicSeeds: TopicSeed[] = [
  {
    slug: "zukunft",
    name: "Zukunft",
    hue: 215,
    description:
      "Was kommt, was kommen soll und was wir heute dafür entscheiden. Prognosen, Utopien, Risiken – und die Frage, wem die Zukunft gehört.",
  },
  {
    slug: "menschheit",
    name: "Menschheit",
    hue: 8,
    description:
      "Die Gattung als Ganzes: woher wir kommen, was uns verbindet und was aus uns werden kann. Gedanken über das lange Wir.",
  },
  {
    slug: "technik-ki",
    name: "Technik & KI",
    hue: 185,
    description:
      "Maschinen, die rechnen, schreiben und entscheiden – und was sie mit unserem Urteilen machen. Technik als Werkzeug, Umwelt und Gegenüber.",
  },
  {
    slug: "politik",
    name: "Politik",
    hue: 340,
    description:
      "Wie wir uns gemeinsam regieren und wer dabei gehört wird. Demokratie, Macht, Institutionen und die Kunst des Kompromisses.",
  },
  {
    slug: "wissenschaft",
    name: "Wissenschaft",
    hue: 200,
    description:
      "Wie verlässliches Wissen entsteht und wo seine Grenzen liegen. Methoden, Entdeckungen und der produktive Zweifel.",
  },
  {
    slug: "ethik",
    name: "Ethik",
    hue: 150,
    description:
      "Was wir einander schulden und woran sich gutes Handeln bemisst. Von Alltagsfragen bis zu den großen Dilemmata.",
  },
  {
    slug: "gesellschaft",
    name: "Gesellschaft",
    hue: 25,
    description:
      "Wie wir zusammenleben, arbeiten und streiten. Zugehörigkeit, Ungleichheit, Wandel – das Gewebe zwischen den Einzelnen.",
  },
  {
    slug: "gerechtigkeit",
    name: "Gerechtigkeit",
    hue: 265,
    description:
      "Was eine faire Verteilung von Chancen, Lasten und Anerkennung wäre. Zwischen Generationen, Ländern und Lebenslagen.",
  },
  {
    slug: "bewusstsein",
    name: "Bewusstsein",
    hue: 285,
    description:
      "Warum es sich nach etwas anfühlt, jemand zu sein. Geist und Gehirn, Erleben, Selbst – und die Frage, wer oder was sonst noch erlebt.",
  },
  {
    slug: "existenz-sinn",
    name: "Existenz & Sinn",
    hue: 45,
    description:
      "Wozu das Ganze, und wie lebt man mit dieser Frage. Sinn, Absurdität und die Verantwortung für das eigene Dasein.",
  },
  {
    slug: "freiheit",
    name: "Freiheit",
    hue: 230,
    description:
      "Was es heißt, selbst zu entscheiden – und wie viel davon wir wirklich tun. Willensfreiheit, Autonomie und ihre Bedingungen.",
  },
  {
    slug: "erkenntnis",
    name: "Erkenntnis",
    hue: 70,
    description:
      "Was wir wissen können und woran wir merken, dass wir uns irren. Gründe, Evidenz, Vertrauen und Urteilskraft.",
  },
  {
    slug: "lebenskunst",
    name: "Lebenskunst",
    hue: 35,
    description:
      "Wie ein Leben gelingt, das man selbst führen muss. Gewohnheit, Muße, Freundschaft, Maß – praktische Philosophie für den Alltag.",
  },
  {
    slug: "natur-klima",
    name: "Natur & Klima",
    hue: 130,
    description:
      "Unser Verhältnis zur Erde, von der wir leben. Klima, Arten, Ressourcen und die Pflichten gegenüber denen, die nach uns kommen.",
  },
  {
    slug: "medien-oeffentlichkeit",
    name: "Medien & Öffentlichkeit",
    hue: 310,
    description:
      "Wie Aufmerksamkeit verteilt wird und was das mit dem gemeinsamen Gespräch macht. Plattformen, Journalismus, Debattenkultur.",
  },
  {
    slug: "metaphysik",
    name: "Metaphysik",
    hue: 250,
    description:
      "Was es überhaupt gibt und wie es zusammenhängt. Möglichkeit, Ursache, Identität – die Grundstruktur der Wirklichkeit.",
  },
  {
    slug: "ideengeschichte",
    name: "Ideengeschichte",
    hue: 18,
    description:
      "Woher unsere Begriffe kommen und was frühere Denkerinnen und Denker uns noch zu sagen haben. Lektüren, Wiederentdeckungen, Einsprüche.",
  },
  {
    slug: "aesthetik",
    name: "Ästhetik",
    hue: 325,
    description:
      "Warum uns manches schön, erhaben oder verstörend erscheint. Kunst, Geschmack, Form – und was sie uns über uns verraten.",
  },
  {
    slug: "wahrheit",
    name: "Wahrheit",
    hue: 195,
    description:
      "Was es heißt, dass etwas stimmt, und warum das nicht verhandelbar ist. Tatsachen, Lüge, Täuschung und Wahrhaftigkeit.",
  },
  {
    slug: "sprache",
    name: "Sprache",
    hue: 100,
    description:
      "Wie Wörter Bedeutung tragen und Denken formen. Verstehen, Missverstehen, Übersetzen – und was sich nicht sagen lässt.",
  },
  {
    slug: "zeit",
    name: "Zeit",
    hue: 55,
    description:
      "Was vergeht, wenn Zeit vergeht, und wie wir mit ihr umgehen. Dauer, Beschleunigung, Geduld und der richtige Augenblick.",
  },
  {
    slug: "logik",
    name: "Logik",
    hue: 170,
    description:
      "Was aus was folgt und woran ein Argument scheitert. Schlüsse, Paradoxien, Beweise – das Handwerk des klaren Denkens.",
  },
  {
    slug: "religion",
    name: "Religion",
    hue: 300,
    description:
      "Glaube, Zweifel und die Frage nach dem, was größer ist als wir. Traditionen, Rituale und ihre Bedeutung in einer säkularen Welt.",
  },
  {
    slug: "tod-endlichkeit",
    name: "Tod & Endlichkeit",
    hue: 275,
    description:
      "Dass wir sterben, und was daraus für das Leben folgt. Abschied, Trauer, Unsterblichkeitsträume und der Wert der begrenzten Zeit.",
  },
];
