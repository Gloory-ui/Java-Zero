# syntax=docker/dockerfile:1

FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_YANDEX_CLIENT_ID
ARG SITE_INDEX
ENV NEXT_TELEMETRY_DISABLED=1

# Передаём публичные переменные в сборку только если они непустые, иначе Next.js запечёт ""
RUN set -e; \
  if [ -n "$NEXT_PUBLIC_SITE_URL" ]; then export NEXT_PUBLIC_SITE_URL; else unset NEXT_PUBLIC_SITE_URL; fi; \
  if [ -n "$NEXT_PUBLIC_YANDEX_CLIENT_ID" ]; then export NEXT_PUBLIC_YANDEX_CLIENT_ID; else unset NEXT_PUBLIC_YANDEX_CLIENT_ID; fi; \
  if [ -n "$SITE_INDEX" ]; then export SITE_INDEX; else unset SITE_INDEX; fi; \
  npm run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME="0.0.0.0"
ENV PORT=3000

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs

RUN mkdir -p .next && chown nextjs:nodejs .next

# Статика, standalone-сервер и каталоги, которые читаются через process.cwd() во время работы сервера
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/content ./content
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@fontsource ./node_modules/@fontsource

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
