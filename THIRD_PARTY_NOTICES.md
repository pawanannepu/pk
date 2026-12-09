# Third party notices

pk's own code is under the MIT License in `LICENSE`. This file credits material from other projects that ships inside pk.

## Quotes on the busy line

`packages/tui/src/quotes/quotes.json` is compiled into the pk binary. It merges, trims and de-duplicates the quotes of three MIT licensed collections (quotes over 220 characters, without an author, or repeated were dropped):

- [skolakoda/programming-quotes](https://github.com/skolakoda/programming-quotes), `src/data/quotes.json`: Copyright (c) 2018 Škola koda
- [aprilmintacpineda/super-quotes](https://github.com/aprilmintacpineda/super-quotes), `builds/quotes.json`: Copyright (c) 2017 April Pineda
- [vinitshahdeo/inspirational-quotes](https://github.com/vinitshahdeo/inspirational-quotes), `data/data.json`: Copyright (c) 2018 Vinit Shahdeo

All three use the same license text, with the copyright lines above:

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
