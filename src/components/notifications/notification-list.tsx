"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { markNotificationsReadAction } from "@/app/_actions/notifications";
import { Avatar } from "@/components/ui/avatar";
import { KiBadge } from "@/components/ui/badge";
import { cx } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icon";

import type { NotificationGroup, NotificationItem } from "./logic";

/** Zeichen vor Mitteilungen ohne Person. */
const SIGNS: Partial<Record<NotificationItem["type"], IconName>> = { agent_draft: "agent", hidden: "verborgen" };

function Row({ item, unread }: { item: NotificationItem; unread: boolean }) {
  const sign = SIGNS[item.type];
  const content = (
    <>
      <span className="mitt__who">
        {sign ? (
          <span className={cx("mitt__sign", item.type === "agent_draft" && "mitt__sign--ki")} aria-hidden="true">
            <Icon name={sign} />
          </span>
        ) : (
          <Avatar name={item.actor?.name ?? "?"} userId={item.actor?.id} avatarVersion={item.actor?.avatarVersion ?? null} size={40} />
        )}
      </span>
      <span className="mitt__main">
        <span className="mitt__text">
          {unread ? <span className="visually-hidden">Ungelesen: </span> : null}
          {item.lead ? <b>{item.lead}</b> : null}
          {item.lead ? " " : null}
          {item.text}
        </span>
        {item.ki ? (
          <span className="mitt__ki">
            <KiBadge />
            <span>KI-Agent · {item.ki}</span>
          </span>
        ) : null}
        {item.quote ? (
          <span className={cx("mitt__quote", (item.type === "agent_draft" || item.ki) && "mitt__quote--ki")}>{item.type === "hidden" ? item.quote : `„${item.quote}“`}</span>
        ) : null}
        {item.note ? <span className="mitt__note">{item.note}</span> : null}
        <time className="mitt__when" dateTime={item.when.iso} title={item.when.full}>
          {item.when.text}
        </time>
      </span>
      {unread ? <span className="mitt__dot" aria-hidden="true" /> : null}
    </>
  );
  return (
    <li className={cx("mitt", unread && "is-unread")}>
      {item.href ? (
        <Link className="mitt__row" href={item.href}>
          {content}
        </Link>
      ) : (
        <div className="mitt__row">{content}</div>
      )}
    </li>
  );
}

/**
 * Die Mitteilungen, nach Tagen. Was beim Ankommen ungelesen war, bleibt für diesen Besuch
 * markiert – auch nachdem der Server es als gelesen führt. Gelesen wird erst, wenn die Seite
 * wirklich zu sehen ist (nicht in einem Tab im Hintergrund); danach rendert der Server den
 * Rahmen neu, und der Zähler in der Navigation geht mit.
 */
export function NotificationList({ groups }: { groups: NotificationGroup[] }) {
  const unreadIds = groups.flatMap((group) => group.items.filter((item) => item.unread).map((item) => item.id));
  const unreadKey = unreadIds.join(",");

  // Alles, was in diesem Besuch einmal ungelesen ankam.
  const [fresh, setFresh] = useState<{ ids: ReadonlySet<string>; key: string }>(() => ({ ids: new Set(unreadIds), key: unreadKey }));
  if (fresh.key !== unreadKey) {
    setFresh({ ids: new Set([...fresh.ids, ...unreadIds]), key: unreadKey });
  }

  const sent = useRef<Set<string>>(new Set());
  useEffect(() => {
    const ids = unreadKey ? unreadKey.split(",").filter((id) => !sent.current.has(id)) : [];
    if (ids.length === 0) return;
    let done = false;
    const mark = () => {
      if (done || document.visibilityState !== "visible") return;
      done = true;
      ids.forEach((id) => sent.current.add(id));
      // Scheitert die Anfrage, bleibt alles ungelesen und der nächste Besuch holt es nach.
      void markNotificationsReadAction(ids).catch(() => ids.forEach((id) => sent.current.delete(id)));
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [unreadKey]);

  const freshCount = groups.reduce((sum, group) => sum + group.items.filter((item) => item.unread || fresh.ids.has(item.id)).length, 0);

  return (
    <div className="mitteilungen">
      {freshCount > 0 ? (
        <p className="mitteilungen__new">
          <span className="mitt__dot" aria-hidden="true" />
          {freshCount === 1 ? "1 neue Mitteilung" : `${freshCount} neue Mitteilungen`}
        </p>
      ) : null}
      {groups.map((group) => (
        <section className="mitteilungen__day" key={group.key} aria-labelledby={`tag-${group.key}`}>
          <h2 className="sectionlabel" id={`tag-${group.key}`}>
            {group.label}
          </h2>
          <ul className="mitteilungen__list">
            {group.items.map((item) => (
              <Row key={item.id} item={item} unread={item.unread || fresh.ids.has(item.id)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
