#!/bin/sh
# Бэкап базы раз в сутки; храним 14 последних файлов.
set -u
while true; do
  file="/backups/ostatok-$(date +%Y-%m-%d_%H%M).sql.gz"
  if pg_dump -h db -U ostatok ostatok | gzip > "$file"; then
    echo "backup $file"
  fi
  # Старше 14 последних — удаляем
  ls -1t /backups/ostatok-*.sql.gz 2>/dev/null | tail -n +15 | while read -r old; do
    rm -f -- "$old"
  done
  sleep 86400
done
