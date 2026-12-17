# Marked-Up Page UI spec

One system. Screens use these parts. A screen does not invent a second header, button, tab, or empty state.

## Colour

Light paper `#FFFFFF`, ink `#101114`, pencil `#525660`, rule `#D9DAE0`.
Dark paper `#191A1C`, ink `#F6F6F4`, pencil `#B6BBC4`, rule `#42454C`.

Use the marks where they mean something, large enough to see:

- Cobalt `#2436E0` is the action and the current location. Dark theme keeps this fill on buttons. Links may use `#9AAAFF`.
- Highlighter `#E4F222` is evidence, selection, and "you are here". Text on highlighter is `#101114`.
- Red pen `#D92D20` is a gap or a destructive action. Dark theme `#FF857A`.
- Green `#087F5B` is confirmed or done. Dark theme `#62DBAB`.

No purple, lavender, gradients, glass, or a second accent.

## Type

Archivo for every heading and every control. Source Serif 4 only for the user's document text (resume body, job description). No monospace labels.

## Parts

- PageHeader: one size, title and actions on the same row from 768px up, stacked underneath on smaller screens. No eyebrow, no slogan.
- Button: primary, secondary, quiet, danger. 6px corners. One primary button in a view.
- Field: label above the control, 6px corners, 44px target.
- Tabs: a row of labels. The current tab is highlighter or a cobalt underline. Tabs do not wrap into a broken cluster, do not use arrows, and scroll sideways when they do not fit.
- StatusMark: word plus colour. Not a pill.
- ListRow: a rule, the label, one action. No avatar letter.
- EmptyState, ErrorState, Loading skeleton.
- Dialog and sheet: square, paper, one title, one primary action.
- Toast: one line, ink on paper, a colour only for success or failure.

## Frame

Desktop top bar. Mobile bottom bar. Content width 1120px. Gutters 24px, 16px under 400px. The same header alignment on every page.

Auth and onboarding sit on the paper in that column. They are not a floating card.

## Banned

Title banners, cards inside cards, floating centred form cards, pills, uppercase labels, eyebrow labels, slogan headings, decorative numbers, arrows on tabs.

## Motion

Only a highlight sweep, an underline, a count to a real value, a path advance, or a real microphone waveform. Reduced motion removes them. Nothing moves while the person is typing or answering.
