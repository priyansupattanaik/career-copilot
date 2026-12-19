# Landing motion

## Tokens
- Ease: `cubic-bezier(.16,1,.3,1)` (`--lp-ease`).
- Durations: 150 / 300 / 600 / 900 ms.
- Stagger: 25–60 ms.
- Kinetic text: split into words or letters; sentence in `aria-label`; pieces `aria-hidden`. Text is in the DOM at load. Animate only `transform` and `opacity`. No layout shift.
- Scroll effects: CSS scroll-driven animation where supported, otherwise a passive scroll listener that sets CSS custom properties. No scroll hijacking.
- Everything pauses when off-screen or when the tab is hidden.
- `prefers-reduced-motion: reduce`: static final frames, no pointer effects, no line drawing, no magnetic movement.

## Beats

| Scene and trigger | Beat and purpose | Reduced motion |
|---|---|---|
| Proof rail | One continuous 2 px line in the margin. Nodes for Resume, Interview, Learn and Apply light as their sections pass. | Fully drawn, active node lit |
| Highlighter | The same irregular lime stroke draws under one phrase per section as that phrase enters. | Stroke already drawn |
| Hero board enters (40 % visible) | Steps through the requirements once, 900 ms apart; a 3 px lime trace draws for 600 ms from the requirement to its resume line and stays until another is chosen. Other lines dim. Stops on first interaction. | Shows the first match static, no trace |
| Hero role switch | Cards flip 300 ms to the new pair of documents. | Instant swap |
| Hero result strip | Counts up to "3 of 4 requirements found" in place, no layout shift. | Final text |
| Journey (desktop) | Scroll progress crossfades one large sample screenshot and draws the line between the four steps. The picture shifts a few pixels with the step. | All four scenes visible, no shift |
| Journey (mobile) | Each scene fades/slides in once at 40 % visibility, stagger 60 ms. | Visible |
| Manifesto scroll | Words move from muted to full text colour in reading order. Icons draw 300 ms. | Full contrast, icons drawn |
| Features | One short loop per sample (evidence marks, waveform, roadmap check, saved job) tied to visibility, not restarting on scroll off/on. | Completed state |
| Close | Title words rise once (600 ms, 40 ms stagger); button follows a nearby pointer by at most 8 px. | Static |
| Header | Existing hover blob, droplet and panel springs; toggle, sign-in and CTA feedback 150 ms. | Flat indicator only |
| Practice | Existing 15 s scene: question words, captions, evidence marks, candidate picker; pause freezes everything. | Static still with full transcript |
