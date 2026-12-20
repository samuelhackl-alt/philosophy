"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

type NavLinkProps = {
  href: string;
  className?: string;
  children: ReactNode;
  /** nur bei genau dieser Adresse als aktuell markieren (Standard: auch bei Unterseiten) */
  exact?: boolean;
  /** Adresse, bei der dieser Link NICHT als aktuell gilt (z. B. das eigene Profil unter „Köpfe“) */
  except?: string;
  "aria-label"?: string;
};

/** Der kleine Punkt, solange die Zielseite lädt. Muss innerhalb des Links stehen. */
function Pending() {
  const { pending } = useLinkStatus();
  return <span className="navpending" data-on={pending ? "" : undefined} aria-hidden="true" />;
}

/**
 * Link der Navigation. Markiert das aktuelle Ziel mit aria-current ("page" auf der Seite
 * selbst, "true" auf ihren Unterseiten) und zeigt nach dem Antippen, dass geladen wird.
 */
export function NavLink({ href, className, children, exact = false, except, ...rest }: NavLinkProps) {
  const pathname = usePathname();
  let current: "page" | "true" | undefined;
  if (pathname === href) current = "page";
  else if (!exact && href !== "/" && pathname.startsWith(`${href}/`) && pathname !== except) current = "true";
  return (
    <Link href={href} className={className} aria-current={current} {...rest}>
      {children}
      <Pending />
    </Link>
  );
}
