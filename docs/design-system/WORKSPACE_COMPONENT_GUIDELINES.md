# Workspace component guidelines

These are the components that exist in `frontend/src/shared/ui/workbench.tsx` and `frontend/src/styles/workbench.css`. Contracts below match that source. This document does not add components and does not change props.

Feature pages may compose these primitives and may add feature-owned layout inside the content rail. Feature pages may not restyle the sidebar, header, bottom navigation, More sheet, account menu, or theme tokens. A feature may use a local inline layout when no shared prop covers it. That local layout should still use the workspace color, type, radius, and focus variables.

Dashboard today uses `Surface`, `Button`, `ScoreRing`, `InlineNotice`, and `Skeleton`. It does not mount `PageHeader`, `Stat`, `EmptyState`, `Chip`, or the chart module in `frontend/src/features/dashboard/components/interview-progress-charts.tsx`.

## PageHeader

Props: `title`, optional `description`, `actions`, `overline`, `className`.

`title` treats `*word*` as an Instrument Serif italic. The element is an `h1.wb-page-title`. Description is `p.wb-page-description`, max 62ch. The row is space-between with a 24px gap and stacks below 768px, where header actions stretch full width.

Approved type: 36px/1.08 display in the shell, 30px at or below 767px, 28px at or below 359px. Description is 14px/22px, 15px/24px below 768px.

Ownership: shared. Dashboard currently repeats this markup in `dashboard.tsx` instead of rendering `PageHeader`.

## Surface

Props: `as` (default `section`), `children`, `className`, and other HTML attributes.

One level. Background `--wb-panel`, 1px `--hairline` border, 12px radius, 24px padding (20px below 768px), no shadow. Do not nest a surface inside a surface.

Ownership: shared. Dashboard passes extra inline padding and flex layout.

## Button

Props: `variant` of `primary`, `secondary`, `ghost`, or `destructive`; `loading`; native button attributes.

Height 40px on a fine pointer and 44px on a coarse pointer. Shell primary uses `--wb-action` and `--wb-action-text`, with hover and active action colors. Radius 10px inside the shell. Font weight 600. Loading disables the control and shows the loader icon plus the label. Press scale is disabled inside the shell. Focus uses the 2px `--wb-focus` outline.

Links that should look like buttons use the classes `wb-button` and `wb-button-primary` or `wb-button-ghost`. That is what Dashboard does. Those links are not the `Button` component.

## Tabs

`Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` wrap Radix tabs. Triggers use `wb-tab-item`. Color and border transition 120ms. Not used by Dashboard.

## SegmentedControl

Props: `value`, `onChange`, `options` of `{ value, label }`, optional `ariaLabel` (default "Options"), `className`.

The group is `role="radiogroup"`. Each option is `role="radio"` with `aria-checked`. Selected item uses `is-active`. Not used by Dashboard.

## RadioCardGroup

Props: `value`, `onChange`, `options` of `{ value, title, description }`, optional `name`, `className`.

`role="radiogroup"`. A selected card uses a 1.5px accent border, accent-soft fill, and a filled dot. An unselected card uses the hairline. The radio input is visually hidden. Not used by Dashboard.

## Switch

Props: `checked`, `onCheckedChange`, `label`, optional `id`, `disabled`.

Radix switch with a visible text label. Not used by Dashboard.

## Checkbox

Props: optional `id`, `checked`, `onCheckedChange` or `onChange`, `label`, `disabled`, `className`.

18px box, 4px radius, `--border-control` border. Checked fill is `--accent` with an `--accent-ink` mark. The label toggles the control. Focus ring is 2px accent. Not used by Dashboard.

## Chip

Props: `children`, optional `active`, `onClick`, `asButton` (default true), and span or button attributes.

Renders a button when `asButton` or `onClick` is set, otherwise a span. Pill radius. Not used by Dashboard.

## Stat

Props: `label`, `value`, optional `sub`, `className`.

Overline is 11px/16px, weight 600, uppercase, 0.05em tracking, `--ink-3`. Value is Geist Mono, tabular, 28px, weight 600. Sub text is 13px/20px `--ink-2`. Not used by Dashboard. Dashboard metric rows are custom 13px labels and 12px mono values.

## ScoreRing

Props: `score` (`number | null | undefined`), `size` (default 100), `strokeWidth` (default 6), `label` (default "Readiness"), `hideLabel`, `compact`, `className`.

SVG track uses `--hairline-strong`. Progress uses `--accent`. The graphic rotates -90deg, so the arc starts at 12 o'clock and proceeds clockwise. A finite score is rounded and clamped to 0–100. Null or non-finite scores draw no progress arc and show an em dash. The center number is `aria-hidden`. The wrapper is `role="progressbar"` with `aria-valuemin` 0, `aria-valuemax` 100, and `aria-label` `${label}: N%` or `${label}: unknown`.

The stroke offset transitions 700ms. The number counts from 0 over 600ms with an ease-out cubic. `prefers-reduced-motion` sets the final number immediately and CSS removes the stroke transition.

Dashboard calls it at 128px with a 6px stroke and the label "Readiness". Resume Analysis and Mock Interview can import the same component. A Dashboard-only change must not edit this shared component unless that change is explicitly authorized.

## EmptyState

Props: `headline`, `description`, optional `cta`, `spotDrawing`, `className`.

Headline is an `h3`. One sentence. One optional action. Default spot is a 44px line icon. Not used by Dashboard.

## InlineNotice

Props: `tone` of `info`, `warn`, or `error` (default `info`); `message`; optional `action`, `className`, `details`.

Error tone is `role="alert"`. Other tones are `role="status"`. `details` renders only when `isDevBuild` is true, behind a Details control. Dashboard uses the error tone when bootstrap sets an error string, with a secondary `Button` labeled "Try again".

## Skeleton

Props: optional `width` (default 100%), `height` (default 20), `className`, `style`.

`aria-hidden="true"`. Dashboard's loading state is a local `DashboardSkeleton` that composes these bars inside two surfaces and sets `aria-busy="true"` on the wrapper. It is shown only when bootstrap is loading, has no data, and has no error.

## DropdownMenu

`DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuPortal`, `DropdownMenuContent`, `DropdownMenuItem` (`isDanger` optional), `DropdownMenuSeparator`.

Content uses `wb-dropdown-content` and `sideOffset` 4. The account menu in the shell is the consumer. Portaled content must keep `data-workspace-overlay` so dark and light tokens apply. Dashboard does not render its own menu.

## Tooltip

`TooltipProvider`, `Tooltip`, `TooltipTrigger`, `TooltipContent` with `sideOffset` 6. The shell wraps navigation in `TooltipProvider` for the tablet rail. Dashboard does not add tooltips.

## Sheet

`Sheet`, `SheetTrigger`, `SheetClose`, `SheetPortal`, `SheetOverlay`, `SheetContent`.

`SheetContent` accepts `title` and `showHandle` (default true). Overlay and content set `data-workspace-overlay`. The shell uses this for More. Dashboard does not open a sheet.

## ToastProvider

`ToastProvider` and `useToast().showToast({ message, undoLabel, onUndo, duration })`.

Default duration is 5000ms. Optional Undo is a toast action. The viewport sits above the mobile bar. Dashboard does not toast. Jobs owns the existing undo toast.

## When feature styling is allowed

Allowed inside a feature route: arrangement of surfaces, feature copy, feature-specific empty and error copy, and links into existing routes.

Not allowed without a new shell decision: navigation order, rail widths, header height, theme token values, portal marker behavior, focus restoration, or a second layout wrapper.

Shared defects found during a feature audit stay documented until a shell change is authorized. Dashboard-only presentation fixes should stay in `frontend/src/features/dashboard/`.
