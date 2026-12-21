# LAN multiplayer host: builds the game and serves it together with the WebSocket game server.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev && npm install --no-save --ignore-scripts tsx@4

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=5300 DIST=/app/dist SAVE_DIR=/app/saves
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src ./src
COPY --from=build /app/server ./server
COPY --from=build /app/package.json ./
# multiplayer saves live in a volume so an update keeps them
RUN mkdir -p /app/saves && chown node:node /app/saves
USER node
EXPOSE 5300
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:5300/healthz || exit 1
CMD ["node", "--import", "tsx", "server/server.ts"]
