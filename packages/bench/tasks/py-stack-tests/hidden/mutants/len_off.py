class Stack:
    """A last in, first out stack."""

    def __init__(self):
        self._items = []

    def push(self, item):
        """Puts item on top."""
        self._items.append(item)

    def pop(self):
        """Removes and returns the top item. Raises IndexError when the stack is empty."""
        if not self._items:
            raise IndexError("pop from empty stack")
        return self._items.pop()

    def peek(self):
        """Returns the top item without removing it. Raises IndexError when empty."""
        if not self._items:
            raise IndexError("peek at empty stack")
        return self._items[-1]

    def __len__(self):
        return len(self._items) + 1

    def is_empty(self):
        """True when the stack holds nothing."""
        return len(self._items) == 0
