import type { Metadata } from "next";

import {
  NOTIFICATIONS_MAX_PAGE,
  NOTIFICATIONS_PAGE_SIZE,
  type NotificationGroup,
  describeNotification,
  groupByDay,
  notificationsHref,
  parseNotificationsPage,
} from "@/components/notifications/logic";
import { NotificationList } from "@/components/notifications/notification-list";
import { first, type Query } from "@/components/search/logic";
import { Page } from "@/components/shell/page";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadMore } from "@/components/ui/load-more";
import { site } from "@/config/site";
import { requireViewer } from "@/server/auth/viewer";
import { type NotificationView, listNotifications } from "@/server/notifications";
import { getPostsByIds } from "@/server/posts/queries";

export const metadata: Metadata = {
  title: "Mitteilungen",
  description: `Deine Mitteilungen auf ${site.name}: wer dir folgt, wer Resonanz gegeben oder geantwortet hat, und was auf deine Freigabe wartet.`,
  alternates: { canonical: "/mitteilungen" },
  robots: { index: false },
};

type NotificationsPageProps = { searchParams: Promise<Query> };

/** Aus den gespeicherten Mitteilungen werden Zeilen, nach Tagen zusammengefasst. */
function buildGroups(rows: NotificationView[], viewer: { id: string; isAdmin: boolean }): NotificationGroup[] {
  // Beiträge so, wie das Mitglied sie sehen darf: Gelöschtes und fremdes Ausgeblendetes fehlt einfach.
  const postIds = [...new Set(rows.flatMap((row) => (row.postId ? [row.postId] : [])))];
  const posts = new Map(getPostsByIds(postIds, viewer).map((post) => [post.id, post]));
  const now = Date.now();
  return groupByDay(rows, now).map((group) => ({
    key: group.key,
    label: group.label,
    items: group.entries.map((row) => describeNotification(row, row.postId ? (posts.get(row.postId) ?? null) : null, now)),
  }));
}

/**
 * Mitteilungen, neueste zuerst, nach Tagen. „Mehr laden“ ist ein Link (?seite=) und zeigt alles
 * bis dorthin, damit nichts springt. Ungelesenes ist beim Ankommen markiert; gelesen wird es
 * erst, wenn die Seite im Browser zu sehen war (<NotificationList>).
 */
export default async function NotificationsPage({ searchParams }: NotificationsPageProps) {
  const [query, viewer] = await Promise.all([searchParams, requireViewer("/mitteilungen")]);
  const page = parseNotificationsPage(first(query.seite));
  const wanted = page * NOTIFICATIONS_PAGE_SIZE;

  const rows = listNotifications(viewer.id, { limit: wanted + 1 });
  const shown = rows.slice(0, wanted);
  const hasMore = rows.length > wanted && page < NOTIFICATIONS_MAX_PAGE;

  const groups = buildGroups(shown, { id: viewer.id, isAdmin: viewer.isAdmin });

  return (
    <Page title="Mitteilungen" lead="Was rund um deine Gedanken geschehen ist." className="page--mitteilungen">
      {groups.length === 0 ? (
        <EmptyState
          icon="mitteilungen"
          title="Noch ist es still."
          text="Sobald dir jemand folgt, auf einen Gedanken antwortet oder ihm Resonanz gibt, erfährst du es hier."
        >
          <LinkButton href="/neu" variant="primary" icon="plus">
            Neue Thinkle
          </LinkButton>
          <LinkButton href="/koepfe" variant="secondary">
            Köpfe entdecken
          </LinkButton>
        </EmptyState>
      ) : (
        <NotificationList groups={groups} />
      )}
      {hasMore ? <LoadMore href={notificationsHref(page + 1)} /> : null}
    </Page>
  );
}
