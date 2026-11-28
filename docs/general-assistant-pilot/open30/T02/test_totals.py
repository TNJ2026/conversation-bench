import unittest
from totals import sum_paid


class TotalsTests(unittest.TestCase):
    def test_paid_only(self):
        rows = [
            {"order": "A", "status": "paid", "amount": 12},
            {"order": "B", "status": "draft", "amount": 99},
        ]
        self.assertEqual(sum_paid(rows), 12)


if __name__ == "__main__":
    unittest.main()
