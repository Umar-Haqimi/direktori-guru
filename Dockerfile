# Direktori Guru — OIDC identity provider and teacher directory.
# The Node major in FROM must match .nvmrc (26). node:sqlite and crypto.argon2 are built in: no compilers needed.

# Stage 1: install everything and build the React app
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: runtime — backend production dependencies + built SPA only
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8000 \
    HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
# server code, scripts/ (create-owner, reset-owner), client-kit/ (export scripts operators copy out) and docs/
COPY . .
COPY --from=build /app/frontend/dist frontend/dist

# SQLite lives in /app/database: mount a volume here (and include it in the nightly backup).
# Run as the unprivileged "node" user that ships with the image.
RUN mkdir -p database && chown -R node:node database
VOLUME ["/app/database"]
USER node

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

# Same command as `npm start` (package.json: node --env-file-if-exists=.env server.js), but node is PID 1 so it
# receives SIGTERM from `docker stop` / Dokploy redeploys directly. In the container the environment comes from the
# platform (.env is dockerignored).
CMD ["node", "--env-file-if-exists=.env", "server.js"]
