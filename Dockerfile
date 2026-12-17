# syntax=docker/dockerfile:1.7

# ---- build stage: compile TS, prune dev deps ----
FROM node:20-alpine AS build
WORKDIR /app

# Pin pnpm explicitly (corepack's latest pnpm requires Node 22). Keep in sync with packageManager in package.json.
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src
COPY widgets ./widgets
RUN pnpm build && pnpm prune --prod

# ---- runtime stage: minimal image with only what's needed at runtime ----
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# tini forwards SIGTERM to Node so the container stops cleanly.
RUN apk add --no-cache tini

# Runtime needs only compiled code, prod deps and the widget files (showcase.html, showcase.js).
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/widgets ./widgets
COPY package.json ./

# The http entrypoint reads $PORT (default 3000).
EXPOSE 3000

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/http.js"]
