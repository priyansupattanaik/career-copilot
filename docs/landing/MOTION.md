# Landing Motion Storyboard — MOTION v2

## 1. Motion Tokens & Engineering Rules
- **Ease Out:** `cubic-bezier(0.16, 1, 0.3, 1)` (`--lp-ease-out`)
- **Ease In-Out:** `cubic-bezier(0.65, 0, 0.35, 1)` (`--lp-ease-in-out`)
- **Durations:** `150ms` (micro-press/focus), `300ms` (chip/card/role switch), `600ms` (connector draw, curtain reveal, section settle), `900ms` (demo beat step, ring count-up).
- **Stagger:** `25–60ms` per word/letter/chip.
- **Spring:** `stiffness: 260, damping: 26` (via `motion/react` or matching cubic-bezier curve).
- **Compositor-only properties:** Animate strictly `transform`, `opacity`, `clip-path`, `stroke-dashoffset`, and `background-size` (on inline highlighter). Zero layout-thrashing animations.
- **Kinetic Text Accessibility:** Full sentence on parent `aria-label`; split spans carry `aria-hidden="true"`; text is present in the DOM at initial paint (`CLS = 0`).
- **Off-screen & Hidden Tab Pausing:** IntersectionObserver + `document.visibilityState` pause all active loops when off-screen or hidden.
- **Reduced Motion (`prefers-reduced-motion: reduce`):** All visuals render their static final frame immediately; zero scroll scrubbing, zero curtain clip transitions, zero pointer spotlight or magnetic offset.
- **Native Scroll Only:** Zero scroll hijacking.

## 2. Scene-by-Scene Storyboard

| Scene | Trigger | Beats & Timings | Purpose | Reduced-Motion Version |
|---|---|---|---|---|
| **Hero Headline (`KineticText`)** | Page load | Words rise from `translateY(100%)` inside overflow-hidden mask (`600ms`, `35ms` stagger). Pointer proximity shifts `font-variation-settings: "wght"` (`500`–`780`) on desktop. | Immediate typographic authority without delaying LCP. | Full opacity, resting weight, no rise. |
| **V1 Proof Board + V2 Match Ring** | Mount / `40%` visible | Ambient chips snap onto lines once (`450ms`). Auto-demo steps through 4 requirements once (`900ms` beat): DOM-measured 3px connector draws (`600ms`, `stroke-dashoffset`), matched line highlights lime, others dim to `0.42`, V2 ring counts to `64%`. Hover/focus/tap takes immediate control. Role switcher flips both sheets (`300ms`). | Demonstrates line-by-line proof in under 5 seconds. | First requirement selected statically, ring at `64%`, no connector animation. |
| **V11 Proof Rail** | Scroll progress (`0–1`) | Continuous 2px vertical rail draws down margin on `>= 1440px`; active chapter dot lights `#C6FF1A` (subtle dark glow). | Anchors the 4-stage journey across the page. | Fully drawn line, static dots. |
| **Story Stage (`#system`, 300vh pinned)** | Scroll progress (`0–1`) | 4 chapters (`0–0.25` V3 Report Sheet, `0.25–0.50` V4 Interview Scene, `0.50–0.75` V5 Roadmap, `0.75–1.0` V6 Pipeline). Each visual scrubs internally with chapter progress (`0–1`) and crossfades with subtle scale (`0.98 -> 1`, `300ms`). Mobile: stacked cards animate once at `40%` visible. | Shows the full Resume → Interview → Learn → Apply arc with minimal text. | All 4 visuals shown in static final frame; chapters clickable/stacked cleanly. |
| **V9 Evidence vs Verdict** | Scroll progress (`0–1`) | Left `"72% ?"` dims (`1 -> 0.28`) as right resume lines illuminate with lime `box-decoration-break: clone` highlighters (`600ms`). | Visualizes "Evidence, not a verdict" in one glance. | Left dimmed, right highlighted statically. |
| **Curtain Transitions (Practice & Closing)** | Scroll entry | `clip-path: inset(0 0 ... round 20px)` opens smoothly (`~700ms` scroll-scrubbed) into the `#000000` stage band. | Creates bold architectural cadence between white and true-black stages. | Instant full clip (`inset(0)`). |
| **Practice (`#practice`)** | `25%` visible + Pause toggle | Preserves 6 AI-generated candidates: question writes word-by-word, muted video plays listen/answer clips, live captions advance, V4 waveform pulses, Situation/Action/Result chips highlight. Pause freezes clock, clips, and waveform. | Lets visitors witness calm, score-free camera practice. | Static portrait still, full transcript, drawn evidence chips. |
| **V7 Readiness & V8 Profile** | `35%` visible / toggle click | V7 bars fill to `20% / 40% / 40%` (`600ms` stagger `60ms`) with counter. V8 publish toggle flips (`300ms`) and lifts card into directory row. | Shows transparent readiness weighting and opt-in public profile. | Bars at final widths; toggle snaps cleanly. |
| **Manifesto** | Scroll progress (`0–1`) | Display words (`96–124px`) brighten sequentially from muted to full ink; inline clone highlighter draws under `"evidence"`; 3 statement icons draw (`300ms`). | Delivers the core ethical promise memorably. | Full contrast words, highlighter and icons drawn. |
| **FAQ** | Click / Enter / Space | 4 native/ARIA accordion items expand smoothly (`300ms` height/opacity transition), collapsed by default. | Keeps page text diet clean while answering real questions. | Instant open/close without transition. |
| **Closing (`V12` + Magnetic CTA)** | `30%` visible + pointer move | Three resume sheets fan into place (`600ms`); giant kinetic letters settle (`45ms` stagger); primary button tracks pointer within `<= 8px` radius and uses `document.startViewTransition` (with plain fallback) when navigating to sign-in/upload. | Memorable tactile finish leading straight into action. | Static fanned sheets, no magnetic offset. |
| **Micro-interactions** | Hover / Press / Focus | Button press `scale(0.97)` (`150ms`), chip spring, card lift `-2px`, icon morphs (bookmark fill, check draw), animated `#3DE0FF` / `#0A0A0A` focus ring, subtle desktop hero-board cursor spotlight (disabled on touch). | Makes every control feel crisp and responsive. | Instant state change, no transform. |
