#!/bin/sh
# demo      … start the dashboard in the background, then run the full demo; the dashboard keeps running afterwards
# dashboard … dashboard only
# anything else … runs npm run <arg> (e.g. keeper)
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
