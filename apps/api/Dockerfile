FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/shared/package.json ./packages/shared/package.json

RUN npm ci

COPY . .

RUN npm run db:generate --workspace @clientsphere/api
RUN npm run build --workspace @clientsphere/api

ENV NODE_ENV=production
EXPOSE 4201
CMD ["npm", "run", "start", "--workspace", "@clientsphere/api"]