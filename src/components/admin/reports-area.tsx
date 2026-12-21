import Link from "next/link";

import { confirmVetoAction, dismissReportAction, hideReportedAction, rejectReviewAction, requestReviewAction, suspendAccountAction } from "@/app/admin/actions";
import { PostCard } from "@/components/post/post-card";
import { Avatar } from "@/components/ui/avatar";
import { Badge, DemoBadge, KiBadge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Icon } from "@/components/ui/icon";
import { RelativeTime } from "@/components/ui/relative-time";
import { Tabs } from "@/components/ui/tabs";
import { formatDateTime, plural } from "@/lib/format";
import type { ModerationReviewView } from "@/server/ai";
import type { AccountView, PersonRef, ReportView } from "@/server/moderation";

import { ActionButton } from "./action-button";
import { ConfirmButton } from "./confirm-button";
import { adminHref, type ReportQueue } from "./params";
import { ReviewPending } from "./review-pending";

type ReportsAreaProps = {
  queue: ReportQueue;
  reports: ReportView[];
  /** die neueste Empfehlung der KI-Moderation je Beitrag */
  reviews: Map<string, ModerationReviewView>;
  nextCursor: string | null;
  /** Wurde weitergeblättert? Dann gibt es einen Weg zurück an den Anfang. */
  paged: boolean;
  aiOn: boolean;
  viewerId: string;
};

function Person({ person, gone }: { person: PersonRef | null; gone: string }) {
  if (!person) return <span>{gone}</span>;
  return (
    <Link className="modperson" href={`/koepfe/${person.username}`}>
      <Avatar name={person.displayName} userId={person.id} avatarVersion={person.avatarVersion} size={20} />
      <b>{person.displayName}</b>
    </Link>
  );
}

/** Die Empfehlung der KI-Moderation: eckig und in Mono, wie alles, was von der Maschine kommt. */
function ReviewPanel({ report, review, aiOn }: { report: ReportView; review: ModerationReviewView | null; aiOn: boolean }) {
  if (report.target.type !== "post" || !report.target.post) return null;
  const post = report.target.post;
  const open = report.status === "open" && post.status === "published";
  if (!review && !(aiOn && open)) return null;
  const request = requestReviewAction.bind(null, post.id, report.id);
  const author = `– Beitrag von ${post.author.displayName}`;

  return (
    <section className="modki" aria-label="Empfehlung der KI-Moderation">
      <header className="modki__head">
        <KiBadge />
        <span>KI-Moderation · Empfehlung</span>
        {review && review.status !== "pending" ? <RelativeTime timestamp={review.createdAt} /> : null}
      </header>

      {!review ? (
        <>
          <p className="modki__text">Zu diesem Beitrag liegt noch keine Empfehlung vor.</p>
          <div className="modki__actions">
            <ActionButton label="KI-Prüfung anfordern" context={author} icon="agent" action={request} />
          </div>
        </>
      ) : review.status === "pending" ? (
        <ReviewPending />
      ) : review.status === "failed" ? (
        <>
          <p className="modki__text">Die Prüfung hat keine Empfehlung ergeben – also auch kein Veto. {review.error}</p>
          {aiOn && open ? (
            <div className="modki__actions">
              <ActionButton label="KI-Prüfung erneut anfordern" context={author} icon="agent" action={request} />
            </div>
          ) : null}
        </>
      ) : (
        <>
          <p className={review.verdict === "veto" ? "modki__verdict modki__verdict--veto" : "modki__verdict"}>
            <Icon name={review.verdict === "veto" ? "verborgen" : "check"} />
            {review.verdict === "veto" ? "Veto vorgeschlagen" : "Kein Veto"}
          </p>
          <dl className="modki__facts">
            {review.categoryLabel ? (
              <div>
                <dt>Regel</dt>
                <dd>{review.categoryLabel}</dd>
              </div>
            ) : null}
            {review.rationale ? (
              <div>
                <dt>Begründung</dt>
                <dd>{review.rationale}</dd>
              </div>
            ) : null}
            <div>
              <dt>Modell</dt>
              <dd>{review.model || "unbekannt"}</dd>
            </div>
          </dl>
          {review.decision ? (
            <p className="modki__decided">
              <Icon name="check" />
              <span>
                {review.decision === "bestaetigt" ? (review.verdict === "veto" ? "Veto bestätigt" : "Empfehlung bestätigt") : "Empfehlung abgelehnt"}
                {review.decidedBy ? (
                  <>
                    {" "}
                    von <b>{review.decidedBy.displayName}</b>
                  </>
                ) : null}
                {review.decidedAt ? ` · ${formatDateTime(review.decidedAt)}` : ""}
              </span>
            </p>
          ) : (
            <p className="modki__note">Das ist nur eine Empfehlung. Die KI blendet nichts aus – die Entscheidung triffst du.</p>
          )}
          {!review.decision && open ? (
            <div className="modki__actions">
              {review.verdict === "veto" ? (
                <>
                  <ConfirmButton
                    label="Veto bestätigen"
                    context={author}
                    variant="primary"
                    title="Veto bestätigen?"
                    danger
                    action={confirmVetoAction.bind(null, review.id)}
                  >
                    <p>
                      Der Beitrag von {post.author.displayName} wird ausgeblendet. Am Beitrag steht dann: „Ausgeblendet nach KI-Veto, bestätigt von der Moderation“
                      {review.categoryLabel ? ` – mit der Regel „${review.categoryLabel}“` : ""}.
                    </p>
                    <p>{post.author.displayName} bekommt eine Mitteilung. Alle offenen Meldungen zu diesem Beitrag sind damit erledigt. Unter „Beiträge“ kannst du ihn wieder einblenden.</p>
                  </ConfirmButton>
                  <ActionButton label="Empfehlung ablehnen" context={author} action={rejectReviewAction.bind(null, review.id)} />
                </>
              ) : aiOn ? (
                <ActionButton label="Erneut prüfen lassen" context={author} variant="quiet" action={request} />
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function AccountTarget({ account }: { account: AccountView }) {
  return (
    <div className="modtarget">
      <Avatar name={account.displayName} userId={account.id} avatarVersion={account.avatarVersion} size={44} />
      <div className="modtarget__text">
        <p className="modtarget__name">
          <Link href={`/koepfe/${account.username}`}>
            <b>{account.displayName}</b>
          </Link>
          {account.isDemo ? <DemoBadge /> : null}
          {account.status === "suspended" ? <Badge variant="danger">Gesperrt</Badge> : null}
          {account.role === "admin" ? <Badge>Moderation</Badge> : null}
        </p>
        <p className="modtarget__meta">
          @{account.username} · {plural(account.postCount, "Beitrag", "Beiträge")}
          {account.hiddenPostCount > 0 ? ` · ${account.hiddenPostCount} ausgeblendet` : ""}
        </p>
        {account.tagline ? <p className="modtarget__tagline">{account.tagline}</p> : null}
      </div>
    </div>
  );
}

function ReportEntry({ report, review, aiOn, viewerId }: { report: ReportView; review: ModerationReviewView | null; aiOn: boolean; viewerId: string }) {
  const target = report.target;
  const open = report.status === "open";
  const what = target.type === "post" ? "Beitrag" : "Konto";
  const post = target.type === "post" ? target.post : null;
  const account = target.type === "user" ? target.account : null;
  const targetName = post ? post.author.displayName : account ? account.displayName : "";
  const context = targetName ? `– ${what} von ${targetName}` : undefined;
  const others = report.openCount - 1;

  return (
    <li className="modreport">
      <article aria-label={`Meldung: ${report.reasonLabel}${targetName ? `, ${what} von ${targetName}` : ""}`}>
        <header className="modreport__head">
          <h3 className="modreport__reason">
            <Icon name="melden" size="s" />
            {report.reasonLabel}
          </h3>
          <p className="modreport__meta">
            {what} gemeldet von <Person person={report.reporter} gone="einem gelöschten Konto" /> · <RelativeTime timestamp={report.createdAt} />
          </p>
          {report.details ? <blockquote className="modreport__details">{report.details}</blockquote> : null}
          {open && report.openCount > 1 ? (
            <p className="modreport__count">
              <Badge variant="count">{report.openCount}</Badge> offene Meldungen zu diesem {what}
            </p>
          ) : null}
        </header>

        <div className="modreport__target">
          {target.type === "post" ? (
            post ? (
              <PostCard post={post} />
            ) : (
              <p className="modreport__gone">Der gemeldete Beitrag wurde inzwischen gelöscht.</p>
            )
          ) : account ? (
            <AccountTarget account={account} />
          ) : (
            <p className="modreport__gone">Das gemeldete Konto wurde inzwischen gelöscht.</p>
          )}
        </div>

        <ReviewPanel report={report} review={review} aiOn={aiOn} />

        {open ? (
          <div className="modreport__actions">
            {post && post.status === "published" ? (
              <ConfirmButton
                label="Ausblenden"
                context={context}
                icon="verborgen"
                title="Beitrag ausblenden?"
                danger
                reason={{
                  label: "Begründung",
                  help: `${post.author.displayName} liest diesen Satz. Ohne eigene Begründung steht dort der Grund der Meldung: „${report.reasonLabel}“.`,
                }}
                action={hideReportedAction.bind(null, report.id)}
              >
                <p>
                  Der Beitrag von {post.author.displayName} ist dann nur noch für {post.author.displayName} selbst und für die Moderation zu sehen. {post.author.displayName} bekommt eine Mitteilung mit der Begründung.
                </p>
                <p>Alle offenen Meldungen zu diesem Beitrag sind damit erledigt. Unter „Beiträge“ kannst du ihn wieder einblenden.</p>
              </ConfirmButton>
            ) : null}
            {account && account.status === "active" && account.role !== "admin" && account.id !== viewerId ? (
              <ConfirmButton label="Konto sperren" context={context} icon="sperren" title="Konto sperren?" confirmLabel="Sperren" danger action={suspendAccountAction.bind(null, account.id)}>
                <p>
                  {account.displayName} (@{account.username}) wird sofort abgemeldet und kann sich nicht mehr anmelden. Alle Beiträge des Kontos verschwinden aus der Öffentlichkeit und aus der Suche; sie bleiben gespeichert.
                </p>
                <p>Die offenen Meldungen gegen das Konto sind damit erledigt. Unter „Konten“ kannst du die Sperre wieder aufheben.</p>
              </ConfirmButton>
            ) : null}
            <ConfirmButton
              label="Meldung verwerfen"
              context={context}
              variant="quiet"
              title="Meldung verwerfen?"
              confirmLabel="Verwerfen"
              option={others > 0 ? { label: `Auch die ${others === 1 ? "andere offene Meldung" : `${others} anderen offenen Meldungen`} zu diesem ${what} verwerfen` } : undefined}
              action={dismissReportAction.bind(null, report.id)}
            >
              <p>Die Meldung gilt dann als unbegründet. Am gemeldeten {what} ändert sich nichts; wer gemeldet hat, erfährt davon nichts.</p>
            </ConfirmButton>
          </div>
        ) : (
          <p className="modreport__closed">
            <Icon name={report.status === "resolved" ? "check" : "x"} size="s" />
            <span>
              {report.status === "resolved" ? "Als berechtigt entschieden" : "Verworfen"}
              {report.resolvedBy ? (
                <>
                  {" "}
                  von <b>{report.resolvedBy.displayName}</b>
                </>
              ) : null}
              {report.resolvedAt ? ` · ${formatDateTime(report.resolvedAt)}` : ""}
            </span>
          </p>
        )}
      </article>
    </li>
  );
}

/** Bereich „Meldungen“: die offene Warteschlange (älteste zuerst) und das Erledigte. */
export function ReportsArea({ queue, reports, reviews, nextCursor, paged, aiOn, viewerId }: ReportsAreaProps) {
  const openHref = adminHref("meldungen");
  const closedHref = adminHref("meldungen", { status: "erledigt" });
  return (
    <section className="modarea" aria-labelledby="mod-meldungen">
      <header className="modarea__head">
        <h2 className="modarea__title" id="mod-meldungen">
          {queue === "offen" ? "Offene Meldungen" : "Erledigte Meldungen"}
        </h2>
        <Tabs
          variant="seg"
          label="Stand der Meldungen"
          current={queue === "offen" ? openHref : closedHref}
          items={[
            { href: openHref, label: "Offen" },
            { href: closedHref, label: "Erledigt" },
          ]}
        />
      </header>
      <p className="modarea__lead">
        {queue === "offen"
          ? "Die älteste Meldung steht oben. Eine Meldung blendet nichts aus – das entscheidest du."
          : "Die zuletzt bearbeiteten Meldungen stehen oben."}
      </p>

      {reports.length === 0 ? (
        <EmptyState
          as="h3"
          icon="check"
          title={queue === "offen" ? "Keine offenen Meldungen." : "Noch wurde keine Meldung bearbeitet."}
          text={queue === "offen" ? "Sobald ein Mitglied einen Beitrag oder ein Konto meldet, erscheint die Meldung hier." : "Entschiedene und verworfene Meldungen sammeln sich hier."}
        >
          {paged ? <LinkButton href={queue === "offen" ? openHref : closedHref}>Zum Anfang</LinkButton> : null}
        </EmptyState>
      ) : (
        <ol className="modlist">
          {reports.map((report) => (
            <ReportEntry key={report.id} report={report} review={report.target.type === "post" ? (reviews.get(report.target.id) ?? null) : null} aiOn={aiOn} viewerId={viewerId} />
          ))}
        </ol>
      )}

      {nextCursor || paged ? (
        <nav className="modmore" aria-label="Weitere Meldungen">
          {paged ? (
            <LinkButton variant="quiet" href={queue === "offen" ? openHref : closedHref}>
              Zum Anfang
            </LinkButton>
          ) : null}
          {nextCursor ? <LinkButton href={adminHref("meldungen", { status: queue, ab: nextCursor })}>Weitere Meldungen</LinkButton> : null}
        </nav>
      ) : null}
    </section>
  );
}
