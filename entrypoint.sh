#!/bin/sh
# Render Railway's $PORT into the nginx config, then chain to the upstream
# Invoice Ninja init.sh which handles migrations + admin bootstrap before
# exec'ing supervisord.
set -eu

: "${PORT:=8080}"
export PORT

mkdir -p /etc/nginx/conf.d
envsubst '${PORT}' \
    < /etc/nginx/templates/laravel.conf.template \
    > /etc/nginx/conf.d/laravel.conf

exec /usr/local/bin/init.sh "$@"
