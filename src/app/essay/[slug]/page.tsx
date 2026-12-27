import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import { Conversation } from "@/components/conversation/conversation";
import { ThoughtLens } from "@/components/conversation/thought-lens";
import { EssayMenu } from "@/components/essay/essay-menu";
import { EssayToc } from "@/components/essay/essay-toc";
import { ReadingProgress } from "@/components/essay/reading-progress";
import { articleJsonLd, essayDescription, jsonForScript, replyTargetLabel } from "@/components/essay/reading-rules";
import { ReplikForm } from "@/components/essay/replik-form";
import { EssayMini } from "@/components/post/essay-mini";
import { PostActions } from "@/components/post/post-actions";
import { StatusNote } from "@/components/post/post-card";
import { Rings } from "@/components/post/rings";
import { Page } from "@/components/shell/page";
import { HereCount } from "@/components/shell/presence";
import { FollowButton } from "@/components/social/follow-button";
import { first, parseCursor } from "@/components/topic/logic";
import { Avatar } from "@/components/ui/avatar";
import { Badge, DemoBadge } from "@/components/ui/badge";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { TopicList, topicHue } from "@/components/ui/topic";
import { site } from "@/config/site";
import { formatDate, formatNumber, formatReadingTime, isoDate, plural } from "@/lib/format";
import { countChars, excerpt, splitLinks } from "@/lib/text";
import { openGraphBase } from "@/lib/share";
import { getViewer } from "@/server/auth/viewer";
import { getEssayBySlug, listRelatedEssays, listRepliken } from "@/server/essays";
import { isFollowing } from "@/server/people";
import { getThread } from "@/server/posts/queries";
import { appOrigin } from "@/server/request";

type EssayPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Kennung des Textes: Ziel des Lesefortschritts und der Sprungmarke „Zum Text“. */
const TEXT_ID = "text";

/** Bis zu dieser Länge (ohne Links und Absätze) steht die ursprüngliche Thinkle in ihrer Blase. */
const BUBBLE_CHARS = 160;

/** Essay und schauende Person – einmal je Anfrage, für Metadaten und Seite. */
const loadEssay = cache(async (slug: string) => {
  const viewer = await getViewer();
  const essay = getEssayBySlug(slug, viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null);
  return { viewer, essay };
});

export async function generateMetadata({ params }: EssayPageProps): Promise<Metadata> {
  const { slug } = await params;
  const { essay } = await loadEssay(slug);
  if (!essay || !essay.post.essay) return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  const { post } = essay;
  const origin = await appOrigin();
  const heading = post.essay?.title.trim() || "Ohne Titel";
  const title = `${heading} – Essay von ${post.author.displayName}`;
  const description = essayDescription(post, site.name);
  const isPublic = post.status === "published";
  return {
    title,
    description,
    authors: [{ name: post.author.displayName, url: `${origin}/koepfe/${post.author.username}` }],
    alternates: { canonical: post.href },
    robots: isPublic ? undefined : { index: false, follow: false },
    openGraph: isPublic
      ? {
          ...openGraphBase,
          type: "article",
          title: heading,
          description,
          url: post.href,
          publishedTime: isoDate(post.publishedAt),
          modifiedTime: isoDate(essay.revisedAt ?? post.publishedAt),
          authors: [`${origin}/koepfe/${post.author.username}`],
          section: post.topics[0]?.name,
          tags: post.topics.map((topic) => topic.name),
        }
      : undefined,
  };
}

/**
 * Die Leseansicht eines Essays: ohne Navigation, nur „zurück“. Oben Titel, Themen und wer
 * geschrieben hat, dann der Text in der Serife (das HTML stammt aus unserem eigenen Renderer),
 * daneben – auf breiten Bildschirmen – das Inhaltsverzeichnis. Darunter Resonanz und „Replik
 * schreiben“, die Verfasserin oder der Verfasser, Repliken, das Gespräch und „Weiterlesen“.
 */
export default async function EssayPage({ params, searchParams }: EssayPageProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const { viewer, essay } = await loadEssay(slug);
  if (!essay || !essay.post.essay) notFound();

  const { post, toc, revisedAt, replyTo, parentRemoved, origin } = essay;
  const meta = essay.post.essay;
  const guest = !viewer;
  const viewerRef = viewer ? { id: viewer.id, isAdmin: viewer.isAdmin } : null;
  const live = post.status === "published";
  const title = meta.title.trim() || "Ohne Titel";
  const profile = `/koepfe/${post.author.username}`;
  const follows = viewer && !post.viewer.isAuthor ? isFollowing(viewer.id, post.author.id) : false;

  // Repliken stehen als eigene Liste über dem Gespräch; dort bleiben die übrigen Antworten.
  const repliken = live ? listRepliken(post.id, viewerRef) : [];
  // Seitenweise wie unter einer Thinkle (`?vor=` für „Mehr laden“ ohne Skript); die Zahl gilt für alle Antworten.
  const thread = getThread(post.id, viewerRef, { withoutEssays: true, replyCursor: parseCursor(first(query.vor)) });
  const answerCount = thread?.replyTotal ?? 0;
  const related = listRelatedEssays(post.id, 3, viewerRef);

  const originInBubble =
    origin !== null &&
    origin.kind === "text" &&
    origin.body.length > 0 &&
    !origin.body.includes("\n") &&
    countChars(origin.body) <= BUBBLE_CHARS &&
    !splitLinks(origin.body).some((part) => part.type === "link");

  const siteOrigin = await appOrigin();
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const jsonLd = live
    ? articleJsonLd({
        url: `${siteOrigin}${post.href}`,
        title,
        description: essayDescription(post, site.name),
        authorName: post.author.displayName,
        authorUrl: `${siteOrigin}${profile}`,
        publishedAt: post.publishedAt,
        revisedAt,
        wordCount: essay.wordCount,
        topics: post.topics.map((topic) => topic.name),
        siteName: site.name,
        siteUrl: siteOrigin,
      })
    : null;

  return (
    <Page
      back={replyTo ? { href: replyTo.href, label: "Gespräch" } : { href: "/", label: "Denkraum" }}
      backTools={
        <>
          <HereCount postId={post.id} />
          <EssayMenu
            postId={post.id}
            href={post.href}
            title={title}
            authorName={post.author.displayName}
            isAuthor={post.viewer.isAuthor}
            isAdmin={Boolean(viewer?.isAdmin) && live}
            featured={essay.isFeatured}
            guest={guest}
          />
        </>
      }
      chrome="bare"
      bleed
      width="wide"
      className="page--essay"
    >
      <div className="reading" style={post.topics[0] ? topicHue(post.topics[0].hue) : undefined}>
        <ReadingProgress targetId={TEXT_ID} />
        {/* Umschlagmotiv: Newtonsche Ringe, aus der Adresse des Essays erzeugt */}
        <Rings className="essay__rings" seed={meta.slug ?? post.id} width={400} height={400} k={26} cx={1} cy={0} />

        <article className="essay" id={`beitrag-${post.id}`} aria-labelledby="essay-titel">
          <header className="essay__head">
            <p className="essay__kicker">
              <Icon name="essay" />
              <span>{post.isReply ? "Replik" : "Essay"}</span>
              {essay.isFeatured ? <Badge variant="accent">Essay der Woche</Badge> : null}
            </p>
            <h1 className="essay__title" id="essay-titel">
              {title}
            </h1>
            {meta.subtitle ? <p className="essay__sub">{meta.subtitle}</p> : null}
            <TopicList topics={post.topics} />

            {replyTo ? (
              <Link className="essay__context" href={replyTo.href}>
                <Icon name="antwort" />
                <span>
                  Replik auf <b>{replyTargetLabel(replyTo)}</b>{" "}
                  {replyTo.agentRole ? `– Beitrag eines KI-Agenten, freigegeben von ${replyTo.author.displayName}` : `von ${replyTo.author.displayName}`}
                </span>
                <Icon name="weiter" />
              </Link>
            ) : parentRemoved ? (
              <p className="essay__context essay__context--gone">
                <Icon name="verborgen" />
                {/* Gibt es den Beitrag noch (ausgeblendet, zurückgezogen, Konto gesperrt), bleibt offen, warum er fehlt. */}
                <span>{post.replyToId ? "Replik auf einen Beitrag, der nicht mehr zu sehen ist." : "Replik auf einen Beitrag, der entfernt wurde."}</span>
              </p>
            ) : null}
            {origin ? (
              <Link className="essay__context" href={origin.href}>
                <Icon name="text" />
                <span>
                  Ausgebaut aus einer Thinkle
                  {origin.author.id === post.author.id ? "" : ` von ${origin.author.displayName}`}
                </span>
                <Icon name="weiter" />
              </Link>
            ) : null}
          </header>

          <div className="essay__rail">
            <div className="byline">
              <Avatar name={post.author.displayName} userId={post.author.id} avatarVersion={post.author.avatarVersion} size={44} />
              <p className="byline__text">
                <Link className="byline__name" href={profile}>
                  {post.author.displayName}
                </Link>
                <span className="byline__meta">
                  <time dateTime={isoDate(post.publishedAt)}>{formatDate(post.publishedAt)}</time>
                  {" · "}
                  {formatReadingTime(meta.readingMinutes)}
                </span>
                {revisedAt ? (
                  <span className="byline__meta">
                    überarbeitet am <time dateTime={isoDate(revisedAt)}>{formatDate(revisedAt)}</time>
                  </span>
                ) : null}
              </p>
            </div>
            {toc.length > 1 ? <EssayToc entries={toc} /> : null}
          </div>

          <div className="essay__body">
            <StatusNote post={post} />
            {post.viewer.isAuthor && essay.hasUnpublishedChanges && live ? (
              <Notice className="essay__pending">
                Du hast Änderungen, die noch nicht öffentlich sind. Hier steht der veröffentlichte Text.{" "}
                <Link href={`/schreiben/${post.id}`}>Im Editor weiterarbeiten</Link>
              </Notice>
            ) : null}

            {/* Der Text: ausschließlich das HTML unseres eigenen Renderers über dem geprüften Dokument. */}
            <div className="prose essay__text" id={TEXT_ID} lang="de" dangerouslySetInnerHTML={{ __html: essay.html }} />

            {live ? (
              <footer className="essay__foot" id="resonanz">
                {/* „Antworten“ zählt hier wie das Gespräch darunter: ohne die Repliken, die ihre eigene Liste haben.
                    Ohne Skript kommt die Seite nach Resonanz und Bibliothek hierher zurück, nicht an den Anfang des Textes. */}
                <PostActions post={{ ...post, replyCount: answerCount }} guest={guest} layout="grid" anchor="resonanz" />
                <div className="essay__replik">
                  <p className="essay__replik-text">
                    <b>Anderer Meinung, oder einen Schritt weiter?</b>
                    Antworte mit einem eigenen Essay.
                  </p>
                  <ReplikForm postId={post.id} guest={guest} />
                </div>
              </footer>
            ) : null}
          </div>
        </article>

        <div className="essay__more">
          {origin ? (
            <section className="origin" aria-labelledby="herkunft-titel">
              {originInBubble ? <ThoughtLens text={origin.body} className="origin__lens" /> : null}
              <div className="origin__text">
                <h2 className="origin__title" id="herkunft-titel">
                  Aus einer Thinkle gewachsen
                </h2>
                <p className="origin__label">Dieser Essay begann als Gedanke von {origin.author.displayName}.</p>
                {originInBubble ? null : origin.body ? (
                  <blockquote className="origin__quote thought">{excerpt(origin.body, 280)}</blockquote>
                ) : null}
                <Link className="origin__link" href={origin.href}>
                  {origin.replyCount > 1 ? `Zur Thinkle und ihren ${plural(origin.replyCount, "Antwort", "Antworten")}` : origin.replyCount === 1 ? "Zur Thinkle und ihrer Antwort" : "Zur Thinkle"}
                  <Icon name="pfeil" />
                </Link>
              </div>
            </section>
          ) : null}

          <section className="author" aria-labelledby="verfasser-titel">
            <h2 className="sectionlabel" id="verfasser-titel">
              Geschrieben von
            </h2>
            <div className="author__card">
              <Avatar name={post.author.displayName} userId={post.author.id} avatarVersion={post.author.avatarVersion} size={72} />
              <div className="author__text">
                <p className="author__name">
                  <Link href={profile}>{post.author.displayName}</Link>
                  {post.author.isDemo ? <DemoBadge /> : null}
                </p>
                {post.author.tagline ? <p className="author__bio">{post.author.tagline}</p> : null}
                <div className="author__actions">
                  {post.viewer.isAuthor ? null : <FollowButton userId={post.author.id} name={post.author.displayName} following={follows} guest={guest} anchor="verfasser-titel" />}
                  <Link className="author__more" href={profile}>
                    Zum Profil
                    <Icon name="weiter" />
                  </Link>
                </div>
              </div>
            </div>
          </section>

          {repliken.length > 0 ? (
            <section className="essay__section" id="repliken" aria-labelledby="repliken-titel">
              <h2 className="essay__h" id="repliken-titel">
                Repliken <span className="num">{formatNumber(repliken.length)}</span>
              </h2>
              <ul className="essay__list">
                {repliken.map((replik) => (
                  <li key={replik.id}>
                    <EssayMini post={replik} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <Conversation post={post} viewer={viewer} thread={thread ?? undefined} />

          {related.length > 0 ? (
            <section className="essay__section essay__section--next" aria-labelledby="weiterlesen-titel">
              <h2 className="essay__h" id="weiterlesen-titel">
                Weiterlesen
              </h2>
              <ul className="essay__list">
                {related.map((item) => (
                  <li key={item.id}>
                    <EssayMini post={item} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>

      {jsonLd ? (
        // Strukturierte Daten für Suchmaschinen: reines JSON aus unseren eigenen Feldern, „<“ ist ersetzt.
        <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: jsonForScript(jsonLd) }} />
      ) : null}
    </Page>
  );
}
