# Liberation matches Arial's widths and Noto covers ₹ and Telugu, so pages are
# measured the same way as on an office computer.
FROM node:22-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server.mjs .
USER node
# the only page this browser opens is FabFlow itself
ENV CHROME_PATH=/usr/bin/chromium CHROME_FLAGS=--no-sandbox
CMD ["node", "server.mjs"]
