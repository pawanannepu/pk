from roman import from_roman, to_roman

known = {1: "I", 4: "IV", 9: "IX", 14: "XIV", 40: "XL", 90: "XC", 400: "CD",
         1994: "MCMXCIV", 2024: "MMXXIV", 3999: "MMMCMXCIX"}
for number, numeral in known.items():
    assert to_roman(number) == numeral, (number, to_roman(number))
    assert from_roman(numeral) == number, (numeral, from_roman(numeral))
for n in range(1, 4000):
    assert from_roman(to_roman(n)) == n, n
for bad in [0, -1, 4000, 2.5]:
    try:
        to_roman(bad)
    except ValueError:
        pass
    else:
        raise AssertionError(f"to_roman({bad!r}) should raise ValueError")
for bad in ["", "IIII", "IC", "VV", "MMMM", "iv", "ABC", "XM"]:
    try:
        from_roman(bad)
    except ValueError:
        pass
    else:
        raise AssertionError(f"from_roman({bad!r}) should raise ValueError")
print("ok")
