import { site } from "@/config/site";
import { getViewer } from "@/server/auth/viewer";
import { listTopicRefs } from "@/server/topics";

export default async function Page() {
  const viewer = await getViewer();
  const topics = listTopicRefs();
  return (
    <main>
      <h1>{site.name}</h1>
      <p>{site.claim}</p>
      <p>{viewer ? `Angemeldet als ${viewer.displayName}` : "Gast"} · {topics.length} Themen</p>
    </main>
  );
}
