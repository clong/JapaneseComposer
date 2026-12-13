FROM node:22-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends sqlite3 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

RUN npm run build \
  && chown -R node:node /app

ENV NODE_ENV=production
ENV PORT=5173
ENV VOCAB_DB_PATH=/data/vocab.sqlite
ENV WORKSPACE_DB_PATH=/data/workspace.sqlite
ENV TUTOR_AUDIO_DIR=/data/tutor-audio-v2
ENV JMDICT_PATH=/data/JMdict_e
ENV JMDICT_ENTRIES_PATH=/data/jmdict-entries.json
ENV JMDICT_INDEX_PATH=/data/jmdict-index.json
ENV JMDICT_DB_PATH=/data/jmdict.sqlite

EXPOSE 5173

CMD ["sh", "-c", "mkdir -p /data && chown -R node:node /data && exec setpriv --reuid=\"$(id -u node)\" --regid=\"$(id -g node)\" --clear-groups node scripts/dev.js"]
