import unittest
from datetime import date
from decimal import Decimal as D

from app.services.vat import Entry, Payment, compute_period, vat_from_ht, vat_from_ttc, vat_in_period

OCT = (date(2026, 10, 1), date(2026, 10, 31))
NOV = (date(2026, 11, 1), date(2026, 11, 30))


def invoice(payments=(), vat="20.00", ttc="120.00", side="collected", doc=date(2026, 9, 15)):
    return Entry("e1", side, doc, D(vat), D(ttc), tuple(payments))


class CashBasis(unittest.TestCase):
    def test_partial_payments_split_across_periods_and_sum_to_total(self):
        e = invoice([Payment(date(2026, 10, 5), D("60")), Payment(date(2026, 11, 10), D("60"))])
        self.assertEqual(vat_in_period(e, *OCT, "cash_basis"), D("10.00"))
        self.assertEqual(vat_in_period(e, *NOV, "cash_basis"), D("10.00"))

    def test_unpaid_invoice_contributes_nothing_and_is_flagged(self):
        e = invoice()
        self.assertEqual(vat_in_period(e, *OCT, "cash_basis"), D("0.00"))
        self.assertEqual(compute_period([e], *OCT, "cash_basis").unsettled_entry_ids, ["e1"])

    def test_last_payment_absorbs_rounding_remainder(self):
        e = invoice([Payment(date(2026, 10, 1), D("40")), Payment(date(2026, 10, 2), D("40")),
                     Payment(date(2026, 11, 3), D("40"))], vat="10.00", ttc="120.00")
        total = vat_in_period(e, *OCT, "cash_basis") + vat_in_period(e, *NOV, "cash_basis")
        self.assertEqual(total, D("10.00"))

    def test_credit_note_keeps_its_sign(self):
        e = invoice([Payment(date(2026, 10, 5), D("120"))], vat="-20.00", ttc="-120.00")
        self.assertEqual(vat_in_period(e, *OCT, "cash_basis"), D("-20.00"))


class Debit(unittest.TestCase):
    def test_whole_vat_in_document_period(self):
        e = invoice(doc=date(2026, 10, 20))
        self.assertEqual(vat_in_period(e, *OCT, "debit"), D("20.00"))
        self.assertEqual(vat_in_period(e, *NOV, "debit"), D("0.00"))

    def test_credit_note(self):
        e = invoice(vat="-20.00", ttc="-120.00", doc=date(2026, 10, 20))
        self.assertEqual(vat_in_period(e, *OCT, "debit"), D("-20.00"))


class Period(unittest.TestCase):
    def test_payable_and_credit_carry_forward(self):
        sale = Entry("s", "collected", date(2026, 10, 3), D("100"), D("600"))
        buy = Entry("b", "deductible", date(2026, 10, 4), D("160"), D("960"))
        r = compute_period([sale, buy], *OCT, "debit")
        self.assertEqual((r.payable, r.closing_credit), (D("0.00"), D("60.00")))
        r2 = compute_period([sale], *NOV, "debit", opening_credit=r.closing_credit)
        self.assertEqual((r2.payable, r2.closing_credit), (D("0.00"), D("60.00")))

    def test_opening_credit_reduces_payable(self):
        sale = Entry("s", "collected", date(2026, 10, 3), D("100"), D("600"))
        self.assertEqual(compute_period([sale], *OCT, "debit", D("30")).payable, D("70.00"))


class Rounding(unittest.TestCase):
    def test_symmetric_for_negative_amounts(self):
        for ht in ("10.50", "18.18"):
            self.assertEqual(vat_from_ht(D(ht), D("5.5"))[1], -vat_from_ht(D("-" + ht), D("5.5"))[1])
        self.assertEqual(vat_from_ttc(D("19.99"), D("5.5"))[1], -vat_from_ttc(D("-19.99"), D("5.5"))[1])

    def test_ttc_is_ht_plus_vat(self):
        ht, vat, ttc = vat_from_ttc(D("19.99"), D("20"))
        self.assertEqual(ht + vat, ttc)


class MoroccanWorkingRates(unittest.TestCase):
    """Liste de travail 20/14/10/7/0 % (hypothèse « à valider », docs/HYPOTHESES_FISCALES.md)."""

    RATES = ("20", "14", "10", "7", "0")

    def test_known_values_from_ht(self):
        expected = {"20": "200.00", "14": "140.00", "10": "100.00", "7": "70.00", "0": "0.00"}
        for rate, vat in expected.items():
            self.assertEqual(vat_from_ht(D("1000"), D(rate)), (D("1000.00"), D(vat), D("1000.00") + D(vat)))

    def test_known_values_from_ttc(self):
        self.assertEqual(vat_from_ttc(D("1200"), D("20")), (D("1000.00"), D("200.00"), D("1200.00")))
        self.assertEqual(vat_from_ttc(D("1140"), D("14")), (D("1000.00"), D("140.00"), D("1140.00")))
        self.assertEqual(vat_from_ttc(D("107"), D("7")), (D("100.00"), D("7.00"), D("107.00")))

    def test_invariants_on_many_amounts(self):
        for rate in self.RATES:
            for cents in range(1, 100_001, 997):
                amount = D(cents) / 100
                for ht, vat, ttc in (vat_from_ht(amount, D(rate)), vat_from_ttc(amount, D(rate))):
                    self.assertEqual(ht + vat, ttc)
                    self.assertEqual(vat, vat.quantize(D("0.01")))
                    self.assertGreaterEqual(vat, 0)
                # Le TTC recalculé depuis le HT obtenu ne s'écarte jamais de plus d'un centime.
                ht, _, ttc = vat_from_ttc(amount, D(rate))
                self.assertLessEqual(abs(vat_from_ht(ht, D(rate))[2] - ttc), D("0.01"))


if __name__ == "__main__":
    unittest.main()
