def to_roman(number):
    """Returns the Roman numeral for a whole number from 1 to 3999, like 1994 -> "MCMXCIV".

    Raises ValueError for anything outside 1 to 3999 (and for non integers).
    """
    raise NotImplementedError


def from_roman(numeral):
    """Returns the whole number for a Roman numeral in standard form, like "MCMXCIV" -> 1994.

    Only upper case standard forms are accepted: "IIII", "IC", "VV" and "" raise ValueError.
    """
    raise NotImplementedError
