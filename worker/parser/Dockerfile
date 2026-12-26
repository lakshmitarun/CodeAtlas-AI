FROM node:24-bookworm-slim
WORKDIR /opt/codeatlas
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --include=dev --no-audit --no-fund && npm cache clean --force
COPY worker/parser/ ./worker/parser/
USER 10001:10001
ENTRYPOINT ["node", "--max-old-space-size=256", "worker/parser/main.mjs"]
