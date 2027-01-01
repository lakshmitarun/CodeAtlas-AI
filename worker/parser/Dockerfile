FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS dependencies
WORKDIR /opt/codeatlas
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --include=dev --no-audit --no-fund && npm cache clean --force

FROM node:24-alpine3.25@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
# Runtime only: the parser never installs packages or executes repository tools.
# GNU timeout preserves the independently tested watchdog interface.
RUN apk upgrade --no-cache \
    && apk add --no-cache coreutils \
    && rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
        /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx
WORKDIR /opt/codeatlas
COPY --from=dependencies /opt/codeatlas/node_modules/typescript ./node_modules/typescript
COPY worker/parser/ ./worker/parser/
RUN mkdir /opt/codeatlas/scratch && chown 10001:10001 /opt/codeatlas/scratch
LABEL io.codeatlas.parser="1"
USER 10001:10001
ENTRYPOINT ["timeout", "--signal=KILL", "130s", "node", "--max-old-space-size=256", "worker/parser/main.mjs"]
