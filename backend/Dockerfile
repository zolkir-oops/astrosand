FROM node:20-alpine
WORKDIR /app

# Копируем статику фронта и бэкенд
COPY index.html ./index.html
COPY assets ./assets
COPY brainstorm-app ./brainstorm-app
COPY backend ./backend

ENV PORT=8123
ENV DATA_DIR=/data
EXPOSE 8123

CMD ["node", "backend/server.mjs"]
