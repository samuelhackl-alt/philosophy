"use client";

import { useRef, useState } from "react";

import { ReportDialog } from "@/components/report/report-button";
import { Icon } from "@/components/ui/icon";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { Menu, MenuButton } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";

type ProfileMenuProps = {
  profile: { id: string; username: string; displayName: string; isSelf: boolean };
  /** true für Gäste: „Melden“ öffnet die Einladung zum Konto */
  guest?: boolean;
};

/** Das Menü „Mehr“ eines Profils: Link kopieren und – bei anderen – Melden. */
export function ProfileMenu({ profile, guest = false }: ProfileMenuProps) {
  const toast = useToast();
  const askLogin = useLoginPrompt();
  const [reportOpen, setReportOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const path = `/koepfe/${profile.username}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      toast("Der Link liegt in deiner Zwischenablage.", { tone: "success" });
    } catch {
      toast("Der Link ließ sich nicht kopieren. Du findest ihn in der Adresszeile dieses Profils.", { tone: "error" });
    }
  }

  // Der Dialog steht neben dem Menü, nicht darin: ein geschlossenes <details> zeigt seinen
  // Inhalt nicht. Nach dem Schließen geht der Fokus zurück zum Knopf „Mehr“.
  function closeReport() {
    setReportOpen(false);
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body && active instanceof HTMLElement && active.offsetParent !== null) return;
      anchorRef.current?.previousElementSibling?.querySelector("summary")?.focus();
    });
  }

  return (
    <>
      <Menu label={`Mehr zum Profil von ${profile.displayName}`} trigger={<Icon name="mehr" />} triggerClassName="iconbtn">
        <MenuButton icon="link" onClick={() => void copyLink()}>
          Link kopieren
        </MenuButton>
        {profile.isSelf ? null : (
          <MenuButton icon="melden" onClick={() => (guest ? askLogin("Um etwas zu melden, brauchst du ein Konto.") : setReportOpen(true))}>
            Melden
          </MenuButton>
        )}
      </Menu>
      <span ref={anchorRef} hidden />
      {profile.isSelf ? null : <ReportDialog open={reportOpen} onClose={closeReport} targetType="user" targetId={profile.id} subject={`Profil von ${profile.displayName}`} />}
    </>
  );
}
