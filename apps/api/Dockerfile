FROM node:22-alpine

WORKDIR /app

COPY . .

RUN npm ci
RUN npm run db:generate --workspace @clientsphere/api
RUN npm run build --workspace @clientsphere/api

ENV NODE_ENV=production
EXPOSE 4201

CMD ["npm", "run", "start", "--workspace", "@clientsphere/api"]