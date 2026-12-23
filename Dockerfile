FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server.js package.json ./
COPY public ./public
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["node", "server.js"]
