import { initials } from "@/lib/text";

import { cx, vars } from "./cx";
import { hashString } from "./seed";

/** Durchmesser in Pixeln. */
export type AvatarSize = 20 | 28 | 32 | 40 | 44 | 72 | 104;

/** Klasse je Größe (parts.css); 32 px ist die Grundgröße ohne Zusatz. */
const SIZE_CLASS: Record<AvatarSize, string | null> = {
  20: "avatar--xs",
  28: "avatar--s",
  32: null,
  40: "avatar--m",
  44: "avatar--l",
  72: "avatar--xl",
  104: "avatar--2xl",
};

type AvatarProps = {
  /** Anzeigename – daraus entstehen Anfangsbuchstaben, Farbton und Teilungswinkel */
  name: string;
  /** Für ein hochgeladenes Bild: die Kennung des Mitglieds … */
  userId?: string;
  /** … und die Änderungszeit des Bilds (`avatarVersion`); `null` = kein eigenes Bild */
  avatarVersion?: number | null;
  /** Durchmesser: 20, 28, 32 (Standard), 40, 44, 72 oder 104 px */
  size?: AvatarSize;
  /** Nur setzen, wenn der Name nicht ohnehin daneben steht; dann wird das Bild vorgelesen. */
  label?: string;
  className?: string;
};

/**
 * Profilbild. Ohne eigenes Foto: Anfangsbuchstaben auf einer matten, zweifarbigen Scheibe –
 * mit Absicht flach, damit sie nie mit einer Glasblase verwechselt wird. Farbton und Winkel
 * ergeben sich aus dem Namen und bleiben darum überall gleich.
 */
export function Avatar({ name, userId, avatarVersion, size = 32, label, className }: AvatarProps) {
  const hash = hashString(name);
  const style = vars({ "--ah": hash % 360, "--aa": `${100 + ((hash >>> 9) % 160)}deg` });
  const hasPicture = Boolean(userId) && avatarVersion !== null && avatarVersion !== undefined;
  return (
    <span
      className={cx("avatar", SIZE_CLASS[size], className)}
      style={style}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {hasPicture ? (
        // Das Bild kommt vom eigenen Server (/api/avatar) und ist schon auf 256 px verkleinert.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/avatar/${userId}?v=${avatarVersion}`} alt="" width={size} height={size} loading="lazy" decoding="async" />
      ) : size === 20 ? (
        // Auf der kleinsten Scheibe hat bei 12 px nur ein Buchstabe Platz: kürzen statt verkleinern.
        (Array.from(initials(name))[0] ?? "")
      ) : (
        initials(name)
      )}
    </span>
  );
}
