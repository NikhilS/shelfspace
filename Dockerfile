# syntax=docker/dockerfile:1

FROM --platform=linux/amd64 node:24-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG GIT_COMMIT_SHA=""
ARG GIT_COMMIT_TIMESTAMP=""
ENV GIT_COMMIT_SHA=${GIT_COMMIT_SHA} \
    GIT_COMMIT_TIMESTAMP=${GIT_COMMIT_TIMESTAMP}
RUN npm run build \
  && test -f build/server.cjs \
  && test ! -f dist/server.cjs \
  && test ! -f dist/server.cjs.map

FROM --platform=linux/amd64 node:24-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    NODE_OPTIONS="--enable-source-maps"

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/build ./build
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

RUN chown -R node:node /app
USER node

EXPOSE 8080

CMD ["node", "build/server.cjs"]
