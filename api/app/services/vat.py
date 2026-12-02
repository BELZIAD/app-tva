"""VAT period computation on exact decimals (no floats).

Rules implemented here (all tested in tests/test_vat.py):
* ``debit``      : the whole VAT of a document belongs to the period of its document date.
* ``cash_basis`` : VAT is due/deductible when money moves. Each payment carries the share
  ``amount_vat * payment / |amount_ttc|``; the last payment absorbs the rounding remainder so
  a fully settled document always sums to exactly its VAT. Payments in several periods are
  split across those periods; an unpaid document contributes nothing.
* Credit notes use negative amounts and keep their sign in both regimes.
* Rounding is half away from zero, so +x and -x round to the same magnitude.
"""
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")


def money(value: Decimal | int | str) -> Decimal:
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class Payment:
    paid_on: date
    amount: Decimal  # always positive, in the document currency


@dataclass(frozen=True)
class Entry:
    id: str
    side: str  # "collected" or "deductible"
    document_date: date
    amount_vat: Decimal
    amount_ttc: Decimal
    payments: tuple[Payment, ...] = ()


@dataclass
class PeriodResult:
    collected: Decimal = Decimal("0.00")
    deductible: Decimal = Decimal("0.00")
    opening_credit: Decimal = Decimal("0.00")
    payable: Decimal = Decimal("0.00")
    closing_credit: Decimal = Decimal("0.00")
    unsettled_entry_ids: list[str] = field(default_factory=list)


def vat_in_period(entry: Entry, start: date, end: date, regime: str) -> Decimal:
    """VAT of ``entry`` attributable to the inclusive period [start, end]."""
    if regime == "debit":
        return money(entry.amount_vat) if start <= entry.document_date <= end else Decimal("0.00")
    if regime != "cash_basis":
        raise ValueError(f"Régime TVA inconnu: {regime}")
    if entry.amount_ttc == 0:
        return Decimal("0.00")

    total_ttc = abs(entry.amount_ttc)
    remaining_vat = money(entry.amount_vat)
    attributed = Decimal("0.00")
    settled = Decimal("0")
    for payment in sorted(entry.payments, key=lambda p: p.paid_on):
        settled += payment.amount
        if settled >= total_ttc:
            share = remaining_vat  # last payment absorbs the rounding remainder
        else:
            share = money(money(entry.amount_vat) * payment.amount / total_ttc)
            share = min(share, remaining_vat) if remaining_vat >= 0 else max(share, remaining_vat)
        remaining_vat -= share
        if start <= payment.paid_on <= end:
            attributed += share
        if settled >= total_ttc:
            break
    return money(attributed)


def compute_period(
    entries: list[Entry], start: date, end: date, regime: str, opening_credit: Decimal = Decimal("0")
) -> PeriodResult:
    result = PeriodResult(opening_credit=money(opening_credit))
    for entry in entries:
        amount = vat_in_period(entry, start, end, regime)
        if entry.side == "collected":
            result.collected += amount
        elif entry.side == "deductible":
            result.deductible += amount
        else:
            raise ValueError(f"Côté TVA inconnu: {entry.side}")
        if regime == "cash_basis" and entry.amount_ttc != 0 and not entry.payments:
            result.unsettled_entry_ids.append(entry.id)
    balance = result.collected - result.deductible - result.opening_credit
    result.payable = max(balance, Decimal("0.00"))
    result.closing_credit = max(-balance, Decimal("0.00"))
    return result


def vat_from_ht(ht: Decimal, rate_percent: Decimal) -> tuple[Decimal, Decimal, Decimal]:
    ht = money(ht)
    vat = money(ht * rate_percent / Decimal(100))
    return ht, vat, ht + vat


def vat_from_ttc(ttc: Decimal, rate_percent: Decimal) -> tuple[Decimal, Decimal, Decimal]:
    ttc = money(ttc)
    ht = money(ttc * Decimal(100) / (Decimal(100) + rate_percent))
    return ht, ttc - ht, ttc
