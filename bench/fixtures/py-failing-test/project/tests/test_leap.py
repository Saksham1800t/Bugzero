import unittest

from leap import is_leap_year


class LeapYearTests(unittest.TestCase):
    def test_ordinary_leap_year(self):
        self.assertTrue(is_leap_year(2024))

    def test_century_is_not_leap(self):
        self.assertFalse(is_leap_year(1900))

    def test_every_fourth_century_is_leap(self):
        self.assertTrue(is_leap_year(2000))
