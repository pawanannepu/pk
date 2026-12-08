import string


def word_counts(text):
    """Counts the words in text.

    Words are compared ignoring case, and punctuation around a word (commas, full stops,
    quotes, brackets, dashes and so on) is not part of it. Apostrophes inside a word, as in
    "don't", are kept. A token that is only punctuation is not a word.
    Returns a dict of lowercase word to count.
    """
    counts = {}
    for token in text.split():
        word = token.strip(string.punctuation).lower()
        if word:
            counts[word] = counts.get(word, 0) + 1
    return counts
