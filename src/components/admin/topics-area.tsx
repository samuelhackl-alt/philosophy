import Link from "next/link";

import { deleteTopicAction } from "@/app/admin/actions";
import { Badge } from "@/components/ui/badge";
import { vars } from "@/components/ui/cx";
import { TopicDot } from "@/components/ui/topic";
import { formatNumber, plural } from "@/lib/format";

import { ConfirmButton } from "./confirm-button";
import { TopicEditor } from "./topic-editor";

export type AdminTopic = {
  id: string;
  slug: string;
  name: string;
  description: string;
  hue: number;
  position: number;
  /** Beiträge, wie sie die Themenseite zählt: öffentlich sichtbar, ohne Antworten */
  postCount: number;
  /** alles, was das Thema trägt – auch Antworten, Entwürfe und Ausgeblendetes; nur bei null lässt es sich entfernen */
  assignedCount: number;
  followerCount: number;
  /** veröffentlichte Beiträge der letzten 14 Tage */
  recentCount: number;
  isCurated: boolean;
};

type TopicsAreaProps = { topics: AdminTopic[]; nameMax: number; descriptionMax: number };

/** Bereich „Themen“: alle Themen mit ihren Zahlen; anlegen, bearbeiten, entfernen. */
export function TopicsArea({ topics, nameMax, descriptionMax }: TopicsAreaProps) {
  return (
    <section className="modarea" aria-labelledby="mod-themen">
      <header className="modarea__head">
        <h2 className="modarea__title" id="mod-themen">
          {plural(topics.length, "Thema", "Themen")}
        </h2>
        <TopicEditor nameMax={nameMax} descriptionMax={descriptionMax} />
      </header>
      <p className="modarea__lead">In der Reihenfolge ihrer Position. Themen aus dem Grundbestand und Themen, die ein Beitrag trägt, lassen sich ändern, aber nicht entfernen.</p>

      <ul className="modlist modlist--rows">
        {topics.map((topic) => {
          const removable = !topic.isCurated && topic.assignedCount === 0;
          // Trägt das Thema mehr, als seine Seite zeigt, steht das dabei – es erklärt, warum es sich nicht entfernen lässt.
          const more = topic.assignedCount > topic.postCount;
          return (
            <li className="modtopic" key={topic.id} style={vars({ "--h": topic.hue })}>
              <div className="modtopic__main">
                <h3 className="modtopic__name">
                  <TopicDot hue={topic.hue} />
                  <Link href={`/themen/${topic.slug}`}>{topic.name}</Link>
                  {topic.isCurated ? <Badge>Grundbestand</Badge> : null}
                </h3>
                {topic.description ? <p className="modtopic__desc">{topic.description}</p> : <p className="modtopic__desc modtopic__desc--none">Noch ohne Beschreibung.</p>}
                <p className="modtopic__meta num">
                  {plural(topic.postCount, "Beitrag", "Beiträge")}
                  {more ? ` (mit Antworten, Entwürfen und Ausgeblendetem: ${formatNumber(topic.assignedCount)})` : ""} · {formatNumber(topic.recentCount)} in 14 Tagen · {plural(topic.followerCount, "Folgende", "Folgende")} · Position {formatNumber(topic.position)} · Farbton {topic.hue}
                </p>
              </div>
              <div className="modtopic__actions">
                <TopicEditor topic={{ id: topic.id, name: topic.name, description: topic.description, hue: topic.hue, position: topic.position }} nameMax={nameMax} descriptionMax={descriptionMax} />
                {removable ? (
                  <ConfirmButton
                    label="Entfernen"
                    context={`– Thema ${topic.name}`}
                    variant="quiet"
                    title="Thema entfernen?"
                    danger
                    action={deleteTopicAction.bind(null, topic.id)}
                  >
                    <p>Das Thema „{topic.name}“ verschwindet aus allen Listen. Wer ihm folgt, folgt ihm danach nicht mehr. Kein Beitrag trägt es – es geht also kein Inhalt verloren.</p>
                  </ConfirmButton>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
