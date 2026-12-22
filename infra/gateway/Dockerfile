# Cloud gateway image (plan 09). Build from the repository root:
#   docker build -f infra/gateway/Dockerfile -t bhramastra/api-gateway .
# Multi-stage: build the bundle with pnpm, copy only the bundle into a distroless image that runs as a non-root user.
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
COPY server ./server
COPY src ./src
COPY tsconfig.json ./
RUN pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm build:gateway

FROM gcr.io/distroless/nodejs22-debian12:nonroot
WORKDIR /app
COPY --from=build /app/dist-gateway/gateway.mjs ./gateway.mjs
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
USER nonroot
# Node itself is the entry point of this image; there is no shell and no package manager.
CMD ["gateway.mjs"]
