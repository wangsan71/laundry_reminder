FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build:assets && npm run build:node

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY migrations ./migrations
ENV PORT=8787 DB_PATH=/data/app.sqlite
VOLUME /data
EXPOSE 8787
CMD ["node", "dist/node/entry.mjs"]
