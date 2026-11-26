# syntax=docker/dockerfile:1
# Render uses linux/amd64. All engines are installed here; host .tools is excluded.
FROM node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS node
FROM python:3.12.16-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 AS engines
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates xz-utils \
    libgomp1 libsndfile1 libasound2 libfontconfig1 libfreetype6 libx11-6 libxext6 \
    libxrender1 libxi6 libxtst6 libgl1 libgtk-3-0 fonts-dejavu-core tini util-linux \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /install
COPY services/audio/requirements*.txt ./services/audio/
# The lock is the tested ONNX runtime. Basic Pitch's legacy metadata otherwise
# installs TensorFlow, which is deliberately not this application's engine.
RUN python -m venv /opt/audio-venv && /opt/audio-venv/bin/pip install --no-cache-dir --no-deps \
    -r services/audio/requirements.lock.txt -r services/audio/requirements-media.lock.txt
COPY scripts/setup-media.py scripts/setup-omr.mjs ./scripts/
RUN PIANO_MEDIA_DEST=/opt/media /opt/audio-venv/bin/python scripts/setup-media.py \
    && PIANO_OMR_DEST=/opt/omr PIANO_OMR_PLATFORM=22.04 node scripts/setup-omr.mjs
COPY services/audio/dependencies.py ./services/audio/
RUN PIANO_FFMPEG=/opt/media/ffmpeg PIANO_FFPROBE=/opt/media/ffprobe PIANO_DENO=/opt/media/deno \
    /opt/audio-venv/bin/python services/audio/dependencies.py \
    && _JAVA_OPTIONS=-Djava.awt.headless=true /opt/omr/opt/audiveris/bin/Audiveris -help >/dev/null

FROM node AS web-build
WORKDIR /build
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build


FROM engines AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=10000 \
    PIANO_PYTHON=/opt/audio-venv/bin/python PIANO_AUDIO_PORT=8766 \
    PIANO_AUDIO_DATA=/appdata/audio PIANO_FFMPEG=/opt/media/ffmpeg \
    PIANO_FFPROBE=/opt/media/ffprobe PIANO_DENO=/opt/media/deno \
    AUDIVERIS_BIN=/opt/omr/opt/audiveris/bin/Audiveris \
    TMPDIR=/tmp/piano-trainer PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    NUMBA_CACHE_DIR=/tmp/piano-trainer/numba OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=2 NUMBA_NUM_THREADS=2
RUN groupadd --gid 10001 piano && useradd --uid 10001 --gid piano --create-home --shell /bin/bash piano \
    && mkdir -p /appdata/audio /tmp/piano-trainer /home/piano/.ssh \
    && chmod 0700 /home/piano/.ssh \
    && chown -R piano:piano /app /appdata /tmp/piano-trainer /home/piano/.ssh
COPY --from=web-build --chown=piano:piano /build/.next/standalone ./
COPY --from=web-build --chown=piano:piano /build/.next/static ./.next/static
COPY --from=web-build --chown=piano:piano /build/public ./public
COPY --chown=piano:piano services/audio ./services/audio
COPY --chown=piano:piano scripts/production-* ./scripts/
USER piano
EXPOSE 10000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD node scripts/production-health.mjs
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "scripts/production-start.mjs"]

