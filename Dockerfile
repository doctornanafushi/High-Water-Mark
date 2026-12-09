# High-Water Mark — デモ用コンテナ
#   docker build -t high-water-mark .
#   docker run --rm -p 8080:8080 high-water-mark            … ダッシュボードを起動しつつ、通しのデモを実行
#   docker run --rm -p 8080:8080 high-water-mark dashboard  … ダッシュボードだけ
# APIキーは不要（写真AIの判定は事前に実行した結果を使う）
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY data ./data
COPY scripts ./scripts
RUN chmod +x scripts/docker-entrypoint.sh && mkdir -p oracle/images
EXPOSE 8080
ENTRYPOINT ["scripts/docker-entrypoint.sh"]
CMD ["demo"]
