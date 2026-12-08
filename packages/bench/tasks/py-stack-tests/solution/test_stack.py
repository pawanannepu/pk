import unittest

from stack import Stack


class StackTest(unittest.TestCase):
    def test_new_stack_is_empty(self):
        s = Stack()
        self.assertTrue(s.is_empty())
        self.assertEqual(len(s), 0)

    def test_push_then_pop_is_last_in_first_out(self):
        s = Stack()
        for item in [1, 2, 3]:
            s.push(item)
        self.assertEqual(len(s), 3)
        self.assertFalse(s.is_empty())
        self.assertEqual([s.pop(), s.pop(), s.pop()], [3, 2, 1])
        self.assertTrue(s.is_empty())

    def test_peek_does_not_remove(self):
        s = Stack()
        s.push("a")
        s.push("b")
        self.assertEqual(s.peek(), "b")
        self.assertEqual(s.peek(), "b")
        self.assertEqual(len(s), 2)

    def test_empty_pop_and_peek_raise(self):
        s = Stack()
        with self.assertRaises(IndexError):
            s.pop()
        with self.assertRaises(IndexError):
            s.peek()


if __name__ == "__main__":
    unittest.main()
