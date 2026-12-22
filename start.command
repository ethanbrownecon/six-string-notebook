#!/bin/bash
# Opens Six String Notebook through a small local web server so YouTube videos can play inside it.
# Double-click this file. Keep the window open while you use the app; close it to stop.
cd "$(dirname "$0")" || exit 1
PORT=8765
if ! lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  python3 -m http.server $PORT --bind 127.0.0.1 >/dev/null 2>&1 &
  SERVER=$!
  sleep 1
fi
open "http://localhost:$PORT/"
if [ -n "$SERVER" ]; then
  echo "Six String Notebook is running at http://localhost:$PORT"
  echo "Keep this window open while you play. Close it to stop."
  wait $SERVER
else
  echo "Six String Notebook was already running. Opened it in your browser."
fi
