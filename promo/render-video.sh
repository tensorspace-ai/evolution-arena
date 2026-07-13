#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROMO_DIR="$ROOT_DIR/promo"
WORK_DIR="$PROMO_DIR/.work"
SOURCE_VIDEO="$WORK_DIR/evolution-arena-source.webm"
OUTPUT_VIDEO="$PROMO_DIR/evolution-arena-overview.mp4"
POSTER_IMAGE="$PROMO_DIR/evolution-arena-overview-poster.png"
SERVER_LOG="$WORK_DIR/vite.log"
PORT="${EVOLUTION_ARENA_PORT:-4178}"

mkdir -p "$WORK_DIR"
cd "$ROOT_DIR"

if [[ "${EVOLUTION_ARENA_SKIP_CAPTURE:-0}" != "1" ]]; then
  rm -f "$WORK_DIR"/*.webm
  npm run dev -- --host 127.0.0.1 --port "$PORT" >"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  cleanup() {
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  }
  trap cleanup EXIT

  for _ in {1..80}; do
    if curl --silent --fail "http://127.0.0.1:$PORT" >/dev/null; then
      break
    fi
    sleep 0.1
  done

  if ! curl --silent --fail "http://127.0.0.1:$PORT" >/dev/null; then
    echo "Vite did not start. See $SERVER_LOG" >&2
    exit 1
  fi

  EVOLUTION_ARENA_URL="http://127.0.0.1:$PORT" node "$PROMO_DIR/capture.mjs"
  cleanup
  trap - EXIT
elif [[ ! -f "$SOURCE_VIDEO" ]]; then
  echo "No source capture found at $SOURCE_VIDEO" >&2
  exit 1
fi

DURATION="$(ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$SOURCE_VIDEO")"
FADE_START="$(awk -v duration="$DURATION" 'BEGIN { value = duration - 2.2; if (value < 0) value = 0; printf "%.3f", value }')"
MUTATION_CUE="$(awk -v duration="$DURATION" 'BEGIN { value = duration * 0.61; printf "%d", value * 1000 }')"

ffmpeg -hide_banner -loglevel warning -y \
  -i "$SOURCE_VIDEO" \
  -f lavfi -t "$DURATION" -i "anoisesrc=color=pink:amplitude=0.4:sample_rate=48000" \
  -f lavfi -t "$DURATION" -i "sine=frequency=110:sample_rate=48000" \
  -f lavfi -t "$DURATION" -i "sine=frequency=164.81:sample_rate=48000" \
  -f lavfi -t "$DURATION" -i "sine=frequency=220:sample_rate=48000" \
  -f lavfi -t 1.4 -i "sine=frequency=659.25:sample_rate=48000" \
  -f lavfi -t 1.1 -i "sine=frequency=987.77:sample_rate=48000" \
  -filter_complex "
    [0:v]scale=1280:720:flags=lanczos,fps=30,eq=contrast=1.025:saturation=1.06:brightness=-0.006,fade=t=in:st=0:d=0.45,fade=t=out:st=${FADE_START}:d=2.2,format=yuv420p[v];
    [1:a]highpass=f=65,lowpass=f=850,volume=0.026[air];
    [2:a]volume=0.020,tremolo=f=0.10:d=0.38[low];
    [3:a]volume=0.012,tremolo=f=0.13:d=0.45[mid];
    [4:a]volume=0.006,tremolo=f=0.17:d=0.52[high];
    [5:a]afade=t=in:st=0:d=0.08,afade=t=out:st=0.25:d=1.1,volume=0.055,adelay=${MUTATION_CUE}|${MUTATION_CUE}[cue1];
    [6:a]afade=t=in:st=0:d=0.08,afade=t=out:st=0.18:d=0.85,volume=0.035,adelay=$((MUTATION_CUE + 180))|$((MUTATION_CUE + 180))[cue2];
    [air][low][mid][high][cue1][cue2]amix=inputs=6:duration=longest:normalize=0,
      aecho=0.8:0.85:650:0.10,
      afade=t=in:st=0:d=1.4,
      afade=t=out:st=${FADE_START}:d=2.2,
      volume=0.88,
      pan=stereo|c0=c0|c1=c0,
      loudnorm=I=-22:LRA=7:TP=-2[a]
  " \
  -map "[v]" -map "[a]" \
  -c:v libx264 -preset slow -crf 18 -profile:v high -level 4.1 \
  -c:a aac -b:a 192k -ar 48000 \
  -movflags +faststart -shortest \
  -metadata title="Evolution Arena — Game Overview" \
  -metadata comment="Captured from the live WebGL game with Playwright" \
  "$OUTPUT_VIDEO"

ffmpeg -hide_banner -loglevel warning -y \
  -ss 2.8 -i "$OUTPUT_VIDEO" -frames:v 1 -update 1 "$POSTER_IMAGE"

echo "$OUTPUT_VIDEO"
