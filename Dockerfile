FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src ./src
COPY web ./web

# Ma'lumotlar /data da (volume). node foydalanuvchisi — uid 1000.
ENV DB_PATH=/data/vocab.db \
    NODE_OPTIONS=--max-old-space-size=96
USER node

CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
