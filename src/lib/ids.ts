import { randomBytes, randomInt } from "node:crypto";

// Ohne leicht verwechselbare Zeichen (0/O, 1/l/I).
const ALPHABET = "23456789abcdefghijkmnpqrstuvwxyz";

/** Zufällige, URL-taugliche Kennung. 14 Zeichen = 70 Bit. */
export function newId(size = 14): string {
  let id = "";
  for (let index = 0; index < size; index++) id += ALPHABET[randomInt(ALPHABET.length)];
  return id;
}

/** Geheimer Zufallswert (256 Bit) für Sitzungen und Bestätigungslinks. */
export function newSecret(): string {
  return randomBytes(32).toString("base64url");
}
