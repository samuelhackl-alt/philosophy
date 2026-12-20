import { Notice } from "@/components/ui/notice";

/**
 * Entwicklungshilfe: solange kein Mailversand eingerichtet ist, liefert die Action den Link
 * aus der E-Mail mit. Im Betrieb kommt hier nie etwas an (siehe `devLinkFor` in den Actions).
 */
export function DevLink({ href, label }: { href: string | undefined; label: string }) {
  if (!href) return null;
  return (
    <Notice className="devlink">
      <p>
        <b>Entwicklungshilfe.</b> Es ist kein Mailversand eingerichtet, deshalb steht der Link aus der E-Mail hier. Im Betrieb kommt er nur per
        E-Mail.
      </p>
      <p>
        <a href={href} data-testid="dev-link">
          {label}
        </a>
      </p>
    </Notice>
  );
}
