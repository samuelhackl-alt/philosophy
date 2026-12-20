import "server-only";

/**
 * Essays auf dem Server: Entwürfe, Speichern, Veröffentlichen und alles Lesende.
 *
 *   import { createEssayDraft, saveEssayDraft, publishEssay, getEssayBySlug } from "@/server/essays";
 *
 * Löschen läuft wie bei jedem Beitrag über `deletePost` (src/server/posts/mutations.ts).
 */
export {
  createEssayDraft,
  type CreateEssayDraftOptions,
  discardEssayChanges,
  publishEssay,
  type PublishEssayOptions,
  saveEssayDraft,
  setEssayFeatured,
  unpublishEssay,
} from "./mutations";
export { getEssayBySlug, getEssayExpandedFrom, getEssayForEdit, listOwnEssays, listRelatedEssays, listRepliken } from "./queries";
export type * from "./types";
