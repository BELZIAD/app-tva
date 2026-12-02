"""Jeu de données de DÉVELOPPEMENT pour essayer l'application de bout en bout.

Crée une société fictive, un utilisateur par rôle, un profil fiscal actif (régime débit,
mensuel — valeurs NON validées par l'expert-comptable), les périodes mensuelles de
l'année en cours et quelques écritures d'exemple. Refuse de tourner hors développement.

    docker compose --profile tools run --rm migrator python -m scripts.seed_dev

Le mot de passe commun est lu dans DEV_SEED_PASSWORD (12 caractères minimum) ou généré
et affiché une seule fois. Les comptes DAF, validateur et admin exigent un code TOTP :
leurs secrets sont affichés une seule fois, à ajouter dans une application d'authentification.
"""
import os
import secrets
import sys
from datetime import date
from decimal import Decimal

import psycopg

from app.security import encrypt_totp_secret, hash_password, new_totp_secret, totp_uri
from app.services.vat import vat_from_ht

COMPANY_NAME = "Société Démo SARL (DEV)"
USERS = [  # (email, rôle, TOTP obligatoire)
    ("admin@demo.local", "admin", True),
    ("daf@demo.local", "daf", True),
    ("saisie@demo.local", "preparer", False),
    ("validation@demo.local", "validator", True),
    ("audit@demo.local", "auditor", False),
]
CURRENCIES = [("MAD", "Dirham marocain"), ("EUR", "Euro"), ("USD", "Dollar américain")]


def month_bounds(year: int, month: int) -> tuple[date, date]:
    start = date(year, month, 1)
    following = date(year + (month == 12), month % 12 + 1, 1)
    return start, date.fromordinal(following.toordinal() - 1)


def set_actor(conn, user_id) -> None:
    conn.execute("SELECT set_config('app.user_id', %s, true)", (str(user_id),))


def add_entry(conn, company_id, period_id, author, kind, doc_date, invoice, party_id, ht, rate, category):
    ht, vat, ttc = vat_from_ht(Decimal(ht), Decimal(rate))
    set_actor(conn, author)
    entry_id = conn.execute(
        """INSERT INTO vat_entries (company_id, period_id, counterparty_id, entry_kind, category, document_date,
               invoice_number, currency_code, amount_ht, amount_vat, amount_ttc, created_by)
           VALUES (%s, %s, %s, %s, %s, %s, %s, 'MAD', %s, %s, %s, %s) RETURNING id""",
        (company_id, period_id, party_id, kind, category, doc_date, invoice, ht, vat, ttc, author),
    ).fetchone()[0]
    conn.execute(
        """INSERT INTO vat_entry_lines (company_id, entry_id, line_number, rate_snapshot, treatment_snapshot,
               amount_ht, amount_vat, amount_ttc)
           VALUES (%s, %s, 1, %s, 'standard', %s, %s, %s)""",
        (company_id, entry_id, Decimal(rate), ht, vat, ttc),
    )
    return entry_id, ttc


def main() -> int:
    if os.getenv("APP_ENV", "development") != "development":
        print("seed_dev refuse de tourner hors APP_ENV=development.", file=sys.stderr)
        return 2
    password = os.getenv("DEV_SEED_PASSWORD") or secrets.token_urlsafe(12)
    try:
        password_hash = hash_password(password)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 2

    today = date.today()
    with psycopg.connect(
        host=os.getenv("POSTGRES_HOST", "db"),
        port=int(os.getenv("POSTGRES_PORT", "5432")),
        dbname=os.getenv("POSTGRES_DB", "app_tva_dev"),
        user=os.getenv("DB_MIGRATOR_USER", "tva_migrator"),
        password=os.getenv("DB_MIGRATOR_PASSWORD", ""),
    ) as conn:
        conn.execute("SET ROLE tva_schema_owner")
        if conn.execute("SELECT 1 FROM companies WHERE legal_name = %s", (COMPANY_NAME,)).fetchone():
            print("La société de développement existe déjà (réinitialisez la base pour recommencer).", file=sys.stderr)
            return 1
        for code, name in CURRENCIES:
            conn.execute(
                "INSERT INTO currencies (code, name, minor_unit) VALUES (%s, %s, 2) ON CONFLICT (code) DO NOTHING",
                (code, name),
            )

        ids, totp_secrets = {}, {}
        for email, role, needs_mfa in USERS:
            secret = new_totp_secret() if needs_mfa else None
            ids[role] = conn.execute(
                """INSERT INTO app_users (email, password_hash, is_active, password_reset_required,
                       mfa_secret_ciphertext, mfa_enrolled_at, password_changed_at)
                   VALUES (%s, %s, TRUE, FALSE, %s, %s, now()) RETURNING id""",
                (email, password_hash, encrypt_totp_secret(secret) if secret else None, today if secret else None),
            ).fetchone()[0]
            if secret:
                totp_secrets[email] = secret

        admin = ids["admin"]
        set_actor(conn, admin)
        company_id = conn.execute(
            """INSERT INTO companies (legal_name, country_code, tax_identifier, functional_currency, created_by)
               VALUES (%s, 'MA', 'ICE-DEV-000000000', 'MAD', %s) RETURNING id""",
            (COMPANY_NAME, admin),
        ).fetchone()[0]
        for email, role, _ in USERS:
            conn.execute(
                "INSERT INTO company_memberships (company_id, user_id, role_name, created_by) VALUES (%s, %s, %s, %s)",
                (company_id, ids[role], role, admin),
            )

        # Profil fiscal : créé par l'admin, activé par le DAF (un autre utilisateur, avec référence).
        profile_id = conn.execute(
            """INSERT INTO fiscal_profile_versions (company_id, valid_from, vat_regime, filing_period,
                   rounding_policy, rounding_mode, rounding_scale, created_by)
               VALUES (%s, %s, 'debit', 'monthly', 'per_line', 'half_up', 2, %s) RETURNING id""",
            (company_id, date(today.year, 1, 1), admin),
        ).fetchone()[0]
        set_actor(conn, ids["daf"])
        conn.execute(
            "UPDATE fiscal_profile_versions SET status = 'active', source_reference = %s WHERE id = %s",
            ("DEV — hypothèses non validées par l'expert-comptable", profile_id),
        )

        # Périodes mensuelles de janvier au mois suivant, créées par l'admin (le DAF pourra les clôturer).
        set_actor(conn, admin)
        periods = {}
        last_month = today.month + 1
        for index in range(last_month):
            year, month = today.year + index // 12, index % 12 + 1
            start, end = month_bounds(year, month)
            periods[(year, month)] = conn.execute(
                """INSERT INTO accounting_periods (company_id, period_start, period_end, created_by)
                   VALUES (%s, %s, %s, %s) RETURNING id""",
                (company_id, start, end, admin),
            ).fetchone()[0]

        preparer, validator = ids["preparer"], ids["validator"]
        set_actor(conn, preparer)
        parties = {}
        for name, kind in [("Atlas Retail SARL", "customer"), ("Casa Office Supplies", "supplier"),
                           ("Maghreb Logistique", "supplier")]:
            parties[name] = conn.execute(
                """INSERT INTO counterparties (company_id, display_name, normalized_name, party_kind, created_by)
                   VALUES (%s, %s, %s, %s, %s) RETURNING id""",
                (company_id, name, name.lower(), kind, preparer),
            ).fetchone()[0]

        # Mois précédent : écritures approuvées et réglées. Mois courant : brouillons à faire valider.
        prev_year, prev_month = (today.year, today.month - 1) if today.month > 1 else (today.year, 1)
        prev_period = periods[(prev_year, prev_month)]
        current_period = periods[(today.year, today.month)]
        approved = [
            add_entry(conn, company_id, prev_period, preparer, "collected", date(prev_year, prev_month, 5),
                      "FAC-DEV-001", parties["Atlas Retail SARL"], "12000.00", "20", "goods_services"),
            add_entry(conn, company_id, prev_period, preparer, "deductible", date(prev_year, prev_month, 9),
                      "CO-7781", parties["Casa Office Supplies"], "4500.00", "20", "goods_services"),
            add_entry(conn, company_id, prev_period, preparer, "deductible", date(prev_year, prev_month, 18),
                      "ML-2291", parties["Maghreb Logistique"], "2000.00", "14", "goods_services"),
        ]
        for entry_id, ttc in approved:
            set_actor(conn, preparer)
            conn.execute("UPDATE vat_entries SET status = 'submitted' WHERE id = %s", (entry_id,))
            conn.execute(
                """INSERT INTO entry_payments (company_id, entry_id, payment_date, amount, currency_code, recorded_by)
                   VALUES (%s, %s, %s, %s, 'MAD', %s)""",
                (company_id, entry_id, date(prev_year, prev_month, 25), ttc, preparer),
            )
            set_actor(conn, validator)
            conn.execute("UPDATE vat_entries SET status = 'approved' WHERE id = %s", (entry_id,))

        day = min(today.day, 28)
        add_entry(conn, company_id, current_period, preparer, "collected", date(today.year, today.month, 1),
                  "FAC-DEV-002", parties["Atlas Retail SARL"], "8500.00", "20", "goods_services")
        add_entry(conn, company_id, current_period, preparer, "deductible", date(today.year, today.month, day),
                  "CO-7802", parties["Casa Office Supplies"], "15000.00", "20", "fixed_assets")

    print(f"Société de développement créée : {COMPANY_NAME} ({company_id})")
    print("Comptes (même mot de passe pour tous) :")
    for email, role, _ in USERS:
        print(f"  {role:<10} {email}")
    if not os.getenv("DEV_SEED_PASSWORD"):
        print(f"Mot de passe généré (affiché une seule fois) : {password}")
    print("Secrets TOTP (affichés une seule fois, à ajouter dans une application d'authentification) :")
    for email, secret in totp_secrets.items():
        print(f"  {email}: {secret}\n    {totp_uri(secret, email)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
