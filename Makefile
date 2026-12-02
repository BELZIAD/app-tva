.PHONY: up down logs ps migrate seed-dev test test-api shell-frontend shell-api db-shell

up:
	docker compose up --build -d

down:
	docker compose down

logs:
	docker compose logs -f --tail=200

ps:
	docker compose ps

migrate:
	docker compose --profile tools run --build --rm migrator

seed-dev:
	docker compose --profile tools run --build --rm migrator python -m scripts.seed_dev

test:
	docker compose run --build --rm --no-deps frontend npm test

test-api:
	docker compose run --build --rm --no-deps api python -m unittest discover -s tests -v

shell-frontend:
	docker compose exec frontend sh

shell-api:
	docker compose exec api sh

db-shell:
	docker compose exec db sh -lc 'exec psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'
