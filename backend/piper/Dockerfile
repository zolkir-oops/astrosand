FROM python:3.11-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends lame opus-tools ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir piper-tts

WORKDIR /app
COPY server.py /app/server.py

ENV VOICES_DIR=/voices
ENV PORT=5000
EXPOSE 5000

CMD ["python", "-u", "/app/server.py"]
