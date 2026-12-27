FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The embedded database is baked in, so the fallback starts within a 512 MB instance.
RUN npm run build && node --import tsx src/server/prepare.ts && npm prune --omit=dev && chown -R node:node .data
ENV NODE_ENV=production
USER node
EXPOSE 8787
CMD ["node", "--max-old-space-size=200", "--import", "tsx", "src/server/index.ts"]
