import type { ReactNode } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Icon } from "@/components/ui/icon";
import { Menu, MenuLabel, MenuLink, MenuSeparator } from "@/components/ui/menu";
import type { Viewer } from "@/server/auth/viewer";

import { LogoutForm } from "./logout-form";
import { ThemeSwitch } from "./theme";

type AccountMenuProps = {
  viewer: Viewer;
  /** Inhalt und Klasse des Auslösers (Profilbild in der oberen Leiste, Name in der Navigation) */
  trigger: ReactNode;
  /** Der Auslöser zeigt den Namen als Text: dann heißt er so, wie er aussieht (siehe <Menu>) */
  triggerHasText?: boolean;
  triggerClassName?: string;
  align?: "start" | "end";
  side?: "down" | "up";
  /** Ziele, die es am Mac schon in der Navigation gibt, weglassen */
  compact?: boolean;
};

/** Alles rund um das eigene Konto: Profil, eigene Inhalte, Einstellungen, Darstellung, Abmelden. */
export function AccountMenu({ viewer, trigger, triggerHasText, triggerClassName, align, side, compact = false }: AccountMenuProps) {
  return (
    <Menu label={`Konto von ${viewer.displayName}`} trigger={trigger} triggerHasText={triggerHasText} triggerClassName={triggerClassName} align={align} side={side}>
      <div className="menu__head">
        <Avatar name={viewer.displayName} userId={viewer.id} avatarVersion={viewer.avatarVersion} size={40} />
        <div>
          <span className="menu__name">{viewer.displayName}</span>
          <span className="menu__handle">@{viewer.username}</span>
        </div>
      </div>
      <MenuLink href={`/koepfe/${viewer.username}`} icon="profil">
        Dein Profil
      </MenuLink>
      {compact ? null : (
        <>
          <MenuLink href="/bibliothek" icon="bibliothek">
            Bibliothek
          </MenuLink>
          <MenuLink href="/entwuerfe" icon="entwuerfe">
            Entwürfe
          </MenuLink>
          <MenuLink href="/schreiben" icon="essay">
            Essay schreiben
          </MenuLink>
        </>
      )}
      <MenuLink href="/einstellungen" icon="einstellungen">
        Einstellungen
      </MenuLink>
      {viewer.isAdmin ? (
        <MenuLink href="/admin" icon="moderation">
          Moderation
        </MenuLink>
      ) : null}
      <MenuSeparator />
      <MenuLabel>Darstellung</MenuLabel>
      <ThemeSwitch className="menu__block" />
      <MenuSeparator />
      <LogoutForm />
    </Menu>
  );
}

/** Für Gäste am iPhone: Konto erstellen, Anmelden, Köpfe und die Darstellung. */
export function GuestMenu() {
  return (
    <Menu label="Menü" trigger={<Icon name="mehr" />} triggerClassName="iconbtn">
      <MenuLink href="/registrieren" icon="profil">
        Konto erstellen
      </MenuLink>
      <MenuLink href="/anmelden" icon="anmelden">
        Anmelden
      </MenuLink>
      <MenuLink href="/suche" icon="suche">
        Suche
      </MenuLink>
      <MenuSeparator />
      <MenuLabel>Darstellung</MenuLabel>
      <ThemeSwitch className="menu__block" />
    </Menu>
  );
}
