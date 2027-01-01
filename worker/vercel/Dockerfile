FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS dependencies
WORKDIR /opt/codeatlas
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --include=dev --no-audit --no-fund

FROM dependencies AS build
COPY worker/ ./worker/
COPY lib/ ./lib/
RUN node node_modules/esbuild/bin/esbuild worker/main.ts --bundle --platform=node --format=esm --packages=external --outfile=worker/main.mjs

FROM dependencies AS runtime-dependencies
# Keep only the orchestrator's locked runtime dependencies, not the web app.
RUN node -e "const fs=require('node:fs');const p=require('./package.json');p.dependencies=Object.fromEntries(['@vercel/sandbox','pg','tar-stream','zod'].map(k=>[k,p.dependencies[k]]));delete p.devDependencies;fs.writeFileSync('package.json',JSON.stringify(p));" \
    && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-alpine3.25@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
        /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx
WORKDIR /opt/codeatlas
COPY --from=runtime-dependencies /opt/codeatlas/node_modules ./node_modules
COPY --from=dependencies /opt/codeatlas/node_modules/typescript ./node_modules/typescript
COPY --from=build /opt/codeatlas/worker/main.mjs ./worker/main.mjs
COPY worker/parser/ ./worker/parser/
COPY worker/certs/ ./worker/certs/
ENV NODE_ENV=production WORKER_SANDBOX=vercel
LABEL io.codeatlas.worker="vercel"
USER 10001:10001
ENTRYPOINT ["node", "--max-old-space-size=256", "worker/main.mjs"]
