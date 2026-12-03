#!/usr/bin/env bash
#
# One-time preparation of a fresh Ubuntu 22.04 / 24.04 server: Docker, git and,
# on small machines, a swap file (building the image on 1 GB of RAM needs it).
# Run as your normal user, not root:   ./deploy/setup-ubuntu.sh
#
set -euo pipefail

if [ "$(id -u)" = "0" ]; then
  echo "❌ root bilan emas, oddiy foydalanuvchi bilan ishga tushiring (sudo o'zi so'raladi)."
  exit 1
fi

echo "==> 1/3 Paketlar"
sudo apt-get update
sudo apt-get install -y ca-certificates curl git

echo "==> 2/3 Docker"
if command -v docker >/dev/null 2>&1; then
  echo "    Docker allaqachon o'rnatilgan."
else
  # Docker's own installer (https://get.docker.com). It is downloaded to a file first so you can read it.
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sudo sh /tmp/get-docker.sh
  sudo usermod -aG docker "$USER"
  echo "    Foydalanuvchi docker guruhiga qo'shildi: serverdan chiqib, qayta kiring."
fi
sudo docker compose version

echo "==> 3/3 Swap (kam xotirali server uchun)"
mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$mem_mb" -lt 2000 ] && [ -z "$(swapon --show --noheadings)" ]; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo "    2 GB swap yaratildi."
else
  echo "    Kerak emas (xotira: ${mem_mb} MB)."
fi

echo
echo "✅ Tayyor. Keyingi qadam: docs/DEPLOY.md dagi 4-bo'lim (.env yaratish)."
