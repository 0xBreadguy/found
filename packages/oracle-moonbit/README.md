# Found oracle

A second implementation, in MoonBit, of the two rules Found cannot get wrong:

- **Who is presumed living, and may their record be published?** (`src/living.mbt`)
- **Do the dates and parent links contradict each other?** (`src/chronology.mbt`)

It shares no code with `@found/core`. `packages/verify` runs thousands of cases
through both and fails on any disagreement.

If they disagree, decide from the rules below which one is wrong. Do not copy
core's behavior here to make the check pass.

## Rules

- Someone with status `living` is living, and someone with status `deceased` is not.
- Anyone else is living unless there is proof of death, or every reading of their
  birth date makes them older than the age limit (110 by default). Exactly 110 is
  still living.
- An unknown birth year is bounded by the latest child's birth year minus 12.
- A child born more than the age limit after the parent's birth year is
  contradictory evidence, so the parent stays living.
- A living person is published only in `family-passcode` mode and with consent.
- A contradiction is reported only if it holds for every reading of the dates:
  birth after death, a parent under 12, a mother who died before the child's birth
  year, or any other parent who died more than one year before it.

Dates are compared by year. Core also compares months for birth after death; the
oracle does not check that.

## Use

```sh
moon test
moon run src/main -- 'L|p1|unknown|0|0|1915|1915||2026|110|public-strict'
```

The line format is documented on `evaluate` in `src/protocol.mbt`. Records come
from arguments, or from stdin when there are none. A malformed payload prints
`ERR|reason` and exits with code 2.
