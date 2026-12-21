import { unhidePostAction } from "@/app/admin/actions";
import { PostCard } from "@/components/post/post-card";
import { LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { formatDateTime } from "@/lib/format";
import type { HiddenPostView } from "@/server/moderation";

import { ConfirmButton } from "./confirm-button";
import { adminHref } from "./params";

type PostsAreaProps = { posts: HiddenPostView[]; nextCursor: string | null; paged: boolean };

/** Bereich „Beiträge“: was ausgeblendet ist – mit Grund, wer es war und wann. */
export function PostsArea({ posts, nextCursor, paged }: PostsAreaProps) {
  return (
    <section className="modarea" aria-labelledby="mod-beitraege">
      <header className="modarea__head">
        <h2 className="modarea__title" id="mod-beitraege">
          Ausgeblendete Beiträge
        </h2>
      </header>
      <p className="modarea__lead">Diese Beiträge sieht nur noch, wer sie geschrieben hat – und die Moderation. Gespeichert bleiben sie.</p>

      {posts.length === 0 ? (
        <EmptyState as="h3" icon="sichtbar" title="Kein Beitrag ist ausgeblendet." text="Was du nach einer Meldung oder einem bestätigten Veto ausblendest, erscheint hier und lässt sich wieder einblenden.">
          {paged ? <LinkButton href={adminHref("beitraege")}>Zum Anfang</LinkButton> : null}
        </EmptyState>
      ) : (
        <ol className="modlist">
          {posts.map(({ post, hiddenBy, hiddenAt }) => (
            <li className="modreport" key={post.id}>
              <article aria-label={`Ausgeblendeter Beitrag von ${post.author.displayName}`}>
                <div className="modreport__target">
                  <PostCard post={post} />
                </div>
                <dl className="modfacts">
                  <div>
                    <dt>Grund</dt>
                    <dd>{post.hiddenReason || "nicht festgehalten"}</dd>
                  </div>
                  <div>
                    <dt>Ausgeblendet von</dt>
                    <dd>{hiddenBy ? hiddenBy.displayName : "nicht festgehalten"}</dd>
                  </div>
                  <div>
                    <dt>Wann</dt>
                    <dd>{hiddenAt ? formatDateTime(hiddenAt) : "nicht festgehalten"}</dd>
                  </div>
                </dl>
                <div className="modreport__actions">
                  <ConfirmButton
                    label="Wieder einblenden"
                    context={`– Beitrag von ${post.author.displayName}`}
                    icon="sichtbar"
                    title="Beitrag wieder einblenden?"
                    confirmLabel="Einblenden"
                    action={unhidePostAction.bind(null, post.id)}
                  >
                    <p>Der Beitrag von {post.author.displayName} ist dann wieder für alle sichtbar und in der Suche zu finden.</p>
                  </ConfirmButton>
                </div>
              </article>
            </li>
          ))}
        </ol>
      )}

      {nextCursor || paged ? (
        <nav className="modmore" aria-label="Weitere Beiträge">
          {paged ? (
            <LinkButton variant="quiet" href={adminHref("beitraege")}>
              Zum Anfang
            </LinkButton>
          ) : null}
          {nextCursor ? <LinkButton href={adminHref("beitraege", { ab: nextCursor })}>Weitere Beiträge</LinkButton> : null}
        </nav>
      ) : null}
    </section>
  );
}
