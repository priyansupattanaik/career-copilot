# Career Copilot — Motion & Interaction System (v3)

## 1. Motion Tokens
- **Ease-out:** `cubic-bezier(0.16, 1, 0.3, 1)` (entrances, reveals, sheet open, highlighter sweep)
- **Ease-in-out:** `cubic-bezier(0.65, 0, 0.35, 1)` (morphs, tab indicator slides, progress transitions)
- **Durations:** `150ms` (micro press/hover), `300ms` (sheet/accordion/tab), `600ms` (reveal/highlighter/connector draw), `900ms` (ring count/story step)
- **Stagger:** `25–60ms` per item
- **Spring (Motion):** `{ type: "spring", stiffness: 260, damping: 26 }` — calm, zero bounce, zero elastic overshoot.
- **Allowed Animated Properties:** `transform`, `opacity`, `clip-path` (plus `background-size` strictly for inline `.lr-hl` highlighter).
- **Focus & Typing Safety:** Nothing animates or shifts while the user types, records audio/video, or answers interview questions.

## 2. Per-Scene Storyboard

| Scene | Trigger | Beats & Timing | Purpose | Reduced-Motion Fallback |
|---|---|---|---|---|
| **Hero Proof Board (V1/V2)** | Mount / Click / Replay | Auto-steps Python → FastAPI → RAG → Docker (`900ms` hold); SVG connector draws `300ms`; ring eases `600ms`; max `2deg` pointer tilt on desktop. | Show line-by-line evidence tracing in <5s. | Static final state (`FastAPI` traced, `64%` ring, `0deg` tilt). |
| **Try-Before-Signup Flow** | Click "Check my resume" | Step slide `240ms` ease-out; progress bar fills `300ms`; sample report rows stagger `45ms`. | Value before signup (Duolingo behaviour). | Instant step switch, static sample report. |
| **Pinned Story (Apple)** | Scroll progress `0→1` | Single stage morphs smoothly across 4 chapters: Report Sheet → Interview Card → Roadmap → Pipeline (`300ms` cross-transform). | Show one connected workflow, not 4 disconnected screenshots. | Static active tab/chapter with instant swap. |
| **Evidence vs Verdict (V9)** | Scroll into view | `"72%?"` dims to `0.28` opacity (`600ms`) while highlighted resume lines + chips reveal (`45ms` stagger). | Visually contrast opaque score vs. verifiable proof. | Final frame shown immediately. |
| **Practice Stage** | Viewport visibility + Pause | 6 AI candidate clips play muted on demand; word-by-word question & captions; pauses on tab hide or off-screen. | Demonstrate evidence-only interview feedback. | Static candidate still, full caption + marks. |
| **Manifesto Kinetic Type** | Scroll progress `0→1` | Full sentence in `aria-label`, word spans `aria-hidden`, words transition `#9A9A9A` → `#EDEDED` (`300ms`). | Dramatic Pentagram typography pacing. | All words rendered at full ink immediately. |
| **Command Palette (`Ctrl+K`)** | Shortcut / Pill click | Centred sheet scales `0.97 → 1` + `opacity 0 → 1` (`180ms` ease-out). | Fast Linear-style keyboard navigation. | Instant open/close. |
| **Onboarding Steps** | Next / Back / Skip | One-question slide (`220ms`), top progress bar fill (`300ms`), step check tick draw (`250ms`). | Calm, low-friction Duolingo-style setup. | Instant step swap, static check icon. |
| **Route Transitions** | Primary CTA / Nav | View Transitions API (`document.startViewTransition`) with instant fallback when unsupported. | Spatial continuity across public → auth → app. | Native instant navigation. |
| **Micro-Interactions** | Pointer / Focus | Button press `scale(0.97)` (`150ms`), magnetic primary closing CTA (`<=6px`), animated focus ring, icon morphs. | Tactile responsiveness without noise. | No press scale, no magnetic drift, static focus ring. |
