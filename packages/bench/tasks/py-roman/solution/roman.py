_VALUES = [
    (1000, "M"), (900, "CM"), (500, "D"), (400, "CD"),
    (100, "C"), (90, "XC"), (50, "L"), (40, "XL"),
    (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I"),
]


def to_roman(number):
    """Returns the Roman numeral for a whole number from 1 to 3999, like 1994 -> "MCMXCIV".

    Raises ValueError for anything outside 1 to 3999 (and for non integers).
    """
    if not isinstance(number, int) or isinstance(number, bool) or not 1 <= number <= 3999:
        raise ValueError(f"out of range: {number!r}")
    parts = []
    for value, symbol in _VALUES:
        while number >= value:
            parts.append(symbol)
            number -= value
    return "".join(parts)


def from_roman(numeral):
    """Returns the whole number for a Roman numeral in standard form, like "MCMXCIV" -> 1994.

    Only upper case standard forms are accepted: "IIII", "IC", "VV" and "" raise ValueError.
    """
    if not isinstance(numeral, str) or numeral == "":
        raise ValueError(f"not a numeral: {numeral!r}")
    total = 0
    rest = numeral
    for value, symbol in _VALUES:
        while rest.startswith(symbol):
            total += value
            rest = rest[len(symbol):]
    if rest or total > 3999 or to_roman(total) != numeral:
        raise ValueError(f"not a standard numeral: {numeral!r}")
    return total
