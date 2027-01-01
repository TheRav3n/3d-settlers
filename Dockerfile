# The page and the rooms in one container. See README.md.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Language for players whose browser doesn't ask for one the game has: da, de, en, es, fr, no or sv
ARG VITE_DEFAULT_LANGUAGE=en
RUN VITE_DEFAULT_LANGUAGE=$VITE_DEFAULT_LANGUAGE npm run build \
  && npx wrangler deploy --dry-run --outdir worker
# Running the game only takes wrangler, in the version it was built with
RUN mkdir /runtime && cd /runtime && npm init -y > /dev/null \
  && npm install "wrangler@$(node -p "require('/app/node_modules/wrangler/package.json').version")"

FROM node:22-slim
# The rooms' runtime won't start without CA certificates, and the slim image has none
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# Wrangler's own tools for looking into the rooms must not be open to the players
ENV NODE_ENV=production X_LOCAL_EXPLORER=false X_LOCAL_OBSERVABILITY=false WRANGLER_SEND_METRICS=false CLOUDFLARE_CF_FETCH_ENABLED=false
WORKDIR /app
RUN mkdir /data && chown node:node /app /data
USER node
COPY --chown=node:node --from=build /runtime/node_modules ./node_modules
COPY --chown=node:node --from=build /app/wrangler.jsonc ./
COPY --chown=node:node --from=build /app/worker ./worker
COPY --chown=node:node --from=build /app/dist ./dist
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --start-period=20s CMD node -e "fetch('http://localhost:8080').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node_modules/.bin/wrangler", "dev", "worker/index.js", "--no-bundle", "--ip", "0.0.0.0", "--port", "8080", "--persist-to", "/data"]
