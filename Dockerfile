FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev && mkdir -p .data && chown -R node:node .data
ENV NODE_ENV=production
USER node
EXPOSE 8787
CMD ["npm", "start"]
