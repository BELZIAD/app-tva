@echo off
rem Reinitialise l environnement de DEV : efface la base, relance tout, applique les migrations et cree les comptes de test.
cd /d "%~dp0"
echo === Debut %date% %time% > lancer-app.log
docker compose --profile dev --profile tools down -v --remove-orphans >> lancer-app.log 2>&1
echo === UP >> lancer-app.log
docker compose up --build -d >> lancer-app.log 2>&1
echo === MIGRATIONS >> lancer-app.log
docker compose --profile tools run --build --rm migrator >> lancer-app.log 2>&1
echo === SEED >> lancer-app.log
docker compose --profile tools run --rm migrator python -m scripts.seed_dev >> lancer-app.log 2>&1
echo === PS >> lancer-app.log
docker compose ps -a >> lancer-app.log 2>&1
echo === FIN >> lancer-app.log
