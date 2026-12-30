/**
 * Die Rechnung hinter dem Blasenfeld – ohne Browser, damit sie sich prüfen lässt:
 * Größe einer Blase aus ihrer Resonanz, Ausgangslage, dichtes Packen ohne Überlappung,
 * der ruhige Schritt der Bewegung und das Setzen von Text in die Sehnen eines Kreises.
 *
 * Alle Längen sind Pixel; x/y ist der Mittelpunkt einer Blase im Feld.
 */
import { seededRandom } from "@/components/ui/seed";

export type BubbleKind = "text" | "audio" | "video" | "essay" | "invite";

/** Abstand zwischen zwei Blasen und zum Rand des Felds. */
export const FIELD = { gap: 6, padX: 12, padY: 8 } as const;

/** Durchmesser bei Maßstab 1: kleinste und größte Blase, Zuschlag für Aufnahmen und Essays. */
export const BUBBLE = { min: 88, max: 138, mediaBonus: 9, invite: 92 } as const;

/** Maßstäbe, die `pack` ausprobiert (von groß nach klein), und die Grenze für „bequem“. */
const SCALE = { from: 1.22, to: 0.56, step: 0.02, comfy: 0.955, comfyMax: 1.14 } as const;

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/* ─────────────────────────────── Größe ─────────────────────────────── */

export type ResonanceRange = { min: number; max: number };

export function resonanceRange(values: number[]): ResonanceRange {
  if (values.length === 0) return { min: 0, max: 0 };
  return { min: Math.min(...values), max: Math.max(...values) };
}

/**
 * Durchmesser einer Blase bei Maßstab 1. Resonanz zählt mit ihrer Wurzel (die Fläche wächst
 * also etwa mit der Resonanz) und im Verhältnis zu den anderen Blasen im Feld – so sieht ein
 * junges Feld mit wenig Resonanz genauso lebendig aus wie ein volles. Liegen alle nah
 * beieinander, bleibt der Unterschied klein.
 */
export function bubbleBase(resonance: number, kind: BubbleKind, range: ResonanceRange): number {
  if (kind === "invite") return BUBBLE.invite;
  const low = Math.sqrt(Math.max(0, range.min));
  const high = Math.sqrt(Math.max(0, range.max));
  const spread = Math.max(high - low, 3);
  const share = clamp((Math.sqrt(Math.max(0, resonance)) - low) / spread, 0, 1);
  return BUBBLE.min + (BUBBLE.max - BUBBLE.min) * share + (kind === "text" ? 0 : BUBBLE.mediaBonus);
}

/** Durchmesser der kleinen Glasblase am Knopf „Resonanz“: wächst langsam mit der Zahl. */
export function orbSize(resonance: number): number {
  return Math.round(clamp(25 + Math.sqrt(Math.max(0, resonance)) * 0.95, 30, 44));
}

/**
 * Wie viele Blasen ein Feld dieser Größe gut trägt (samt der Einladung „Dein Gedanke?“),
 * damit jede noch lesbar bleibt.
 */
export function fieldCapacity(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 0;
  return clamp(Math.floor((width * height) / 17500), 4, 18);
}

/* ─────────────────────────────── Ausgangslage ─────────────────────────────── */

export type Point = readonly [number, number];

/** Von Hand gesetzte Ausgangslagen (Anteil an Breite und Höhe) für ein hohes Feld … */
const SEEDS_TALL: Point[] = [
  [0.22, 0.13],
  [0.56, 0.1],
  [0.14, 0.89],
  [0.18, 0.38],
  [0.27, 0.64],
  [0.83, 0.16],
  [0.88, 0.41],
  [0.63, 0.62],
  [0.89, 0.66],
  [0.43, 0.88],
  [0.57, 0.36],
  [0.77, 0.88],
];
/** … und für ein breites. */
const SEEDS_WIDE: Point[] = [
  [0.14, 0.17],
  [0.39, 0.12],
  [0.11, 0.86],
  [0.13, 0.5],
  [0.38, 0.48],
  [0.9, 0.15],
  [0.88, 0.47],
  [0.63, 0.56],
  [0.58, 0.87],
  [0.34, 0.84],
  [0.65, 0.22],
  [0.82, 0.83],
];

/** Ab diesem Seitenverhältnis (Breite : Höhe) gilt ein Feld als breit. */
export const WIDE_RATIO = 0.95;

/**
 * Ausgangslagen für `count` Blasen. Bis zwölf gilt die gesetzte Anordnung; wenige Blasen
 * stehen als lockerer Kreis in der Mitte; weitere finden den Platz, der von allen bisherigen
 * am weitesten entfernt ist. Gleiche Eingabe, gleiche Lage – nichts springt beim Neuladen.
 */
export function seedPositions(count: number, wide: boolean): Point[] {
  if (count <= 0) return [];
  if (count === 1) return [[0.5, 0.48]];
  if (count < 7) {
    const radiusX = wide ? 0.3 : 0.27;
    const radiusY = wide ? 0.27 : 0.25;
    return Array.from({ length: count }, (_, index) => {
      const angle = -Math.PI / 2 + 0.4 + (index / count) * Math.PI * 2;
      const pull = index % 2 === 0 ? 1 : 0.82;
      return [0.5 + Math.cos(angle) * radiusX * pull, 0.5 + Math.sin(angle) * radiusY * pull] as const;
    });
  }
  const table = wide ? SEEDS_WIDE : SEEDS_TALL;
  if (count < table.length) return spreadSubset(table, count);
  const points: Point[] = [...table];
  const random = seededRandom(`feld-${wide ? "breit" : "hoch"}`);
  while (points.length < count) {
    let best: Point = [0.5, 0.5];
    let bestDistance = -1;
    for (let candidate = 0; candidate < 24; candidate++) {
      const point: Point = [0.08 + random() * 0.84, 0.08 + random() * 0.84];
      let nearest = Infinity;
      for (const other of points) nearest = Math.min(nearest, Math.hypot(point[0] - other[0], point[1] - other[1]));
      if (nearest > bestDistance) {
        bestDistance = nearest;
        best = point;
      }
    }
    points.push(best);
  }
  return points;
}

/**
 * Wählt `count` Punkte so aus, dass sie das Feld gleichmäßig besetzen: zuerst der mittigste,
 * dann immer der, der von allen gewählten am weitesten entfernt ist. Die Reihenfolge der
 * Vorlage bleibt erhalten.
 */
export function spreadSubset(points: Point[], count: number): Point[] {
  if (count >= points.length) return [...points];
  const chosen = new Set<number>();
  let start = 0;
  points.forEach((point, index) => {
    if (Math.hypot(point[0] - 0.5, point[1] - 0.5) < Math.hypot(points[start]![0] - 0.5, points[start]![1] - 0.5)) start = index;
  });
  chosen.add(start);
  while (chosen.size < count) {
    let best = -1;
    let bestDistance = -1;
    points.forEach((point, index) => {
      if (chosen.has(index)) return;
      let nearest = Infinity;
      for (const other of chosen) nearest = Math.min(nearest, Math.hypot(point[0] - points[other]![0], point[1] - points[other]![1]));
      if (nearest > bestDistance) {
        bestDistance = nearest;
        best = index;
      }
    });
    chosen.add(best);
  }
  return points.filter((_, index) => chosen.has(index));
}

/* ─────────────────────────────── Packen ─────────────────────────────── */

export type FieldNode = {
  /** Durchmesser bei Maßstab 1 */
  base: number;
  /** Ausgangslage als Anteil (hohes und breites Feld) */
  seed: Point;
  seedWide: Point;
  /** Mittelpunkt und Radius */
  x: number;
  y: number;
  r: number;
  /** Lage im vorigen Schritt (daraus ergibt sich die Geschwindigkeit) */
  px: number;
  py: number;
  /** Ruhelage, um die die Blase treibt */
  hx: number;
  hy: number;
  /** Phase und Tempo des Treibens, je Blase verschieden */
  p1: number;
  p2: number;
  w1: number;
  w2: number;
};

export type FieldSize = { width: number; height: number };

/** Legt die Rechengrößen für `bases.length` Blasen an. `key` macht das Treiben je Feld eigen. */
export function createNodes(bases: number[], key = "drift"): FieldNode[] {
  const tall = seedPositions(bases.length, false);
  const wide = seedPositions(bases.length, true);
  return bases.map((base, index) => {
    const random = seededRandom(`${key}-${index}`);
    return {
      base,
      seed: tall[index]!,
      seedWide: wide[index]!,
      x: 0,
      y: 0,
      r: 0,
      px: 0,
      py: 0,
      hx: 0,
      hy: 0,
      p1: random() * 6.283,
      p2: random() * 6.283,
      w1: 0.00042 + random() * 0.0004,
      w2: 0.00036 + random() * 0.0004,
    };
  });
}

/**
 * Schiebt überlappende Blasen auseinander (große geben weniger nach als kleine, eine
 * gehaltene fast gar nicht) und hält alle im Feld.
 */
export function solve(nodes: FieldNode[], size: FieldSize, iterations: number, held: FieldNode | null = null): void {
  for (let pass = 0; pass < iterations; pass++) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]!;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distance = Math.sqrt(dx * dx + dy * dy);
        const min = a.r + b.r + FIELD.gap;
        if (distance < min) {
          if (distance < 0.01) {
            dx = 0.7;
            dy = 0.7;
            distance = 1;
          }
          const massA = a.r * a.r * (a === held ? 9 : 1);
          const massB = b.r * b.r * (b === held ? 9 : 1);
          const push = min - distance;
          const ux = dx / distance;
          const uy = dy / distance;
          a.x -= ux * push * (massB / (massA + massB));
          a.y -= uy * push * (massB / (massA + massB));
          b.x += ux * push * (massA / (massA + massB));
          b.y += uy * push * (massA / (massA + massB));
        }
      }
    }
    for (const node of nodes) {
      node.x = clamp(node.x, FIELD.padX + node.r, size.width - FIELD.padX - node.r);
      node.y = clamp(node.y, FIELD.padY + node.r, size.height - FIELD.padY - node.r);
    }
  }
}

/** Die größte verbliebene Überlappung (≤ 0 heißt: überall ist Luft). */
export function worstOverlap(nodes: FieldNode[]): number {
  let worst = -Infinity;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      worst = Math.max(worst, a.r + b.r + FIELD.gap - Math.hypot(b.x - a.x, b.y - a.y));
    }
  }
  return nodes.length < 2 ? 0 : worst;
}

/**
 * Setzt alle Blasen im Maßstab `scale` auf ihre Ausgangslage und lässt sie zur Ruhe kommen:
 * erst zieht eine Feder zur Ausgangslage, dann gilt nur noch „nicht überlappen“.
 * Antwort: ob am Ende alles Platz hat.
 */
export function relax(nodes: FieldNode[], size: FieldSize, scale: number): boolean {
  const wide = size.width / size.height > WIDE_RATIO;
  const iterations = 560;
  const targets = nodes.map((node) => {
    const seed = wide ? node.seedWide : node.seed;
    node.r = Math.round(node.base * scale) / 2;
    node.x = seed[0] * size.width;
    node.y = seed[1] * size.height;
    return [node.x, node.y] as const;
  });
  for (let pass = 0; pass < iterations; pass++) {
    if (pass < iterations * 0.5) {
      nodes.forEach((node, index) => {
        node.x += (targets[index]![0] - node.x) * 0.035;
        node.y += (targets[index]![1] - node.y) * 0.035;
      });
    }
    solve(nodes, size, 1);
  }
  const fitsInside = nodes.every((node) => node.r * 2 <= size.width - 2 * FIELD.padX && node.r * 2 <= size.height - 2 * FIELD.padY);
  return fitsInside && worstOverlap(nodes) < 0.3;
}

export type PackResult = {
  /** false: selbst im kleinsten Maßstab überlappen Blasen – es sind zu viele für dieses Feld */
  ok: boolean;
  /** der Maßstab, in dem die Blasen jetzt stehen */
  scale: number;
};

/**
 * Sucht den größten Maßstab, in dem alle Blasen ins Feld passen, nimmt dann etwas Luft
 * heraus („bequem“) und merkt sich die Lage als Ruhelage.
 */
export function pack(nodes: FieldNode[], size: FieldSize): PackResult {
  if (size.width <= 0 || size.height <= 0 || nodes.length === 0) return { ok: false, scale: 0 };
  let scale: number = SCALE.from;
  let ok = false;
  for (; scale >= SCALE.to - 1e-9; scale -= SCALE.step) {
    if (relax(nodes, size, scale)) {
      ok = true;
      break;
    }
  }
  if (!ok) scale = SCALE.to;
  let used = Math.min(scale * SCALE.comfy, SCALE.comfyMax);
  if (!relax(nodes, size, used)) {
    used = scale;
    relax(nodes, size, used);
  }
  for (const node of nodes) {
    node.hx = node.px = node.x;
    node.hy = node.py = node.y;
  }
  return { ok, scale: used };
}

/* ─────────────────────────────── Bewegung ─────────────────────────────── */

/** Eine Blase, die gerade gezogen wird, und der Punkt, zu dem sie will. */
export type FieldDrag = { node: FieldNode; x: number; y: number };

/** Wie weit eine Blase um ihre Ruhelage treibt (Pixel). */
export const DRIFT = 3.2;

/**
 * Ein Schritt der Bewegung: jede Blase treibt sanft um ihre Ruhelage, eine gezogene folgt dem
 * Zeiger, die anderen machen Platz. `time` in Millisekunden, `drift` 0 für „weniger Bewegung“.
 * Antwort: die größte Bewegung dieses Schritts (für „steht alles still?“).
 */
export function step(nodes: FieldNode[], size: FieldSize, time: number, drag: FieldDrag | null, drift: number = DRIFT): number {
  let moving = 0;
  for (const node of nodes) {
    const vx = (node.x - node.px) * 0.9;
    const vy = (node.y - node.py) * 0.9;
    node.px = node.x;
    node.py = node.y;
    if (drag && drag.node === node) {
      node.x += (drag.x - node.x) * 0.34;
      node.y += (drag.y - node.y) * 0.34;
    } else {
      const goalX = node.hx + drift * Math.sin(time * node.w1 + node.p1);
      const goalY = node.hy + drift * Math.cos(time * node.w2 + node.p2);
      node.x += vx + (goalX - node.x) * 0.02;
      node.y += vy + (goalY - node.y) * 0.02;
    }
    moving = Math.max(moving, Math.abs(node.x - node.px) + Math.abs(node.y - node.py));
  }
  solve(nodes, size, 5, drag ? drag.node : null);
  return moving;
}

/* ─────────────────────────────── Text in einer Kugel ─────────────────────────────── */

/** Misst die Breite eines Textes in einer Schrift (CSS-Kurzschreibweise `font`). */
export type Measure = (text: string, font: string) => number;

/** Breite der Sehne eines Kreises (Radius R) im Streifen zwischen den Höhen a und b (ab Mitte). */
export function chordAt(radius: number, a: number, b: number): number {
  const reach = Math.max(Math.abs(a), Math.abs(b));
  return reach >= radius ? 0 : 2 * Math.sqrt(radius * radius - reach * reach);
}

export type LensLine = {
  words: string[];
  width: number;
  room: number;
  /** die Zeile endet mit einem Trennstrich: das Wort läuft in der nächsten Zeile weiter */
  hyphenated?: boolean;
  /** die Zeile endet mitten in einer Adresse – ohne Trennstrich läuft sie in der nächsten Zeile weiter */
  joined?: boolean;
  /** am Zeilenende steht der Anfang eines Wortes, das in keine Zeile passt: vor „…“ darf es unvollständig bleiben */
  oversize?: boolean;
};
export type LensResult = {
  lines: LensLine[];
  /** wie viele Wörter zu lesen sind; ein mitten im Wort gekürztes zählt mit seinem Anteil */
  shown: number;
  cut: boolean;
  /** gekürzt wurde mitten in einem Wort: die Auslassungspunkte stehen ohne Abstand („Donaudampf…“) */
  tight?: boolean;
};

const ELLIPSIS = "\u00a0…";

const VOWELS = "aeiouyäöüAEIOUYÄÖÜ";
/** Buchstabenpaare, die zusammen einen Laut bilden und nie getrennt werden. */
const UNBREAKABLE = new Set(["ch", "ck", "sc", "ph", "th", "pf", "qu", "sh"]);

function isLetter(char: string | undefined): char is string {
  return char !== undefined && /\p{L}/u.test(char);
}
function isConsonant(char: string | undefined): boolean {
  return isLetter(char) && !VOWELS.includes(char);
}

/**
 * Stellen, an denen ein langes Wort getrennt werden darf (Index des ersten Zeichens nach dem
 * Trennstrich). Bewusst vorsichtig und ohne Wörterbuch: nur zwischen zwei Konsonanten, wenn
 * danach ein Vokal folgt („Aufmerk-samkeit“, „Sprach-modell“), nie in „ch“, „ck“ und
 * ähnlichen Paaren, nie nach drei Konsonanten in Folge, und beide Teile haben mindestens vier
 * Zeichen. Lieber keine Trennung als eine falsche.
 */
export function softBreaks(word: string): number[] {
  const chars = Array.from(word);
  const points: number[] = [];
  for (let index = 4; index <= chars.length - 4; index++) {
    const left = chars[index - 1];
    const right = chars[index];
    const after = chars[index + 1];
    if (!isConsonant(left) || !isConsonant(right) || !isLetter(after) || isConsonant(after)) continue;
    if (UNBREAKABLE.has((left! + right!).toLowerCase())) continue;
    if (isConsonant(chars[index - 2]) && isConsonant(chars[index - 3])) continue;
    points.push(index);
  }
  return points;
}

/**
 * Weitere Trennstellen für den Notfall – ein Wort, das in keine Zeile passt: nach einem Vokal,
 * vor einem einzelnen Konsonanten (oder „ch“, „sch“, „ck“ …), dem ein Vokal folgt
 * („Grundglei-chungen“, „Verei-nigung“). An einer Wortfuge kann das danebenliegen
 * („Hau-saufgabe“) – deshalb nur dort, wo sonst vom Gedanken nichts zu lesen wäre.
 */
export function looseBreaks(word: string): number[] {
  const chars = Array.from(word);
  const isVowel = (char: string | undefined) => isLetter(char) && !isConsonant(char);
  const points: number[] = [];
  for (let index = 3; index <= chars.length - 3; index++) {
    if (!isVowel(chars[index - 1]) || !isConsonant(chars[index])) continue;
    const three = chars.slice(index, index + 3).join("").toLowerCase();
    const sound = three === "sch" ? 3 : UNBREAKABLE.has(three.slice(0, 2)) ? 2 : 1;
    if (isVowel(chars[index + sound])) points.push(index);
  }
  return points;
}

/** Zeichen, nach denen eine Adresse umbrechen darf. */
const SEPARATORS = "/.?&=_-:#%+@~";
/** Jedes Stück eines gebrochenen Wortes hat mindestens so viele Zeichen. */
const MIN_PIECE = 2;

/** Adresse, Kennung, etwas mit Ziffern: hier wäre ein Trennstrich falsch, er sähe aus wie ein Teil davon. */
function isTechnical(word: string): boolean {
  return /[/\\@_=&#%]|\d|\p{L}\.\p{L}/u.test(word);
}

/**
 * Der Notfall: `word` passt in keine Zeile und beginnt eine Zeile der Breite `room`. Wo bricht es?
 * Ein Wort an einer Silbenfuge, wenn die Zeile dabei nicht halb leer bleibt, sonst nach so vielen
 * Zeichen, wie passen – mit Trennstrich. Eine Adresse nach einem ihrer Trennzeichen, ohne Strich.
 */
function forcedBreak(word: string, room: number, font: string, measure: Measure): { at: number; hyphen: boolean } | null {
  const chars = Array.from(word);
  const head = (at: number, hyphen: boolean) => measure(chars.slice(0, at).join("") + (hyphen ? "-" : ""), font);
  // Wie viele Zeichen fasst die Zeile? Die Breite wächst mit der Länge: Suche durch Halbieren.
  let limit = 0;
  let high = chars.length - MIN_PIECE;
  while (limit < high) {
    const middle = Math.ceil((limit + high) / 2);
    if (head(middle, false) <= room) limit = middle;
    else high = middle - 1;
  }
  if (limit < MIN_PIECE) return null;
  if (isTechnical(word)) {
    for (let at = limit; at >= Math.max(MIN_PIECE, limit / 2); at--) {
      if (SEPARATORS.includes(chars[at - 1]!)) return { at, hyphen: false };
    }
    return { at: limit, hyphen: false };
  }
  const joints = [...new Set([...softBreaks(word), ...looseBreaks(word)])].sort((a, b) => b - a);
  const joint = joints.find((at) => at <= limit && at >= limit / 2 && head(at, true) <= room);
  if (joint !== undefined) return { at: joint, hyphen: true };
  for (let at = limit; at >= MIN_PIECE; at--) {
    const hyphen = isLetter(chars[at - 1]) && isLetter(chars[at]);
    if (hyphen && UNBREAKABLE.has((chars[at - 1]! + chars[at]!).toLowerCase())) continue;
    if (head(at, hyphen) <= room) return { at, hyphen };
  }
  return null;
}

/**
 * Setzt Wörter in Zeilen vorgegebener Breiten. Ein Wort, das in keine Zeile passt, wird wenn
 * möglich getrennt. Passt nicht alles, wird – wenn erlaubt – die letzte Zeile gekürzt und
 * bekommt „…“; sonst ist die Antwort null.
 *
 * `breakAnywhere`: Ein Wort, das breiter ist als jede Zeile und sich an den vorsichtigen Stellen
 * nicht trennen lässt (eine Adresse, ein Wort aus sechzig Buchstaben), bricht dann trotzdem
 * (siehe `forcedBreak`) – sonst endete der Text vor ihm, und begänne er damit, stünde gar nichts da.
 */
export function lensLines(words: string[], font: string, widths: number[], allowCut: boolean, measure: Measure, breakAnywhere = false): LensResult | null {
  const space = measure(" ", font);
  const ellipsis = measure(ELLIPSIS, font);
  const widest = Math.max(0, ...widths);
  const queue = [...words];
  const lines: LensLine[] = [];
  let index = 0;
  let stuck = false;
  // Vom Wort an der Stelle `index`: wie viele Zeichen schon in früheren Zeilen stehen – und ob es in keine Zeile passt.
  let placed = 0;
  let oversize = false;
  for (let line = 0; line < widths.length && index < queue.length; line++) {
    const room = widths[line]!;
    const current: string[] = [];
    let width = 0;
    let hyphenated = false;
    let joined = false;
    while (index < queue.length) {
      const word = queue[index]!;
      const wordWidth = measure(word, font);
      if (placed === 0) oversize = wordWidth > widest;
      const next = current.length ? width + space + wordWidth : wordWidth;
      if (next <= room) {
        current.push(word);
        width = next;
        index++;
        placed = 0;
        continue;
      }
      // Passt das Wort auch in die nächste Zeile nicht, hilft nur Trennen.
      const nextRoom = widths[line + 1] ?? 0;
      if (wordWidth > nextRoom || current.length === 0) {
        const chars = Array.from(word);
        const before = current.length ? width + space : 0;
        let point: { at: number; hyphen: boolean } | null = null;
        if (breakAnywhere && current.length === 0 && wordWidth > widest) point = forcedBreak(word, room, font, measure);
        if (!point) {
          const at = softBreaks(word)
            .reverse()
            .find((candidate) => before + measure(`${chars.slice(0, candidate).join("")}-`, font) <= room);
          if (at !== undefined) point = { at, hyphen: true };
        }
        if (point) {
          const head = chars.slice(0, point.at).join("") + (point.hyphen ? "-" : "");
          current.push(head);
          width = before + measure(head, font);
          queue[index] = chars.slice(point.at).join("");
          placed += point.at;
          hyphenated = point.hyphen;
          joined = !point.hyphen;
        }
      }
      break;
    }
    if (current.length === 0) {
      // Hier geht es nicht weiter: mit dem enden, was bisher steht.
      stuck = true;
      break;
    }
    lines.push({ words: current, width, room, hyphenated, joined, oversize: (hyphenated || joined) && oversize });
  }
  if (lines.length === 0) return null;
  const cut = stuck || index < queue.length;
  let shown = index;
  let tight = false;
  if (cut) {
    if (!allowCut) return null;
    const last = lines[lines.length - 1]!;
    if (last.oversize) {
      // Die Zeile endet mit dem Anfang eines Wortes, das in keine Zeile passt: Es bricht hier mit „…“ ab –
      // ein ganzes Wort davor gibt es womöglich gar nicht.
      const head = last.words.pop()!;
      const chars = Array.from(last.hyphenated ? head.slice(0, -1) : head);
      const dropped = chars.length;
      const lead = last.words.length ? `${last.words.join(" ")} ` : "";
      while (chars.length > 1 && measure(`${lead}${chars.join("")}…`, font) > last.room) chars.pop();
      const closed = `${lead}${chars.join("")}…`;
      if (measure(closed, font) <= last.room) {
        last.words.push(chars.join(""));
        last.width = measure(closed, font);
        tight = true;
        const visible = placed - (dropped - chars.length);
        shown = index + visible / (placed + Array.from(queue[index] ?? "").length);
      }
    }
    if (!tight) {
      // Vor dem „…“ steht kein halbes Wort.
      while (last.words.length && (last.words[last.words.length - 1]!.endsWith("-") || measure(last.words.join(" "), font) + ellipsis > last.room)) {
        last.words.pop();
        index--;
      }
      if (last.words.length === 0) return null;
      last.words[last.words.length - 1] = last.words[last.words.length - 1]!.replace(/[,;:–]$/, "");
      last.width = measure(last.words.join(" "), font) + ellipsis;
      shown = index;
    }
    last.hyphenated = false;
    last.joined = false;
  }
  return { lines, shown, cut, tight };
}

export type BubbleContent = {
  /** Name über dem Text, z. B. „H. Brandt“ */
  who: string;
  /** der Gedanke, die Beschreibung der Aufnahme oder der Titel des Essays */
  text: string;
  /** Zeile zwischen Name und Text: Wellenform oder Zeichen plus Dauer bzw. Lesezeit */
  media: { wave: boolean; label: string } | null;
};

export type BubbleFonts = { thought: string; ui: string };

/** Kleinste Schrift in einer Blase: darunter ist am Telefon nichts mehr zu lesen. */
export const BUBBLE_TYPE = { min: 12 } as const;

export type BubbleFit = {
  textSize: number;
  lineHeight: number;
  /** Name, wie er in der Blase steht: ganz („H. Brandt“), nur der Nachname oder leer (kein Platz) */
  who: string;
  whoSize: number;
  whoLineHeight: number;
  whoGap: number;
  /** Höhe der Medienzeile und ihr Abstand zum Text (0 ohne Medienzeile) */
  mediaHeight: number;
  mediaGap: number;
  /** Schriftgröße von Dauer bzw. Lesezeit – und ob sie neben dem Zeichen Platz hat */
  mediaSize: number;
  mediaLabel: boolean;
  /** Zahl der Balken der kleinen Wellenform */
  bars: number;
  /** fertige Zeilen; die letzte trägt „…“, wenn gekürzt wurde. Leer, wenn kein Wort passt. */
  lines: string[];
  /** je Zeile: endet sie mit einem Trennstrich, weil das Wort in der nächsten weiterläuft? */
  hyphenated: boolean[];
  /** je Zeile: läuft sie ohne Trennstrich und ohne Leerzeichen in die nächste (Adresse)? */
  joined: boolean[];
  cut: boolean;
};

/**
 * Text in einer Blase vom Radius `r`: oben der Name, dann (bei Aufnahmen) die Medienzeile,
 * dann so viele Wörter, wie die Sehnen des Kreises fassen, zuletzt „…“.
 *
 * Nichts wird kleiner als 12 px gesetzt. Reicht der Platz nicht für Name, Dauer und wenigstens
 * zwei Zeilen des Gedankens, fällt zuerst das Beiwerk weg – erst der Anfangsbuchstabe des
 * Vornamens, dann die Dauer, dann der Name: der Gedanke selbst bleibt lesbar. Wer geschrieben
 * hat, steht weiter in der Beschriftung der Blase (`bubbleName`).
 *
 * Eine Blase bleibt nie leer: Ein Wort, das in keine Zeile passt, bricht an beliebiger Stelle,
 * statt den Text vor sich zu beenden; und hat gar kein Wort Platz, steht wenigstens der Name da.
 */
export function fitBubble(r: number, content: BubbleContent, fonts: BubbleFonts, measure: Measure): BubbleFit {
  const inner = r - Math.max(7, r * 0.145);
  const textSize = Math.round(clamp(10.3 + (r - 42) * 0.112, BUBBLE_TYPE.min, 15.5) * 10) / 10;
  const lineHeight = Math.round(textSize * 1.19 * 2) / 2;
  const whoSize = BUBBLE_TYPE.min;
  const whoLineHeight = 15;
  const whoGap = textSize < 12.5 ? 2 : 3;
  const mediaSize = BUBBLE_TYPE.min;
  const mediaHeight = content.media ? 16 : 0;
  const mediaGap = content.media ? (textSize < 12.5 ? 3 : 4) : 0;
  const textFont = `400 ${textSize}px ${fonts.thought}`;
  const whoFont = `500 ${whoSize}px ${fonts.ui}`;
  const bars = r < 50 ? 8 : r < 60 ? 11 : 14;
  const glyphWidth = content.media ? (content.media.wave ? 11 + 5 + bars * 3 - 1.5 : 22) : 0;
  const labelWidth = content.media ? 5 + measure(content.media.label, `600 ${mediaSize}px ${fonts.ui}`) : 0;
  const words = content.text.split(" ").filter(Boolean);

  /** Bester Satz für diesen Namen (leer = ohne Namenszeile), mit oder ohne Dauer. */
  const attempt = (who: string, withLabel: boolean): LensResult | null => {
    const whoHeight = who ? whoLineHeight + whoGap : 0;
    const whoWidth = who ? measure(who, whoFont) + whoSize * 0.012 * who.length + 2 : 0;
    const mediaWidth = content.media ? glyphWidth + (withLabel ? labelWidth : 0) + 2 : 0;
    let best: { score: number; result: LensResult } | null = null;
    for (let count = 6; count >= 1; count--) {
      const height = whoHeight + (mediaHeight ? mediaHeight + mediaGap : 0) + count * lineHeight;
      const top = -height / 2;
      if (height > 2 * inner * 0.94) continue;
      if (who && chordAt(inner, top, top + whoLineHeight) < whoWidth) continue;
      let y = top + whoHeight;
      if (mediaHeight) {
        if (chordAt(inner, y, y + mediaHeight) < mediaWidth) continue;
        y += mediaHeight + mediaGap;
      }
      const widths: number[] = [];
      for (let line = 0; line < count; line++) widths.push(chordAt(inner, y + line * lineHeight, y + (line + 1) * lineHeight) - 2);
      const result = lensLines(words, textFont, widths, true, measure, true);
      if (!result) continue;
      const last = result.lines[result.lines.length - 1]!;
      // Ein einzelnes kurzes Wort vor dem „…“ sieht verloren aus: lieber eine Zeile weniger.
      const orphan = result.cut && result.lines.length > 1 && last.words.length === 1 && last.width < last.room * 0.62;
      const score = result.shown - (orphan ? 1.6 : 0) - result.lines.length * 0.01;
      if (!best || score > best.score) best = { score, result };
    }
    return best ? best.result : null;
  };

  // Von „alles“ bis „nur der Gedanke“. Die erste Fassung, die genug vom Gedanken zeigt, gilt.
  const surname = content.who.includes(" ") ? content.who.slice(content.who.lastIndexOf(" ") + 1) : "";
  const hasLabel = content.media !== null;
  const variants: Array<{ who: string; label: boolean }> = [{ who: content.who, label: hasLabel }];
  if (surname) variants.push({ who: surname, label: hasLabel });
  if (hasLabel) {
    variants.push({ who: content.who, label: false });
    if (surname) variants.push({ who: surname, label: false });
    variants.push({ who: "", label: true });
  }
  variants.push({ who: "", label: false });

  let chosen: { who: string; label: boolean; result: LensResult } | null = null;
  for (const variant of variants) {
    const result = attempt(variant.who, variant.label);
    if (!result) continue;
    const enough = !result.cut || result.lines.length >= 2;
    if (enough) {
      chosen = { who: variant.who, label: variant.label, result };
      break;
    }
    if (!chosen || result.shown > chosen.result.shown) chosen = { who: variant.who, label: variant.label, result };
  }

  // Kein Wort hat Platz (leerer Text, winzige Blase): dann steht wenigstens da, von wem es ist.
  let alone: { who: string; label: boolean } | null = null;
  if (!chosen) {
    alone =
      variants.find((variant) => {
        if (!variant.who) return false;
        const whoWidth = measure(variant.who, whoFont) + whoSize * 0.012 * variant.who.length + 2;
        const height = whoLineHeight + (mediaHeight ? whoGap + mediaHeight : 0);
        if (height > 2 * inner * 0.94 || chordAt(inner, -height / 2, -height / 2 + whoLineHeight) < whoWidth) return false;
        const mediaWidth = content.media ? glyphWidth + (variant.label ? labelWidth : 0) + 2 : 0;
        return !mediaHeight || chordAt(inner, height / 2 - mediaHeight, height / 2) >= mediaWidth;
      }) ?? null;
  }

  const result = chosen ? chosen.result : null;
  const lines = result ? result.lines.map((line, index) => line.words.join(" ") + (result.cut && index === result.lines.length - 1 ? (result.tight ? "…" : ELLIPSIS) : "")) : [];
  return {
    textSize,
    lineHeight,
    who: chosen ? chosen.who : alone ? alone.who : "",
    whoSize,
    whoLineHeight,
    whoGap,
    mediaHeight,
    mediaGap,
    mediaSize,
    mediaLabel: chosen ? chosen.label : alone ? alone.label : false,
    bars,
    lines,
    hyphenated: result ? result.lines.map((line) => line.hyphenated === true) : [],
    joined: result ? result.lines.map((line) => line.joined === true) : [],
    cut: result ? result.cut : words.length > 0,
  };
}

/* ─────────────────────────────── Essay-Umschlag ─────────────────────────────── */

export type Ring = { r: number; opacity: number };
export type RingSet = { cx: number; cy: number; rings: Ring[] };

/**
 * Newtonsche Ringe: der Radius wächst mit der Wurzel der Ringnummer, die Ringe rücken also
 * nach außen zusammen. Mittelpunkt und Dichte schwanken leicht je `seed` (z. B. Titel des
 * Essays) – jeder Umschlag ist eigen und bleibt doch immer derselbe.
 */
export function newtonRings(seed: string, width: number, height: number, options: { k?: number; cx?: number; cy?: number } = {}): RingSet {
  const random = seededRandom(seed || "rings");
  const k = (options.k ?? 30) * (0.94 + random() * 0.12);
  const cx = width * ((options.cx ?? 0.8) + (random() - 0.5) * 0.06);
  const cy = height * ((options.cy ?? 0.2) + (random() - 0.5) * 0.06);
  const reach = Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy));
  const rings: Ring[] = [];
  for (let n = 1; n < 400; n++) {
    const radius = k * Math.sqrt(n);
    const gap = k * (Math.sqrt(n + 1) - Math.sqrt(n));
    if (radius > reach || gap < 2.3) break;
    rings.push({ r: Math.round(radius * 100) / 100, opacity: Math.round(Math.max(0.1, 0.6 - (radius / reach) * 0.46) * 100) / 100 });
  }
  return { cx: Math.round(cx * 10) / 10, cy: Math.round(cy * 10) / 10, rings };
}

/* ─────────────────────────────── Themen-Blasen ─────────────────────────────── */

/** Durchmesser der Themen-Blasen je Größe: kleinste, größte. */
export const TOPIC_BUBBLE = { s: { min: 76, max: 104 }, m: { min: 96, max: 136 }, l: { min: 108, max: 156 } } as const;

/**
 * Durchmesser einer Themen-Blase: wächst mit der Wurzel der Aktivität im Verhältnis zum
 * regsten Thema. Ein langes Wort im Namen braucht eine Mindestgröße, damit es hineinpasst.
 */
export function topicBubbleSize(activity: number, maxActivity: number, name: string, size: keyof typeof TOPIC_BUBBLE = "m"): number {
  const { min, max } = TOPIC_BUBBLE[size];
  const share = maxActivity > 0 ? Math.sqrt(clamp(activity / maxActivity, 0, 1)) : 0;
  const longestWord = name.split(/[\s-]+/).reduce((longest, word) => Math.max(longest, Array.from(word).length), 0);
  const letter = size === "s" ? 6.9 : size === "l" ? 8.5 : 7.6;
  const needed = Math.ceil((longestWord * letter) / 0.8);
  return Math.round(Math.max(min + (max - min) * share, Math.min(needed, max + 8)));
}
