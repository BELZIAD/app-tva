@echo off
rem Demarre (ou redemarre) APP TVA sans effacer les donnees.
cd /d "%~dp0"
echo === Debut %date% %time% > lancer-app.log
docker compose up --build -d >> lancer-app.log 2>&1
echo === PS >> lancer-app.log
docker compose ps -a >> lancer-app.log 2>&1
echo === FIN >> lancer-app.log
start "" http://localhost:5173
