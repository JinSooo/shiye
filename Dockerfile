FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund
FROM deps AS test
COPY *.ts pdf.mjs wx.mjs ./
USER node
RUN npm test
FROM deps AS service
COPY article.ts sources.ts pdf.mjs main.ts notion.ts queue.ts template.ts setup.ts wx.mjs ./
RUN mkdir /data && chown node:node /data
USER node
ENV CAPTURE_DATA=/data TZ=Asia/Shanghai
HEALTHCHECK --interval=30s --timeout=5s --start-period=70s CMD ["node","-e","if(Date.now()-require('fs').statSync('/data/heartbeat').mtimeMs>150000)process.exit(1)"]
CMD ["node","main.ts"]
