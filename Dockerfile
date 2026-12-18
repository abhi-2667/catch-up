FROM node:26-bookworm-slim AS client
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/prisma ./prisma
RUN npm run prisma:generate
COPY server/src ./src
COPY --from=client /app/client/dist /app/client/dist
RUN mkdir -p /var/lib/hearth/uploads && chown -R node:node /var/lib/hearth
USER node
ENV NODE_ENV=production CLIENT_DIST_DIR=/app/client/dist UPLOAD_DIR=/var/lib/hearth/uploads HOST=0.0.0.0
EXPOSE 5000
CMD ["sh", "-c", "npm run prisma:migrate && exec node src/index.js"]
