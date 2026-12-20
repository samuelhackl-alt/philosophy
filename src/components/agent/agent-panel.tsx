"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import {
  type AgentQuota,
  approveAgentDraftAction,
  discardAgentDraftAction,
  getAgentDraftAction,
  regenerateAgentDraftAction,
  requestAgentDraftAction,
} from "@/app/_actions/agents";
import { revealPost } from "@/components/conversation/reply-bar";
import { KiBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icon";
import { useLoginPrompt } from "@/components/ui/login-prompt-dialog";
import { AGENT_ROLES, type AgentRole, agentRoleLabels } from "@/config/site";
import type { ActionResult } from "@/lib/action-result";
import { plural } from "@/lib/format";
import type { AgentDraftView } from "@/server/ai";

import { POLL_MS, quotaText, regenerationText } from "./agent-rules";

type AgentPanelProps = {
  /** Beitrag, zu dem der KI-Agent geholt wird */
  postId: string;
  /** der offene Entwurf des Mitglieds zu diesem Beitrag, falls einer wartet */
  initialDraft: AgentDraftView | null;
  /** wie viele Entwürfe heute noch möglich sind */
  initialQuota: AgentQuota;
  /** Name des Mitglieds: steht nach der Freigabe am Beitrag */
  approverName: string;
};

const OFFLINE = "Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";
type Busy = "request" | "approve" | "regenerate" | "discard" | null;

/**
 * KI-Agent im Gespräch. Ein Mitglied holt einen Agenten dazu (Rückfrage, Gegenrede oder
 * Zusammenfassung), sieht dessen Entwurf als Einzige oder Einziger und entscheidet: freigeben,
 * neu erzeugen oder verwerfen. Erst nach der Freigabe steht der Beitrag im Gespräch –
 * gekennzeichnet als KI-Beitrag mit „freigegeben von …“.
 */
export function AgentPanel({ postId, initialDraft, initialQuota, approverName }: AgentPanelProps) {
  const router = useRouter();
  const askLogin = useLoginPrompt();
  const [draft, setDraft] = useState<AgentDraftView | null>(initialDraft);
  const [quota, setQuota] = useState(initialQuota);
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<AgentRole>("rueckfrage");
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const titleId = useId();
  const rolesId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const working = useRef(false);

  // Rendert der Server neu (nach einer Freigabe, einem Seitenwechsel), gilt sein Stand.
  const [seen, setSeen] = useState({ draft: initialDraft, quota: initialQuota });
  if (seen.draft !== initialDraft || seen.quota !== initialQuota) {
    setSeen({ draft: initialDraft, quota: initialQuota });
    if (!busy) {
      setDraft(initialDraft);
      setQuota(initialQuota);
    }
  }

  const fail = useCallback(
    (result: { error: string; needsLogin?: boolean }) => {
      if (result.needsLogin) askLogin("Deine Sitzung ist abgelaufen. Melde dich an, um mit dem KI-Agenten weiterzumachen.");
      else setError(result.error);
    },
    [askLogin],
  );

  /** Führt eine Aktion aus – immer nur eine zugleich. */
  async function run<T>(kind: Exclude<Busy, null>, action: () => Promise<ActionResult<T>>, onOk: (result: { ok: true } & T) => void) {
    if (working.current) return;
    working.current = true;
    setBusy(kind);
    setError(null);
    setPollError(null);
    try {
      const result = await action();
      if (result.ok) onOk(result);
      else fail(result);
    } catch {
      setError(OFFLINE);
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  // Solange der Entwurf geschrieben wird, alle 1,5 s nachfragen – nur bei sichtbarem Tab.
  const pending = draft?.status === "pending";
  const [pollRound, setPollRound] = useState(0);
  useEffect(() => {
    if (!pending) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const schedule = () => {
      if (stopped || document.hidden) return;
      clearTimeout(timer);
      timer = setTimeout(ask, POLL_MS);
    };
    const ask = async () => {
      if (stopped || document.hidden) return;
      try {
        const result = await getAgentDraftAction(postId);
        if (stopped) return;
        if (!result.ok) {
          if (result.needsLogin) askLogin("Deine Sitzung ist abgelaufen. Melde dich an, um den Entwurf zu sehen.");
          setPollError(result.error);
          return;
        }
        failures = 0;
        if (!result.draft || result.draft.status !== "pending") {
          setDraft(result.draft);
          if (result.draft?.status === "ready") setStatus(`Der Entwurf des KI-Agenten (${result.draft.roleName}) ist da. Nur du siehst ihn.`);
          else if (result.draft?.status === "failed") setStatus("Der Entwurf des KI-Agenten ist nicht zustande gekommen.");
          return;
        }
      } catch {
        if (stopped) return;
        failures += 1;
        if (failures >= 4) {
          setPollError("Der Stand des Entwurfs ließ sich nicht abrufen. Prüf deine Verbindung.");
          return;
        }
      }
      schedule();
    };
    const onVisibility = () => {
      if (document.hidden) clearTimeout(timer);
      else schedule();
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pending, postId, askLogin, pollRound]);

  function request() {
    void run(
      "request",
      () => requestAgentDraftAction(postId, role),
      (result) => {
        setDraft(result.draft);
        setQuota(result.quota);
        setOpen(false);
        setStatus(`Der KI-Agent schreibt eine ${result.draft.roleName}. Das dauert einen Moment.`);
        panelRef.current?.focus({ preventScroll: true });
      },
    );
  }

  function approve(current: AgentDraftView) {
    void run(
      "approve",
      () => approveAgentDraftAction(current.id),
      (result) => {
        setDraft(null);
        setStatus(`Freigegeben. Der KI-Beitrag steht im Gespräch – gekennzeichnet und mit deinem Namen: freigegeben von ${approverName}.`);
        router.refresh();
        void waitFor(`beitrag-${result.postId}`).then((element) => (element ? revealPost(element) : undefined));
      },
    );
  }

  function regenerate(current: AgentDraftView) {
    void run(
      "regenerate",
      () => regenerateAgentDraftAction(current.id),
      (result) => {
        setDraft(result.draft);
        setStatus("Der KI-Agent schreibt einen neuen Entwurf.");
      },
    );
  }

  function discard(current: AgentDraftView) {
    void run(
      "discard",
      () => discardAgentDraftAction(current.id),
      () => {
        setDraft(null);
        setStatus("Entwurf verworfen. Im Gespräch ist nichts erschienen.");
        panelRef.current?.focus({ preventScroll: true });
      },
    );
  }

  const rule = (
    <p className="summon__note">
      Ein Mensch gibt jeden KI-Beitrag frei: du liest den Entwurf zuerst, und erst mit deiner Freigabe steht er im Gespräch.{" "}
      <Link className="link" href="/ki">
        So arbeiten KI-Agenten hier
      </Link>
    </p>
  );
  const errorNote = error ? (
    <p className="summon__error" role="alert">
      <Icon name="warnung" />
      <span>{error}</span>
    </p>
  ) : null;
  const live = (
    <p className="visually-hidden" role="status" aria-live="polite">
      {status}
    </p>
  );

  /* ── Es gibt einen Entwurf: der Maschinenblock, nur für dieses Mitglied ── */
  if (draft) {
    const roleName = agentRoleLabels[draft.role].name;
    return (
      <section ref={panelRef} className="summon summon--draft" id="ki" tabIndex={-1} aria-labelledby={titleId}>
        <h3 className="visually-hidden" id={titleId}>
          Entwurf des KI-Agenten ({roleName}) – nur du siehst ihn
        </h3>
        <div className={cx("ki", "ki--draft", draft.status === "pending" && "ki--working")} aria-busy={draft.status === "pending" || busy === "regenerate" || undefined}>
          <header className="ki__head">
            <KiBadge />
            <span className="ki__role">KI-Agent · {roleName}</span>
            <span className="ki__state">Entwurf</span>
          </header>

          {draft.status === "pending" ? (
            <>
              <p className="ki__text ki__text--working">
                Der KI-Agent liest das Gespräch und schreibt
                <span className="ki__dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              </p>
              <p className="ki__ok">
                <Icon name="verborgen" />
                <span>Nur du siehst den Entwurf. Du kannst weiterlesen – er bleibt hier, bis du entscheidest.</span>
              </p>
              {pollError ? (
                <div className="ki__actions">
                  <p className="summon__error" role="alert">
                    <Icon name="warnung" />
                    <span>{pollError}</span>
                  </p>
                  <Button
                    size="s"
                    onClick={() => {
                      setPollError(null);
                      setPollRound((round) => round + 1);
                    }}
                  >
                    Noch einmal nachsehen
                  </Button>
                </div>
              ) : null}
            </>
          ) : draft.status === "failed" ? (
            <>
              <p className="ki__text ki__text--failed">{draft.error ?? "Der Entwurf ist nicht zustande gekommen."}</p>
              {errorNote}
              <div className="ki__actions">
                {draft.regenerationsLeft > 0 ? (
                  <Button variant="primary" size="s" busy={busy === "regenerate"} onClick={() => regenerate(draft)}>
                    Noch einmal versuchen
                  </Button>
                ) : null}
                <Button variant="quiet" size="s" busy={busy === "discard"} onClick={() => discard(draft)}>
                  Verwerfen
                </Button>
                <span className="ki__left">{regenerationText(draft.regenerationsLeft)}</span>
              </div>
            </>
          ) : (
            <>
              <p className="ki__text">{draft.body}</p>
              <p className="ki__ok">
                <Icon name="verborgen" />
                <span>
                  Nur du siehst diesen Entwurf. Gibst du ihn frei, steht er im Gespräch als KI-Beitrag, <b>freigegeben von {approverName}</b>.
                </span>
              </p>
              {errorNote}
              <div className="ki__actions">
                <Button variant="primary" size="s" icon="check" busy={busy === "approve"} onClick={() => approve(draft)}>
                  Freigeben
                </Button>
                <Button size="s" busy={busy === "regenerate"} disabled={draft.regenerationsLeft <= 0} onClick={() => regenerate(draft)} aria-describedby={`${titleId}-left`}>
                  Neu erzeugen
                </Button>
                <Button variant="quiet" size="s" busy={busy === "discard"} onClick={() => discard(draft)}>
                  Verwerfen
                </Button>
                <span className="ki__left" id={`${titleId}-left`}>
                  {regenerationText(draft.regenerationsLeft)}
                </span>
              </div>
            </>
          )}
        </div>
        {rule}
        {live}
      </section>
    );
  }

  /* ── Kein Entwurf: der Agent lässt sich dazuholen ── */
  const exhausted = quota.remaining <= 0;
  return (
    <section ref={panelRef} className={cx("summon", open && "summon--open")} id="ki" tabIndex={-1} aria-labelledby={titleId}>
      <h3 className="summon__title" id={titleId}>
        <button type="button" className="summon__toggle" aria-expanded={open} aria-controls={rolesId} onClick={() => setOpen((value) => !value)}>
          <KiBadge />
          <span>KI-Agent dazuholen</span>
          <Icon name="pfeil" className="summon__chev" />
        </button>
      </h3>
      <div id={rolesId} hidden={!open}>
        <fieldset className="summon__roles" disabled={exhausted}>
          <legend className="visually-hidden">Rolle des KI-Agenten</legend>
          {AGENT_ROLES.map((value) => (
            <label key={value} className="summon__role">
              <input type="radio" name={`${rolesId}-role`} value={value} checked={role === value} onChange={() => setRole(value)} />
              <span className="summon__rolename">{agentRoleLabels[value].name}</span>
              <span className="summon__roledesc">{agentRoleLabels[value].description}</span>
            </label>
          ))}
        </fieldset>
        {errorNote}
        <div className="summon__go">
          <Button variant="primary" size="s" busy={busy === "request"} disabled={exhausted} onClick={request}>
            Entwurf schreiben lassen
          </Button>
          <span className="summon__quota">{quotaText(quota)}</span>
        </div>
        {rule}
      </div>
      {!open && quota.used > 0 && !exhausted ? <p className="visually-hidden">{plural(quota.remaining, "Entwurf", "Entwürfe")} heute noch möglich.</p> : null}
      {live}
    </section>
  );
}

/** Wartet kurz, bis ein Element im Dokument steht (die Seite wird gerade neu geladen). */
function waitFor(id: string, timeoutMs = 6000): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const look = () => {
      const found = document.getElementById(id);
      if (found) resolve(found);
      else if (Date.now() - started > timeoutMs) resolve(null);
      else window.setTimeout(look, 120);
    };
    look();
  });
}
