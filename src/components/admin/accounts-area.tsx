import Link from "next/link";

import { reinstateAccountAction, suspendAccountAction } from "@/app/admin/actions";
import { Avatar } from "@/components/ui/avatar";
import { Badge, DemoBadge } from "@/components/ui/badge";
import { Button, LinkButton } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/field";
import { Tabs } from "@/components/ui/tabs";
import { formatDate, formatNumber, plural } from "@/lib/format";
import type { AccountView } from "@/server/moderation";

import { ConfirmButton } from "./confirm-button";
import { type AccountStatusFilter, adminHref } from "./params";

type AccountsAreaProps = {
  accounts: AccountView[];
  total: number;
  q: string;
  status: AccountStatusFilter;
  page: number;
  pageSize: number;
  viewerId: string;
};

function AccountRow({ account, viewerId }: { account: AccountView; viewerId: string }) {
  const own = account.id === viewerId;
  const suspended = account.status === "suspended";
  return (
    <li className="modaccount">
      <Avatar name={account.displayName} userId={account.id} avatarVersion={account.avatarVersion} size={44} />
      <div className="modaccount__main">
        <h3 className="modaccount__name">
          <Link href={`/koepfe/${account.username}`}>{account.displayName}</Link>
          {own ? <Badge variant="accent">Du</Badge> : null}
          {account.role === "admin" ? <Badge>Moderation</Badge> : null}
          {account.isDemo ? <DemoBadge /> : null}
          {suspended ? <Badge variant="danger">Gesperrt</Badge> : null}
        </h3>
        <p className="modaccount__handle">@{account.username}</p>
        <dl className="modaccount__facts">
          <div>
            <dt>E-Mail</dt>
            <dd>
              <span className="modaccount__mail">{account.email}</span> · {account.emailVerified ? "bestätigt" : "nicht bestätigt"}
            </dd>
          </div>
          <div>
            <dt>Dabei seit</dt>
            <dd>{formatDate(account.createdAt)}</dd>
          </div>
          <div>
            <dt>Beiträge</dt>
            <dd className="num">
              {formatNumber(account.postCount)} veröffentlicht
              {account.hiddenPostCount > 0 ? ` · ${formatNumber(account.hiddenPostCount)} ausgeblendet` : ""}
            </dd>
          </div>
          {account.openReportCount > 0 ? (
            <div>
              <dt>Meldungen</dt>
              <dd>{plural(account.openReportCount, "offene Meldung", "offene Meldungen")} gegen das Konto</dd>
            </div>
          ) : null}
        </dl>
        {account.tagline ? <p className="modaccount__tagline">{account.tagline}</p> : null}
      </div>
      <div className="modaccount__actions">
        {own ? (
          <p className="modaccount__hint">Dein eigenes Konto kannst du hier nicht sperren.</p>
        ) : suspended ? (
          <ConfirmButton
            label="Entsperren"
            context={`– Konto ${account.displayName}`}
            title="Konto entsperren?"
            action={reinstateAccountAction.bind(null, account.id)}
          >
            <p>
              {account.displayName} (@{account.username}) kann sich wieder anmelden. Die Beiträge des Kontos sind wieder öffentlich und in der Suche zu finden.
            </p>
          </ConfirmButton>
        ) : account.role === "admin" ? (
          <p className="modaccount__hint">Konten der Moderation lassen sich nicht sperren.</p>
        ) : (
          <ConfirmButton
            label="Sperren"
            context={`– Konto ${account.displayName}`}
            icon="sperren"
            title="Konto sperren?"
            danger
            action={suspendAccountAction.bind(null, account.id)}
          >
            <p>
              {account.displayName} (@{account.username}) wird sofort abgemeldet und kann sich nicht mehr anmelden. Alle Beiträge des Kontos verschwinden aus der Öffentlichkeit und aus der Suche; sie bleiben gespeichert.
            </p>
            <p>Offene Meldungen gegen das Konto sind damit erledigt. Die Sperre lässt sich hier wieder aufheben.</p>
          </ConfirmButton>
        )}
      </div>
    </li>
  );
}

/** Bereich „Konten“: suchen, nach Stand filtern, sperren und entsperren. Nur hier steht die E-Mail-Adresse. */
export function AccountsArea({ accounts, total, q, status, page, pageSize, viewerId }: AccountsAreaProps) {
  const href = (next: AccountStatusFilter) => adminHref("konten", { q, status: next });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const filtered = q !== "" || status !== "alle";
  return (
    <section className="modarea" aria-labelledby="mod-konten">
      <header className="modarea__head">
        <h2 className="modarea__title" id="mod-konten">
          Konten
        </h2>
      </header>

      <form className="modsearch" action="/admin" method="get" role="search" aria-label="Konten durchsuchen">
        <input type="hidden" name="bereich" value="konten" />
        {status !== "alle" ? <input type="hidden" name="status" value={status} /> : null}
        <Input label="Konten durchsuchen" hideLabel name="q" type="search" defaultValue={q} placeholder="Name, Benutzername oder E-Mail" maxLength={80} autoComplete="off" enterKeyHint="search" fieldClassName="modsearch__field" />
        <Button type="submit" icon="suche">
          Suchen
        </Button>
      </form>
      <Tabs
        variant="seg"
        className="modfilter"
        label="Konten nach Stand"
        current={href(status)}
        items={[
          { href: href("alle"), label: "Alle" },
          { href: href("aktiv"), label: "Aktiv" },
          { href: href("gesperrt"), label: "Gesperrt" },
        ]}
      />
      <p className="modarea__lead" role="status">
        {total === 0 ? "Kein Konto gefunden." : `${plural(total, "Konto", "Konten")}${q ? ` zu „${q}“` : ""}, die neuesten zuerst.`}
        {pages > 1 ? ` Seite ${page} von ${pages}.` : ""}
      </p>

      {accounts.length === 0 ? (
        <EmptyState
          as="h3"
          icon="koepfe"
          title={filtered ? "Dazu gibt es kein Konto." : "Noch gibt es keine Konten."}
          text={filtered ? "Prüf die Schreibweise oder nimm den Filter heraus." : undefined}
        >
          {filtered ? <LinkButton href={adminHref("konten")}>Alle Konten zeigen</LinkButton> : null}
        </EmptyState>
      ) : (
        <ul className="modlist modlist--rows">
          {accounts.map((account) => (
            <AccountRow key={account.id} account={account} viewerId={viewerId} />
          ))}
        </ul>
      )}

      {pages > 1 ? (
        <nav className="modmore" aria-label="Seiten der Kontenliste">
          {page > 1 ? (
            <LinkButton variant="quiet" icon="zurueck" href={adminHref("konten", { q, status, seite: page - 1 })}>
              Zurück
            </LinkButton>
          ) : null}
          {page < pages ? (
            <LinkButton iconEnd="weiter" href={adminHref("konten", { q, status, seite: page + 1 })}>
              Weitere Konten
            </LinkButton>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
