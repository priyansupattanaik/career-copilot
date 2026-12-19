# Landing distinctive pass — state

Branch: `feat/landing-distinctive` (from `feat/landing-proof-redesign` at `a8ddf7f`). No push, no deploy.

## Closed
Checklist 1–14 is implemented on `/` and `/teams`. Evidence is `audit-output/landing-final.zip`.

Measured on the production preview (throttled mobile, 4× CPU, slow 4G): CLS 0, LCP 2132 ms, INP 48 ms. Landing JS gzip 89.15 kB versus 85.14 kB at `1dd8b46` (+4.01 kB).

Commands that passed: lint (0 errors), typecheck, typecheck:test, unit tests 196/196, build, `validate:landing` 37/37, Chromium landing + axe + liquid header 23/23, Firefox landing + axe 12/12, WebKit landing + axe 12/12 (one teams navigation timed out while the dev server was busy, then passed alone).

## Decisions kept
- Headline stays 72 px at short desktop heights so 1366×768 still fits the board.
- Proof rail is one continuous 2 px line. Nodes light with scroll. Hidden below 1440 px.
- Hero and manifesto padding are not the 128 px section rhythm: the hero must fit one screen, and the manifesto is a full viewport.
- Journey track is 320 vh so the stage can pin. The stage aligns to the top of the track, directly under the heading.
- Dark secondary text is `#868e9e` so card text clears WCAG AA.
- Mobile resume lines reserve two lines plus the inline note so font swap does not shift layout.
