from words import word_counts

assert word_counts("The cat, the CAT. (Cat)!") == {"the": 2, "cat": 3}, word_counts("The cat, the CAT. (Cat)!")
assert word_counts("don't stop -- \"don't\"") == {"don't": 2, "stop": 1}
assert word_counts("") == {}
assert word_counts("... !!!") == {}
assert word_counts("Hello\nhello\thello") == {"hello": 3}
print("ok")
