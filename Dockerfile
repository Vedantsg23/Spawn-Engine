# The studio as one container. Build it from the repository root, because the
# server reads sandbox-template/ next to web/.
FROM node:24-slim AS build
WORKDIR /app/web
ENV NEXT_TELEMETRY_DISABLED=1
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY sandbox-template ../sandbox-template
COPY web ./
RUN npm run build && npm prune --omit=dev && rm -rf .next/cache

FROM node:24-slim
WORKDIR /app/web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 DATA_DIR=/data
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /data
EXPOSE 3000
# A mounted disk belongs to root, so hand it to the node user before dropping to that user.
CMD ["sh", "-c", "chown -R node:node \"$DATA_DIR\" && exec setpriv --reuid=node --regid=node --init-groups node node_modules/next/dist/bin/next start"]
