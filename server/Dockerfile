# The MCP server's container for Cloud Run. Build from the repository root, because the server shares
# src/lib/vault.ts with the website:  docker build -f server/Dockerfile .

# Stage 1: install everything and bundle the TypeScript into one file, dist/index.js.
FROM node:24-slim AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/src ./src
COPY src/lib/vault.ts /app/src/lib/vault.ts
RUN npm run build

# Stage 2: only what runs. Production packages and the bundle; no compiler, tests or source.
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/server/dist ./dist
# Run as the image's unprivileged user, not root.
USER node
# Cloud Run sends traffic to PORT (8080); listen on all interfaces inside the container.
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
CMD ["node", "dist/index.js"]
