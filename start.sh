#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ ! -e .env ]; then
  password=$(openssl rand -hex 32)
  (umask 077; set -C; printf 'POSTGRES_PASSWORD=%s\n' "$password" > .env)
fi
docker compose up -d --build --wait --wait-timeout 180
docker compose ps
