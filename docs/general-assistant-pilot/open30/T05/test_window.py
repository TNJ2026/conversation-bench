import unittest
from window import inside


class WindowTests(unittest.TestCase):
    def test_same_day(self):
        self.assertTrue(inside(600, 720, 600))
        self.assertFalse(inside(600, 720, 720))


if __name__ == "__main__":
    unittest.main()
