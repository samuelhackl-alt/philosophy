# Thinkle als Container: Next.js-Server, SQLite-Datenbank und Aufnahmen in einem Paket.
# Bauen:    docker build -t thinkle .
# Starten:  siehe compose.yaml (mit HTTPS über Caddy) oder README, Abschnitt „Online stellen“.

# ---------- 1 · Abhängigkeiten ----------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---------- 2 · Bauen ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---------- 3 · Betrieb ----------
FROM node:22-bookworm-slim AS run
# ffmpeg bereitet Audio- und Videoaufnahmen so auf, dass sie auf jedem Gerät abspielbar sind.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Die Migrationen der Datenbank (der Server liest sie beim Start aus /app/drizzle und bringt eine
# ältere Datenbank damit selbst auf den neuen Stand) und das Skript für Sicherungen. Beides legt
# schon der Bau ins Paket (next.config.ts, outputFileTracingIncludes); hier steht es noch einmal
# ausdrücklich, damit im Paket nie eine Migration fehlt.
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/scripts/backup.mjs ./scripts/backup.mjs
# Datenbank und Aufnahmen liegen in /data – dieses Verzeichnis muss dauerhaft gespeichert werden.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
