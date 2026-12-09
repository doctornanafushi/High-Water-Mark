#!/bin/sh
# demo      … ダッシュボードを裏で起動し、通しのデモを実行。終わってもダッシュボードは動かし続ける
# dashboard … ダッシュボードだけ
# それ以外  … npm run <引数> を実行（例: keeper）
set -e
case "$1" in
  demo)
    npx tsx src/dashboard/server.ts &
    sleep 2
    echo "ダッシュボード: http://localhost:8080 （デモの進行に合わせて更新されます）"
    npx tsx src/demo.ts
    echo "デモ完了。ダッシュボードは動き続けます（Ctrl+C で終了）"
    wait
    ;;
  dashboard)
    exec npx tsx src/dashboard/server.ts
    ;;
  *)
    exec npm run "$@"
    ;;
esac
