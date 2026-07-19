FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY . .

RUN mkdir -p /app/.data

EXPOSE 3000

CMD ["node", "server.js"]
