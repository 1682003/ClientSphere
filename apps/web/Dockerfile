FROM node:22-alpine

WORKDIR /app

ARG NEXT_PUBLIC_API_URL=http://localhost:4201/api/v1
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

COPY . .

RUN npm ci
RUN npm run build --workspace @clientsphere/web

ENV NODE_ENV=production
EXPOSE 3201

CMD ["npm", "run", "start", "--workspace", "@clientsphere/web"]