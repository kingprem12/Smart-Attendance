# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# DENDO PEOPLE — backend production image (TECH_STACK §62)
#
# Multi-stage: build dependencies and TypeScript never reach the running image,
# which keeps it small and removes compilers from the attack surface.
#
# Deliberately NOT run here: database migrations. See docs/DEPLOYMENT.md — with
# more than one task running, every task would race to migrate on boot.
# ---------------------------------------------------------------------------

# --- deps: install everything needed to build ------------------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# npm ci, not install: the lockfile is the contract, and the build must not
# silently resolve different versions from a developer's machine.
RUN npm ci

# --- build: compile TypeScript and generate the Prisma client --------------
FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json tsconfig.json ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma generate
RUN npm run build

# --- runtime: production dependencies and compiled output only -------------
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# dumb-init makes PID 1 forward signals properly, so SIGTERM reaches the app
# and the graceful shutdown in server.ts actually runs. Without it Node sits at
# PID 1 and container stops become hard kills.
RUN apk add --no-cache dumb-init

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# The generated Prisma client is a build artefact, not a dependency install, so
# it is copied rather than regenerated.
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma/client ./node_modules/@prisma/client
COPY --from=build /app/dist ./dist
# Migrations ship with the image so a release task can apply them from the same
# artefact that will serve traffic — no drift between what migrated and what runs.
COPY --from=build /app/prisma ./prisma

# Run unprivileged. The node image provides an unused `node` user for this.
USER node

EXPOSE 4000

# Uses the app's own health route, so the check exercises the real stack rather
# than merely proving the process is alive.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/src/server.js"]
