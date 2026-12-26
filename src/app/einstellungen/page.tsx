import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { AvatarEditor } from "@/components/account/avatar-editor";
import { deviceHint } from "@/components/account/logic";
import { ProfileForm } from "@/components/account/profile-form";
import { ResendVerification } from "@/components/account/resend-verification";
import { ChangePasswordForm, DeleteAccount, SessionList, type SessionItem } from "@/components/account/security";
import { Page } from "@/components/shell/page";
import { ThemeSwitch } from "@/components/shell/theme";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { site } from "@/config/site";
import { formatDate, formatDateTime, isoDate, plural, relativeTime } from "@/lib/format";
import { listSessions } from "@/server/auth/session";
import { requireViewer } from "@/server/auth/viewer";
import { MAIL_LOGGED_FOR_MODERATION, MAIL_NOT_SET_UP, mailCanBeSent, mailIsLoggedForModeration } from "@/server/mail";
import { getOwnProfile } from "@/server/people";
import { followedTopicIds } from "@/server/topics";

export const metadata: Metadata = {
  title: "Einstellungen",
  description: "Profil, Konto, Darstellung, Themen und Sicherheit deines Kontos.",
  alternates: { canonical: "/einstellungen" },
  robots: { index: false },
};

const sections = [
  { id: "profil", label: "Profil" },
  { id: "konto", label: "Konto" },
  { id: "darstellung", label: "Darstellung" },
  { id: "themen", label: "Themen" },
  { id: "sicherheit", label: "Sicherheit" },
  { id: "loeschen", label: "Konto löschen" },
] as const;

function Section({ id, title, lead, children }: { id: (typeof sections)[number]["id"]; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section className="settings__section" id={id} aria-labelledby={`${id}-titel`}>
      <header className="settings__head">
        <h2 className="settings__title" id={`${id}-titel`}>
          {title}
        </h2>
        {lead ? <p className="form__note">{lead}</p> : null}
      </header>
      {children}
    </section>
  );
}

export default async function SettingsPage() {
  const viewer = await requireViewer("/einstellungen");
  const profile = getOwnProfile(viewer.id);
  if (!profile) notFound();

  const sessions: SessionItem[] = listSessions(viewer.id).map((session) => ({
    id: session.id,
    device: deviceHint(session.userAgent),
    lastUsed: relativeTime(session.lastUsedAt),
    lastUsedIso: isoDate(session.lastUsedAt),
    lastUsedExact: formatDateTime(session.lastUsedAt),
    since: formatDate(session.createdAt),
    current: session.id === viewer.sessionId,
  }));
  // Dieses Gerät zuerst, dann nach letzter Benutzung.
  sessions.sort((a, b) => Number(b.current) - Number(a.current));
  const topicCount = followedTopicIds(viewer.id).length;
  const verified = profile.emailVerifiedAt !== null;
  const hasPicture = profile.avatarVersion !== null;
  const canSend = mailCanBeSent();
  const loggedForModeration = mailIsLoggedForModeration();

  return (
    <Page title="Einstellungen" width="text" className="page--settings">
      <nav className="settings__nav" aria-label="Abschnitte der Einstellungen">
        <ul>
          {sections.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`}>{section.label}</a>
            </li>
          ))}
        </ul>
      </nav>

      <Section id="profil" title="Profil" lead="So sehen dich andere.">
        <AvatarEditor hasPicture={hasPicture}>
          <Avatar name={profile.displayName} userId={viewer.id} avatarVersion={profile.avatarVersion} size={72} />
        </AvatarEditor>
        <ProfileForm initial={{ displayName: profile.displayName, tagline: profile.tagline, bio: profile.bio, website: profile.website }} />
        <p className="form__note account-links">
          <Link className="link" href={`/koepfe/${profile.username}`}>
            Dein Profil ansehen
          </Link>
        </p>
      </Section>

      <Section id="konto" title="Konto">
        <dl className="settings__facts">
          <div>
            <dt>Benutzername</dt>
            <dd>@{profile.username}</dd>
          </div>
          <div>
            <dt>E-Mail-Adresse</dt>
            <dd>
              <span className="settings__email">{profile.email}</span>
              {verified ? <Badge>Bestätigt</Badge> : <Badge>Noch nicht bestätigt</Badge>}
            </dd>
          </div>
          <div>
            <dt>Dabei seit</dt>
            <dd>{formatDate(profile.createdAt)}</dd>
          </div>
        </dl>
        {verified ? null : (
          <div className="settings__verify">
            {/* Im Betrieb ohne Mailversand: nichts behaupten, was nicht stimmt. Der Knopf bleibt nur,
                solange er jemandem nützt – für die Adressen der Moderation steht der Link im Protokoll. */}
            <p className="form__note">
              {canSend
                ? "Wir haben dir einen Bestätigungslink geschickt. Ohne bestätigte Adresse kannst du dein Passwort nicht sicher zurücksetzen."
                : `${MAIL_NOT_SET_UP} Bis dahin lässt sich deine Adresse nicht bestätigen und dein Passwort nicht zurücksetzen.${loggedForModeration ? ` ${MAIL_LOGGED_FOR_MODERATION}` : ""}`}
            </p>
            {canSend || loggedForModeration ? <ResendVerification /> : null}
          </div>
        )}
        <p className="form__note">Benutzername und E-Mail-Adresse lassen sich hier nicht ändern. Die E-Mail-Adresse sehen andere nicht.</p>
      </Section>

      <Section id="darstellung" title="Darstellung" lead="Hell, dunkel oder so, wie dein Gerät es vorgibt.">
        <ThemeSwitch className="settings__theme" />
      </Section>

      <Section
        id="themen"
        title="Themen"
        lead={
          topicCount === 0
            ? "Du folgst noch keinem Thema. Aus deinen Themen entsteht „Für dich“ im Denkraum."
            : `Du folgst ${plural(topicCount, "Thema", "Themen")}. Daraus entsteht „Für dich“ im Denkraum.`
        }
      >
        <div className="form__actions">
          <LinkButton href="/willkommen">Themen wählen</LinkButton>
        </div>
      </Section>

      <Section id="sicherheit" title="Sicherheit">
        <h3 className="sectionlabel">Passwort ändern</h3>
        <ChangePasswordForm username={profile.username} />
        <h3 className="sectionlabel settings__sub">Angemeldete Geräte</h3>
        <p className="form__note">Die Bezeichnung ist ein Hinweis aus den Angaben des Browsers. Erkennst du ein Gerät nicht, melde es ab und ändere dein Passwort.</p>
        <SessionList sessions={sessions} />
      </Section>

      <Section id="loeschen" title="Konto löschen">
        <p className="form__note">Mit deinem Konto verschwindet bei {site.name} alles, was du erstellt hast, und zwar endgültig:</p>
        <ul className="settings__removed">
          <li>dein Profil mit Profilbild</li>
          <li>deine Thinkles, Essays, Entwürfe und Antworten samt Audio- und Videoaufnahmen</li>
          <li>von dir freigegebene Beiträge von KI-Agenten</li>
          <li>deine Resonanz, deine Bibliothek, wem und welchen Themen du folgst, deine Mitteilungen</li>
        </ul>
        <p className="form__note">Antworten anderer auf deine Beiträge bleiben stehen, ohne den ursprünglichen Beitrag.</p>
        <div className="form__actions">
          <DeleteAccount username={profile.username} />
        </div>
      </Section>
    </Page>
  );
}
