/**
 * Zeichnet das Vorschaubild für geteilte Links (og:image) neu: 1200 × 630, Name und Leitsatz aus
 * `site.name` und `site.claim` (src/config/site.ts), Schriften aus public/fonts, Farben aus den
 * Tokens (src/styles/tokens.css, helle Fassung). Nach dem Umbenennen der Plattform einmal ausführen:
 *
 *   npm run og
 *
 * Das Bild entsteht in einem Browser ohne Fenster (Playwright, nur für die Entwicklung installiert) und
 * wird als JPEG gespeichert: Die weichen Verläufe der Blasen wären als PNG rund 500 kB groß, als JPEG
 * bleiben sie deutlich unter 150 kB. Der Pfad des Bildes steht in src/lib/share.ts (`shareImage`).
 */
import fs from "node:fs";
import path from "node:path";

import { chromium } from "@playwright/test";

import { site } from "@/config/site";
import { shareImage } from "@/lib/share";

const ROOT = path.resolve(import.meta.dirname, "..");
const TARGET = path.join(ROOT, "public", shareImage.url);
/** Obergrenze für die Datei. Darüber senkt das Skript die Qualität schrittweise. */
const MAX_BYTES = 150_000;
const QUALITIES = [90, 86, 82, 78, 74, 70];

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Eine Schriftdatei aus public/fonts als eingebettete Adresse – die Seite lädt nichts von außen. */
function fontFace(family: string, weight: string, file: string): string {
  const data = fs.readFileSync(path.join(ROOT, "public", "fonts", file)).toString("base64");
  return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};src:url("data:font/woff2;base64,${data}") format("woff2");}`;
}

/** Helle Fassung eines Farb-Tokens, z. B. tokenColor("--ink") → "#0f141b". */
function tokenColor(name: string): string {
  const css = fs.readFileSync(path.join(ROOT, "src", "styles", "tokens.css"), "utf8");
  const match = new RegExp(`${name}:\\s*var\\(--L,\\s*(#[0-9a-fA-F]{6})\\)`).exec(css);
  if (!match?.[1]) throw new Error(`Farbe ${name} steht nicht in src/styles/tokens.css.`);
  return match[1];
}

function pageHtml(): string {
  const ink = tokenColor("--ink");
  const ink2 = tokenColor("--ink-2");
  const space = tokenColor("--space");
  const surface = tokenColor("--surface");
  const accent = tokenColor("--accent");
  // Eine Blase aus Glas: heller Kern, feiner Rand, weicher Schatten in ihrem eigenen Farbton.
  const bubble = (left: number, top: number, size: number, hue: number): string =>
    `<i class="b" style="left:${left}px;top:${top}px;width:${size}px;height:${size}px;--h:${hue}"></i>`;
  return `<!doctype html>
<html lang="${site.language}">
<head>
<meta charset="utf-8">
<style>
${fontFace("Inria Serif", "300", "inria-serif-latin-300-normal.woff2")}
${fontFace("Inria Serif", "300", "inria-serif-latin-ext-300-normal.woff2")}
${fontFace("Inria Serif", "400", "inria-serif-latin-400-normal.woff2")}
${fontFace("Inria Serif", "400", "inria-serif-latin-ext-400-normal.woff2")}
${fontFace("Host Grotesk", "300 800", "host-grotesk-latin-wght-normal.woff2")}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:1200px;height:630px;overflow:hidden}
body{position:relative;color:${ink};font-family:"Inria Serif",Georgia,serif;
  background:radial-gradient(900px 620px at 0% 100%,oklch(93% 0.03 285 / .75),transparent 70%),linear-gradient(135deg,${space},${surface} 70%)}
.brand{position:absolute;left:88px;top:78px;display:flex;align-items:center;gap:26px;max-width:560px}
.brand svg{flex:none;width:70px;height:70px}
.brand span{font-weight:400;font-size:62px;line-height:1.1;letter-spacing:-.012em;white-space:nowrap}
.claim{position:absolute;left:88px;bottom:136px;width:600px;font-weight:300;font-size:80px;line-height:1.08;letter-spacing:-.02em;text-wrap:balance}
.sub{position:absolute;left:88px;bottom:74px;color:${ink2};font:500 26px/1.2 "Host Grotesk",Arial,sans-serif;white-space:nowrap}
.sub b{margin:0 10px;color:${accent};font-weight:700}
.b{position:absolute;border-radius:50%;
  background:radial-gradient(circle at 34% 26%,rgba(255,255,255,.96),rgba(255,255,255,.55) 34%,oklch(92% 0.045 var(--h) / .9) 100%);
  box-shadow:inset 0 0 0 1.5px oklch(86% 0.06 var(--h) / .8),inset 0 -22px 46px -20px oklch(80% 0.08 var(--h) / .5),0 34px 54px -30px oklch(60% 0.09 var(--h) / .5)}
</style>
</head>
<body>
${bubble(774, 78, 330, 275)}${bubble(682, 352, 190, 310)}${bubble(1012, 404, 128, 165)}${bubble(679, 151, 82, 70)}${bubble(898, 487, 52, 235)}
<div class="brand">
  <svg viewBox="0 0 32 32" fill="none" stroke="${ink}" stroke-width="2.4" stroke-linecap="round"><circle cx="16" cy="16" r="12.4"/><path d="M9 13.6a7.4 7.4 0 0 1 4.5-4.7"/></svg>
  <span>${escapeHtml(site.name)}</span>
</div>
<p class="claim">${escapeHtml(site.claim)}</p>
<p class="sub">Gedanken<b>·</b>Essays<b>·</b>Themen<b>·</b>Gespräche</p>
</body>
</html>`;
}

/**
 * Läuft im Browser (als Text übergeben: tsx schreibt Funktionen so um, dass sie dort nicht mehr laufen).
 * Wartet auf die Schriften und setzt einen zu langen Namen oder Leitsatz kleiner.
 */
const FIT_TEXT = `(async () => {
  await document.fonts.ready;
  function shrink(selector, fits, smallest) {
    const element = document.querySelector(selector);
    if (!element) return;
    let size = Number.parseFloat(getComputedStyle(element).fontSize);
    while (!fits(element) && size > smallest) {
      size -= 2;
      element.style.fontSize = size + "px";
    }
  }
  shrink(".brand span", (element) => element.getBoundingClientRect().right <= 648, 30);
  shrink(".claim", (element) => element.getBoundingClientRect().top >= 190 && element.scrollWidth <= element.clientWidth, 40);
})()`;

async function main(): Promise<void> {
  let browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    console.error("Das Vorschaubild braucht den Browser von Playwright, und der ist auf diesem Rechner nicht eingerichtet.");
    console.error("Einmal ausführen:  npx playwright install chromium");
    console.error("Danach noch einmal:  npm run og");
    console.error(`(Meldung des Browsers: ${error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error)})`);
    process.exit(1);
  }
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await page.setContent(pageHtml(), { waitUntil: "load" });
    // Erst zeichnen, wenn die Schriften da sind; lange Namen und Leitsätze werden kleiner gesetzt, nicht abgeschnitten.
    await page.evaluate(FIT_TEXT);
    let written: { quality: number; bytes: number } | null = null;
    for (const quality of QUALITIES) {
      const image = await page.screenshot({ type: "jpeg", quality });
      written = { quality, bytes: image.byteLength };
      if (image.byteLength <= MAX_BYTES) {
        fs.mkdirSync(path.dirname(TARGET), { recursive: true });
        fs.writeFileSync(TARGET, image);
        break;
      }
      written = null;
    }
    if (!written) {
      console.error(`Das Bild wird größer als ${Math.round(MAX_BYTES / 1000)} kB. Nichts geschrieben – bitte scripts/og.ts ansehen.`);
      process.exit(1);
    }
    console.log(`Vorschaubild geschrieben: ${path.relative(ROOT, TARGET)} (1200 × 630, ${Math.round(written.bytes / 1000)} kB, „${site.name} – ${site.claim}“).`);
  } finally {
    await browser.close();
  }
}

void main();
