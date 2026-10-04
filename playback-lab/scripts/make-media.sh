#!/bin/sh
# 同期の検証用素材を media/ に作る。映像は testsrc（動く図形と時刻の表示）、
# 音声は 1 秒ごとにビープを鳴らす（目と耳で位置を確かめるため）
set -eu
cd "$(dirname "$0")/.."
mkdir -p media
DURATION="${DURATION:-120}"

video() { # 名前 解像度 fps
  ffmpeg -y -v error -f lavfi -i "testsrc=size=$2:rate=$3:duration=$DURATION" \
    -c:v libx264 -preset veryfast -pix_fmt yuv420p -g 30 -an "media/$1.mp4"
}

ffmpeg -y -v error -f lavfi -i "sine=frequency=1000:beep_factor=4:duration=$DURATION" \
  -ar 48000 -ac 2 media/audio.wav
video lyric 1920x1200 60
video motion-1080 1920x1080 30
video motion-1440 2560x1440 30
video motion-2160 3840x2160 30
ls -lh media
