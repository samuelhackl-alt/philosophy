/**
 * Ein kleiner, strenger Prüfer für XML 1.0 (ohne DTD, ohne Namensräume): liest ein Dokument so,
 * wie es ein Feed-Leser tut, und wirft beim ersten Verstoß. Er prüft, was bei uns schiefgehen
 * kann: verbotene Zeichen, kaputte Verweise (&…;), Attribute, Verschachtelung der Elemente.
 */
export type XmlElement = { name: string; attributes: Record<string, string>; children: XmlElement[]; text: string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Die Zeichen, die XML 1.0 erlaubt (Produktion „Char“). */
function isXmlChar(code: number): boolean {
  return code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
}

function decode(raw: string, where: string): string {
  if (raw.includes("<")) throw new Error(`XML: „<“ ohne Maskierung in ${where}`);
  return raw.replace(/&([^;&]*);?/g, (whole, name: string) => {
    if (!whole.endsWith(";")) throw new Error(`XML: „&“ ohne Maskierung in ${where}`);
    if (name in ENTITIES) return ENTITIES[name]!;
    const numeric = /^#(?:x([0-9a-fA-F]+)|([0-9]+))$/.exec(name);
    const code = numeric ? Number.parseInt(numeric[1] ?? numeric[2]!, numeric[1] ? 16 : 10) : Number.NaN;
    if (!numeric || !isXmlChar(code)) throw new Error(`XML: unbekannter Verweis ${whole} in ${where}`);
    return String.fromCodePoint(code);
  });
}

export function parseXml(source: string): XmlElement {
  let line = 1;
  for (let index = 0; index < source.length; index++) {
    const code = source.codePointAt(index)!;
    if (!isXmlChar(code)) throw new Error(`XML: Zeichen U+${code.toString(16).toUpperCase().padStart(4, "0")} ist nicht erlaubt (Zeile ${line})`);
    if (code === 0xa) line++;
    if (code > 0xffff) index++;
  }

  const body = source.replace(/^\uFEFF?<\?xml [^?]*\?>\s*/, "");
  const root: XmlElement = { name: "#document", attributes: {}, children: [], text: "" };
  const stack: XmlElement[] = [root];
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
  let position = 0;

  while (position < body.length) {
    const open = body.indexOf("<", position);
    const text = body.slice(position, open === -1 ? body.length : open);
    stack[stack.length - 1]!.text += decode(text, `<${stack[stack.length - 1]!.name}>`);
    if (open === -1) break;
    tag.lastIndex = open;
    const match = tag.exec(body);
    if (!match) throw new Error(`XML: kein gültiges Element bei „${body.slice(open, open + 40)}“`);
    position = tag.lastIndex;
    const [, closing, name, rawAttributes, selfClosing] = match as unknown as [string, string, string, string, string];
    if (closing) {
      const current = stack.pop()!;
      if (current.name !== name || stack.length === 0) throw new Error(`XML: </${name}> schließt <${current.name}>`);
      continue;
    }
    const attributes: Record<string, string> = {};
    for (const attribute of rawAttributes.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      if (attribute[1]! in attributes) throw new Error(`XML: Attribut ${attribute[1]} doppelt in <${name}>`);
      attributes[attribute[1]!] = decode(attribute[2] ?? attribute[3] ?? "", `<${name} ${attribute[1]}>`);
    }
    const element: XmlElement = { name, attributes, children: [], text: "" };
    stack[stack.length - 1]!.children.push(element);
    if (!selfClosing) stack.push(element);
  }

  if (stack.length !== 1) throw new Error(`XML: <${stack[stack.length - 1]!.name}> wird nicht geschlossen`);
  if (root.children.length !== 1 || root.text.trim() !== "") throw new Error("XML: genau ein Wurzelelement erwartet");
  return root.children[0]!;
}

/** Alle Nachfahren mit diesem Namen, in der Reihenfolge des Dokuments. */
export function findAll(element: XmlElement, name: string): XmlElement[] {
  return element.children.flatMap((child) => [...(child.name === name ? [child] : []), ...findAll(child, name)]);
}
