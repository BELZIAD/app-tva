"""Create a company and its first administrator (with TOTP enrolment).

Run once per company, with the migrator role, because row level security gives the
runtime role no way to create a company that does not exist yet:

    docker compose --profile tools run --rm migrator python -m scripts.bootstrap_company \
        --company "Ma Société SARL" --email admin@example.com

The password is read from BOOTSTRAP_ADMIN_PASSWORD or prompted. The TOTP secret is
printed once; scan it with an authenticator app.
"""
import argparse
import getpass
import os
import sys

import psycopg

from app.security import encrypt_totp_secret, hash_password, new_totp_secret, totp_uri

CURRENCIES = [("MAD", "Dirham marocain"), ("EUR", "Euro"), ("USD", "Dollar américain")]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--company", required=True, help="Raison sociale")
    parser.add_argument("--email", required=True, help="E-mail de l'administrateur")
    parser.add_argument("--country", default="MA")
    parser.add_argument("--tax-id", default=None, help="Identifiant fiscal (IF/ICE)")
    args = parser.parse_args()

    password = os.getenv("BOOTSTRAP_ADMIN_PASSWORD") or getpass.getpass("Mot de passe administrateur : ")
    try:
        password_hash = hash_password(password)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 2
    secret = new_totp_secret()

    with psycopg.connect(
        host=os.getenv("POSTGRES_HOST", "db"),
        port=int(os.getenv("POSTGRES_PORT", "5432")),
        dbname=os.getenv("POSTGRES_DB", "app_tva_dev"),
        user=os.getenv("DB_MIGRATOR_USER", "tva_migrator"),
        password=os.getenv("DB_MIGRATOR_PASSWORD", ""),
    ) as conn:
        conn.execute("SET ROLE tva_schema_owner")
        for code, name in CURRENCIES:
            conn.execute(
                "INSERT INTO currencies (code, name, minor_unit) VALUES (%s, %s, 2) ON CONFLICT (code) DO NOTHING",
                (code, name),
            )
        user_id = conn.execute(
            """INSERT INTO app_users (email, password_hash, is_active, password_reset_required,
                                      mfa_secret_ciphertext, mfa_enrolled_at, password_changed_at)
               VALUES (%s, %s, TRUE, FALSE, %s, now(), now()) RETURNING id""",
            (args.email, password_hash, encrypt_totp_secret(secret)),
        ).fetchone()[0]
        conn.execute("SELECT set_config('app.user_id', %s, true)", (str(user_id),))
        company_id = conn.execute(
            """INSERT INTO companies (legal_name, country_code, tax_identifier, functional_currency, created_by)
               VALUES (%s, %s, %s, 'MAD', %s) RETURNING id""",
            (args.company, args.country.upper(), args.tax_id, user_id),
        ).fetchone()[0]
        conn.execute(
            "INSERT INTO company_memberships (company_id, user_id, role_name, created_by) VALUES (%s, %s, 'admin', %s)",
            (company_id, user_id, user_id),
        )

    print(f"Société créée : {company_id}\nAdministrateur : {args.email}")
    print("Enrôlez le TOTP (affiché une seule fois) :")
    print(f"  secret : {secret}\n  uri    : {totp_uri(secret, args.email)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
