FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci && find node_modules -type f -name .coveralls.yml -delete
COPY . .
RUN npm run build

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && find node_modules -type f -name .coveralls.yml -delete

FROM node:24-alpine
WORKDIR /app

# Non-root user
RUN addgroup -g 1001 -S panel && adduser -u 1001 -S panel -G panel

COPY --from=deps /app/node_modules ./node_modules

COPY app.js server.js setup-password.js package.json ./
COPY public/index.html ./public/index.html
COPY --from=build /app/public/assets ./public/assets

# Ensure required directories exist even if empty
RUN mkdir -p public && chown -R panel:panel /app

USER panel

ENV PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:3000/healthz >/dev/null || exit 1

CMD ["node", "server.js"]
