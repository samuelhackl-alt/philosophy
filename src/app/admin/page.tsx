import type { Metadata } from "next";

import { AccountsArea } from "@/components/admin/accounts-area";
import { OperationsArea } from "@/components/admin/operations-area";
import { ADMIN_AREAS, ADMIN_PATH, adminAreaLabels, adminHref, adminTitle, openReportsLead, parseAdminQuery } from "@/components/admin/params";
import { PostsArea } from "@/components/admin/posts-area";
import { ReportsArea } from "@/components/admin/reports-area";
import { type AdminTopic, TopicsArea } from "@/components/admin/topics-area";
import { Page } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import { Tabs } from "@/components/ui/tabs";
import { site } from "@/config/site";
import { formatDateTime } from "@/lib/format";
import { aiEnabled, aiSetupWarnings, latestReviewFor, type ModerationReviewView } from "@/server/ai";
import { getViewer, requireAdmin } from "@/server/auth/viewer";
import { lastMailFailure } from "@/server/mail";
import { ffmpegAvailable } from "@/server/media/ffmpeg";
import { countOpenReports, listAccounts, listHiddenPosts, listReports, listTopicsForAdmin, TOPIC_DESCRIPTION_MAX, TOPIC_NAME_MAX } from "@/server/moderation";
import { configurationWarnings, toolWarnings } from "@/server/startup";
import { listTopics } from "@/server/topics";

import { getOperations } from "./operations";

const ACCOUNTS_PER_PAGE = 20;

type AdminPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * Wer keine Moderationsrechte hat, bekommt die Seite „Nicht gefunden“ – mit deren Titel: sonst
 * verriete schon die Titelzeile, dass es unter dieser Adresse eine Moderation gibt. Mit Rechten
 * trägt jeder Bereich seinen eigenen Titel („Meldungen – Moderation“).
 */
export async function generateMetadata({ searchParams }: AdminPageProps): Promise<Metadata> {
  const viewer = await getViewer();
  if (!viewer?.isAdmin) return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  const { area } = parseAdminQuery(await searchParams);
  return {
    title: adminTitle(area),
    description: `Der Bereich der Moderation von ${site.name}: Meldungen entscheiden, ausgeblendete Beiträge, Themen, Konten und Betrieb.`,
    alternates: { canonical: ADMIN_PATH },
    robots: { index: false, follow: false },
  };
}

/**
 * Der Bereich der Moderation. Fünf Bereiche als Reiter (?bereich=): Meldungen, Beiträge, Themen,
 * Konten, Betrieb. Wer keine Moderationsrechte hat, sieht dieselbe Seite wie bei einer falschen
 * Adresse; die Fachfunktionen prüfen die Rolle zusätzlich selbst.
 */
export default async function AdminPage({ searchParams }: AdminPageProps) {
  const viewer = await requireAdmin(ADMIN_PATH);
  const query = parseAdminQuery(await searchParams);
  const openReports = countOpenReports(viewer.id);
  const aiOn = aiEnabled();
  // Was an der Einrichtung fehlt oder beim Versand zuletzt schiefging, steht in jedem Bereich oben:
  // wer moderiert, betreibt die Plattform meist auch – und erfährt es sonst nur aus dem Protokoll.
  // Der Hinweis steht unter den Reitern, nicht darüber: Mehrere Zeilen schöben sie am schmalen
  // Telefon sonst aus dem Bild, und man sähe nicht mehr, in welchem Bereich man ist.
  const mailFailure = lastMailFailure();
  // Fehlt ffmpeg, wird höchstens einmal in der Minute neu nachgesehen; sonst kostet das nichts.
  await ffmpegAvailable();
  const configWarnings = configurationWarnings();
  // Was davon in der Datei .env steht – fehlende Programme gehören nicht dazu.
  const envWarnings = configWarnings.length - toolWarnings().length;
  const warnings = [
    ...configWarnings,
    ...aiSetupWarnings(formatDateTime),
    ...(mailFailure ? [`Die letzte E-Mail konnte nicht verschickt werden (${formatDateTime(mailFailure.at)}). Fehlermeldung: ${mailFailure.message}`] : []),
  ];

  let content: React.ReactNode;
  let failure: string | null = null;

  if (query.area === "meldungen") {
    const result = listReports(viewer.id, { status: query.queue === "offen" ? "open" : "closed", cursor: query.cursor, limit: 10 });
    if (result.ok) {
      // Die neueste Empfehlung je Beitrag – mit Regel, Fehlertext und wer entschieden hat.
      const reviews = new Map<string, ModerationReviewView>();
      for (const report of result.reports) {
        if (report.target.type !== "post" || reviews.has(report.target.id)) continue;
        const review = latestReviewFor(report.target.id);
        if (review) reviews.set(report.target.id, review);
      }
      content = <ReportsArea queue={query.queue} reports={result.reports} reviews={reviews} nextCursor={result.nextCursor} paged={query.cursor !== null} aiOn={aiOn} viewerId={viewer.id} />;
    } else failure = result.error;
  } else if (query.area === "beitraege") {
    const result = listHiddenPosts(viewer.id, { cursor: query.cursor, limit: 10 });
    if (result.ok) content = <PostsArea posts={result.posts} nextCursor={result.nextCursor} paged={query.cursor !== null} />;
    else failure = result.error;
  } else if (query.area === "themen") {
    const result = listTopicsForAdmin(viewer.id);
    if (result.ok) {
      const numbers = new Map(listTopics(null).map((topic) => [topic.id, topic]));
      const topics: AdminTopic[] = result.topics.map((topic) => ({
        id: topic.id,
        slug: topic.slug,
        name: topic.name,
        description: topic.description,
        hue: topic.hue,
        position: topic.position,
        postCount: topic.postCount,
        assignedCount: topic.assignedCount,
        isCurated: topic.isCurated,
        followerCount: numbers.get(topic.id)?.followerCount ?? 0,
        recentCount: numbers.get(topic.id)?.recentCount ?? 0,
      }));
      content = <TopicsArea topics={topics} nameMax={TOPIC_NAME_MAX} descriptionMax={TOPIC_DESCRIPTION_MAX} />;
    } else failure = result.error;
  } else if (query.area === "konten") {
    const status = query.accountStatus === "aktiv" ? "active" : query.accountStatus === "gesperrt" ? "suspended" : "all";
    const result = listAccounts(viewer.id, { q: query.q, status, limit: ACCOUNTS_PER_PAGE, offset: (query.page - 1) * ACCOUNTS_PER_PAGE });
    if (result.ok) {
      content = <AccountsArea accounts={result.accounts} total={result.total} q={query.q} status={query.accountStatus} page={query.page} pageSize={ACCOUNTS_PER_PAGE} viewerId={viewer.id} />;
    } else failure = result.error;
  } else {
    content = <OperationsArea operations={getOperations()} />;
  }

  return (
    <Page
      title="Moderation"
      lead={openReportsLead(openReports)}
      meta={openReports > 0 ? <span aria-hidden="true"><Badge variant="count">{openReports}</Badge></span> : undefined}
      className="page--admin"
    >
      <Tabs
        className="modtabs"
        label="Bereiche der Moderation"
        current={adminHref(query.area)}
        items={ADMIN_AREAS.map((area) => ({
          href: adminHref(area),
          label: adminAreaLabels[area],
          count: area === "meldungen" && openReports > 0 ? openReports : undefined,
        }))}
      />
      {warnings.length > 0 ? (
        <Notice tone="error" className="modwarn">
          <p>
            <b>Für den Betrieb zu prüfen</b>
          </p>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          {envWarnings > 0 ? <p>Die genannten Angaben stehen in der Umgebung des Servers (Datei .env) und gelten nach einem Neustart.</p> : null}
        </Notice>
      ) : null}
      {failure ? <Notice tone="error">{failure} Lade die Seite neu; hilft das nicht, melde dich neu an.</Notice> : content}
    </Page>
  );
}
