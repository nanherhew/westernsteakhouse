#!/usr/bin/env bash
# Actualiza una instalación existente de Western OS en EC2 después de git pull.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(git branch --show-current) != western-os/codespaces ]] || [[ ! -f .env ]]; then
  echo "Verifica la rama western-os/codespaces y el archivo .env de esta instalación." >&2
  exit 1
fi
node -e 'if (process.versions.node.split(".")[0] !== "24") throw new Error("Se requiere Node.js 24")'
npm ci --omit=dev --no-audit --no-fund
node --input-type=module -e 'await import("./server/app.js")'
sudo -n true
npm run backup
npm run migrate
sudo -n systemctl restart western-os
curl --retry 8 --retry-delay 1 --retry-connrefused -fsS http://127.0.0.1:3000/healthz
echo
curl -fsS http://127.0.0.1:3000/api/public/menu | node --input-type=module -e '
import {json} from "node:stream/consumers";
const menu=await json(process.stdin);
if(menu.channel!=="whatsapp"||!menu.groups?.length) throw new Error("Verifica la versión del servicio.");
console.log("Western OS activo. Carta de WhatsApp con "+menu.groups.length+" categorías.");
'
