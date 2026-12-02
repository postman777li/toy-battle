FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY web/package.json ./web/package.json
COPY server/package.json ./server/package.json
COPY shared/package.json ./shared/package.json
COPY engine/package.json ./engine/package.json
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY web ./web
COPY server ./server
COPY shared ./shared
COPY engine ./engine
COPY scripts ./scripts
COPY maps ./maps
COPY tests ./tests
COPY docs/rule-acceptance-cases.json ./docs/rule-acceptance-cases.json
RUN pnpm build
FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001
RUN corepack enable
COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml /app/.npmrc ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server ./server
COPY --from=build /app/web/dist ./web/dist
USER node
EXPOSE 3001
CMD ["node", "server/dist/main.mjs"]
