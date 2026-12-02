from datetime import date
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from ..deps import ROLES_READ, ROLES_WRITE_ENTRIES, Context, require_roles
from ..services.vat import Entry, Payment, compute_period, money, vat_from_ht, vat_from_ttc

router = APIRouter(tags=["comptabilité"])

read_ctx = require_roles(*ROLES_READ)
write_ctx = require_roles(*ROLES_WRITE_ENTRIES)
daf_ctx = require_roles("daf")
decide_ctx = require_roles("validator", "daf")


# ---------- périodes ----------
class PeriodIn(BaseModel):
    period_start: date
    period_end: date


@router.get("/periods")
def list_periods(ctx: Context = Depends(read_ctx)) -> list[dict]:
    return ctx.conn.execute(
        "SELECT id, period_start, period_end, status FROM accounting_periods ORDER BY period_start DESC"
    ).fetchall()


@router.post("/periods", status_code=201)
def create_period(body: PeriodIn, ctx: Context = Depends(daf_ctx)) -> dict:
    if body.period_end < body.period_start:
        raise HTTPException(422, "La fin de période précède son début.")
    return ctx.conn.execute(
        """INSERT INTO accounting_periods (company_id, period_start, period_end)
           VALUES (%s, %s, %s) RETURNING id, period_start, period_end, status""",
        (ctx.company_id, body.period_start, body.period_end),
    ).fetchone()


@router.post("/periods/{period_id}/close")
def close_period(period_id: UUID, ctx: Context = Depends(daf_ctx)) -> dict:
    row = ctx.conn.execute(
        "UPDATE accounting_periods SET status = 'closed' WHERE id = %s RETURNING id, status", (period_id,)
    ).fetchone()
    if not row:
        raise HTTPException(404, "Période introuvable.")
    return row


# ---------- écritures ----------
class EntryIn(BaseModel):
    period_id: UUID
    entry_kind: str = Field(pattern="^(collected|deductible)$")
    document_date: date
    invoice_number: str | None = Field(default=None, max_length=80)
    counterparty_name: str | None = Field(default=None, max_length=200)
    category: str | None = Field(default=None, max_length=60)
    currency_code: str = Field(default="MAD", pattern="^[A-Z]{3}$")
    exchange_rate: Decimal | None = Field(default=None, gt=0)
    exchange_rate_date: date | None = None
    vat_rate: Decimal = Field(ge=0, le=100)
    amount_ht: Decimal | None = None  # fournir HT ou TTC (négatif pour un avoir)
    amount_ttc: Decimal | None = None


def _counterparty_id(ctx: Context, name: str | None, kind: str) -> UUID | None:
    if not name or not name.strip():
        return None
    normalized = " ".join(name.lower().split())
    party_kind = "customer" if kind == "collected" else "supplier"
    row = ctx.conn.execute(
        """INSERT INTO counterparties (company_id, display_name, normalized_name, party_kind, created_by)
           VALUES (%s, %s, %s, %s, %s)
           ON CONFLICT (company_id, normalized_name, party_kind) DO UPDATE SET display_name = counterparties.display_name
           RETURNING id""",
        (ctx.company_id, name.strip(), normalized, party_kind, ctx.user_id),
    ).fetchone()
    return row["id"]


@router.post("/entries", status_code=201)
def create_entry(body: EntryIn, ctx: Context = Depends(write_ctx)) -> dict:
    if (body.amount_ht is None) == (body.amount_ttc is None):
        raise HTTPException(422, "Fournissez soit amount_ht, soit amount_ttc.")
    period = ctx.conn.execute(
        "SELECT period_start, period_end, status FROM accounting_periods WHERE id = %s", (body.period_id,)
    ).fetchone()
    if not period:
        raise HTTPException(404, "Période introuvable.")
    if period["status"] != "open":
        raise HTTPException(409, "La période est clôturée.")
    if not period["period_start"] <= body.document_date <= period["period_end"]:
        raise HTTPException(422, "La date de la pièce doit appartenir à la période sélectionnée.")
    ht, vat, ttc = (
        vat_from_ht(body.amount_ht, body.vat_rate)
        if body.amount_ht is not None
        else vat_from_ttc(body.amount_ttc, body.vat_rate)
    )
    if body.currency_code != "MAD":
        if body.exchange_rate is None or body.exchange_rate_date is None:
            raise HTTPException(422, "Taux et date de change requis hors MAD.")
        ht_mad = money(ht * body.exchange_rate)
        vat_mad = money(vat * body.exchange_rate)
        ttc_mad = ht_mad + vat_mad
    else:
        ht_mad = vat_mad = ttc_mad = None
    counterparty = _counterparty_id(ctx, body.counterparty_name, body.entry_kind)
    entry = ctx.conn.execute(
        """INSERT INTO vat_entries (company_id, period_id, counterparty_id, entry_kind, category, document_date,
               invoice_number, currency_code, exchange_rate, exchange_rate_date,
               amount_ht, amount_vat, amount_ttc, amount_ht_mad, amount_vat_mad, amount_ttc_mad, created_by)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (ctx.company_id, body.period_id, counterparty, body.entry_kind, body.category, body.document_date,
         body.invoice_number, body.currency_code,
         body.exchange_rate if body.currency_code != "MAD" else None,
         body.exchange_rate_date if body.currency_code != "MAD" else None,
         ht, vat, ttc, ht_mad, vat_mad, ttc_mad, ctx.user_id),
    ).fetchone()
    ctx.conn.execute(
        """INSERT INTO vat_entry_lines (company_id, entry_id, line_number, rate_snapshot, treatment_snapshot,
                                         amount_ht, amount_vat, amount_ttc)
           VALUES (%s, %s, 1, %s, 'standard', %s, %s, %s)""",
        (ctx.company_id, entry["id"], body.vat_rate, ht, vat, ttc),
    )
    return {"id": entry["id"], "amount_ht": ht, "amount_vat": vat, "amount_ttc": ttc}


@router.get("/entries")
def list_entries(
    period_id: UUID | None = None,
    status: str | None = Query(default=None, pattern="^(draft|submitted|approved|rejected)$"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    ctx: Context = Depends(read_ctx),
) -> list[dict]:
    return ctx.conn.execute(
        """SELECT e.id, e.period_id, e.entry_kind, e.category, e.document_date, e.invoice_number,
                  e.currency_code, e.amount_ht, e.amount_vat, e.amount_ttc, e.status, e.decision_reason,
                  e.created_by, e.submitted_by, e.approved_by, c.display_name AS counterparty,
                  (SELECT min(l.rate_snapshot) FROM vat_entry_lines l WHERE l.entry_id = e.id) AS vat_rate,
                  COALESCE((SELECT sum(p.amount) FROM entry_payments p WHERE p.entry_id = e.id), 0) AS paid,
                  (SELECT max(p.payment_date) FROM entry_payments p WHERE p.entry_id = e.id) AS last_payment_date
           FROM vat_entries e LEFT JOIN counterparties c ON c.id = e.counterparty_id
           WHERE (%(p)s::uuid IS NULL OR e.period_id = %(p)s) AND (%(s)s::text IS NULL OR e.status = %(s)s)
           ORDER BY e.document_date DESC, e.created_at DESC LIMIT %(l)s OFFSET %(o)s""",
        {"p": period_id, "s": status, "l": limit, "o": offset},
    ).fetchall()


class PaymentIn(BaseModel):
    payment_date: date
    amount: Decimal = Field(gt=0)
    currency_code: str = Field(default="MAD", pattern="^[A-Z]{3}$")
    exchange_rate_to_mad: Decimal | None = Field(default=None, gt=0)
    source_reference: str | None = Field(default=None, max_length=120)


@router.post("/entries/{entry_id}/payments", status_code=201)
def add_payment(entry_id: UUID, body: PaymentIn, ctx: Context = Depends(write_ctx)) -> dict:
    entry = ctx.conn.execute(
        "SELECT amount_ttc, currency_code FROM vat_entries WHERE id = %s FOR UPDATE", (entry_id,)
    ).fetchone()
    if not entry:
        raise HTTPException(404, "Écriture introuvable.")
    if body.currency_code != entry["currency_code"]:
        raise HTTPException(422, "Le règlement doit être dans la devise de la pièce.")
    paid = ctx.conn.execute(
        "SELECT COALESCE(sum(amount), 0) AS paid FROM entry_payments WHERE entry_id = %s", (entry_id,)
    ).fetchone()["paid"]
    if paid + body.amount > abs(entry["amount_ttc"]):
        raise HTTPException(409, "Les règlements dépasseraient le montant TTC de la pièce.")
    return ctx.conn.execute(
        """INSERT INTO entry_payments (company_id, entry_id, payment_date, amount, currency_code,
                                       exchange_rate_to_mad, source_reference, recorded_by)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id, payment_date, amount""",
        (ctx.company_id, entry_id, body.payment_date, body.amount, body.currency_code,
         body.exchange_rate_to_mad if body.currency_code != "MAD" else None,
         body.source_reference, ctx.user_id),
    ).fetchone()


class DecisionIn(BaseModel):
    reason: str | None = Field(default=None, max_length=500)


def _transition(ctx: Context, entry_id: UUID, new_status: str, reason: str | None = None) -> dict:
    row = ctx.conn.execute(
        "UPDATE vat_entries SET status = %s, decision_reason = %s WHERE id = %s RETURNING id, status",
        (new_status, reason, entry_id),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Écriture introuvable.")
    return row


@router.post("/entries/{entry_id}/submit")
def submit_entry(entry_id: UUID, ctx: Context = Depends(write_ctx)) -> dict:
    return _transition(ctx, entry_id, "submitted")


@router.post("/entries/{entry_id}/approve")
def approve_entry(entry_id: UUID, ctx: Context = Depends(decide_ctx)) -> dict:
    return _transition(ctx, entry_id, "approved")


@router.post("/entries/{entry_id}/reject")
def reject_entry(entry_id: UUID, body: DecisionIn, ctx: Context = Depends(decide_ctx)) -> dict:
    if not body.reason or not body.reason.strip():
        raise HTTPException(422, "Un motif de rejet est requis.")
    return _transition(ctx, entry_id, "rejected", body.reason)


@router.post("/entries/{entry_id}/reopen")
def reopen_entry(entry_id: UUID, ctx: Context = Depends(write_ctx)) -> dict:
    """Remet une écriture rejetée en brouillon pour correction."""
    return _transition(ctx, entry_id, "draft")


# ---------- société ----------
@router.get("/company")
def company_profile(ctx: Context = Depends(read_ctx)) -> dict:
    company = ctx.conn.execute(
        "SELECT id, legal_name, country_code, tax_identifier, functional_currency FROM companies WHERE id = %s",
        (ctx.company_id,),
    ).fetchone()
    profile = ctx.conn.execute(
        """SELECT vat_regime, filing_period, valid_from, valid_until, source_reference FROM fiscal_profile_versions
           WHERE status = 'active' AND valid_from <= CURRENT_DATE
             AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)
           ORDER BY valid_from DESC LIMIT 1"""
    ).fetchone()
    return {**company, "role": ctx.role, "fiscal_profile": profile}


# ---------- synthèse TVA ----------
def _load_entries(ctx: Context, up_to: date) -> list[Entry]:
    rows = ctx.conn.execute(
        """SELECT e.id, e.entry_kind, e.document_date, e.currency_code, e.amount_vat, e.amount_vat_mad,
                  e.amount_ttc, o.entry_kind AS original_kind
           FROM vat_entries e LEFT JOIN vat_entries o ON o.id = e.reversal_of_entry_id
           WHERE e.status = 'approved' AND e.document_date <= %s""",
        (up_to,),
    ).fetchall()
    payments = ctx.conn.execute(
        "SELECT entry_id, payment_date, amount FROM entry_payments WHERE payment_date <= %s", (up_to,)
    ).fetchall()
    by_entry: dict[UUID, list[Payment]] = {}
    for p in payments:
        by_entry.setdefault(p["entry_id"], []).append(Payment(p["payment_date"], p["amount"]))
    entries = []
    for r in rows:
        side = r["original_kind"] if r["entry_kind"] == "reversal" else r["entry_kind"]
        vat = r["amount_vat_mad"] if r["amount_vat_mad"] is not None else r["amount_vat"]
        entries.append(Entry(str(r["id"]), side, r["document_date"], vat, r["amount_ttc"],
                             tuple(by_entry.get(r["id"], ()))))
    return entries


@router.get("/vat/summary")
def vat_summary(period_id: UUID, ctx: Context = Depends(read_ctx)) -> dict:
    periods = ctx.conn.execute(
        "SELECT id, period_start, period_end FROM accounting_periods ORDER BY period_start"
    ).fetchall()
    target = next((p for p in periods if p["id"] == period_id), None)
    if not target:
        raise HTTPException(404, "Période introuvable.")
    profile = ctx.conn.execute(
        """SELECT vat_regime FROM fiscal_profile_versions
           WHERE status = 'active' AND vat_regime IS NOT NULL AND valid_from <= %s
             AND (valid_until IS NULL OR valid_until >= %s)
           ORDER BY valid_from DESC LIMIT 1""",
        (target["period_end"], target["period_end"]),
    ).fetchone()
    if not profile:
        raise HTTPException(409, "Aucun profil fiscal actif (régime de TVA) ne couvre cette période.")
    regime = profile["vat_regime"]
    entries = _load_entries(ctx, target["period_end"])
    credit = Decimal("0")
    result = None
    for p in periods:  # le crédit reporté est recalculé de proche en proche, jamais stocké
        if p["period_start"] > target["period_start"]:
            break
        result = compute_period(entries, p["period_start"], p["period_end"], regime, credit)
        credit = result.closing_credit
    return {
        "period_id": period_id, "regime": regime, "currency": "MAD",
        "period_start": target["period_start"], "period_end": target["period_end"],
        "collected": result.collected, "deductible": result.deductible,
        "opening_credit": result.opening_credit, "payable": result.payable,
        "closing_credit": result.closing_credit, "unsettled_entry_ids": result.unsettled_entry_ids,
        "basis": "écritures approuvées uniquement",
    }
