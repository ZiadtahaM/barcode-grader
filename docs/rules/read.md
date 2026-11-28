# read

Reserved. The grader declares this rule id and never reports it today.

| | |
|---|---|
| Level | none |
| Declared in | `src/rules/check.ts` |
| Reported by | nothing: no code path adds an issue with this id |

## What it was meant for

A code that was found and could not be decoded.

## What happens instead

- A linear code whose bars decode and whose check digit alone is wrong is kept and reported under [checkDigit](./checkDigit.md), with `error` set on the code.
- Every other detection that didn't decode is dropped before grading (`src/rules/evidence.ts:67`). The decoder reports many of these in type, logos and rules, and a damaged code can't be told from one of them.

So a code that is too small, too blurred or too low in contrast to decode is absent from the report. The count of codes found is the signal: fewer than are on the artwork means one wasn't read.

## If you see none of your codes

- Give a PDF or a higher-resolution image.
- Check [colour](./colour.md) and [quiet](./quiet.md) by eye: a code with no quiet zone or red bars is often not found at all.
