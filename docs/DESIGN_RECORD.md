# New Vacancy — Project Design Record

This document records the settled visual direction, semantic tokens, typography, layout rules, accessibility baselines, and explicit exceptions for the New Vacancy web application. Preserve these brand choices unless explicitly asked to change them.

Reusable prompt standards live in [MASTER_UI_UX_PROMPT.md](../MASTER_UI_UX_PROMPT.md).

## 1. Audience, Goal, and Direction

- **Primary audience:** Indian job seekers searching government notices (SSC, UPSC, railways, banking, police, teaching) and private openings, preparing for exams, and tailoring CVs.
- **Core first-screen job:** Put vacancy search directly beside live application deadlines (falling back to latest published listings when no closing dates are set), with direct paths to Government jobs, Private jobs, and the local CV builder.
- **Craft direction:** Editorial clarity, restrained surfaces, high-contrast controls, truthful feedback (never faking submission states or placeholder listings), and a signature micro-honeycomb (`14px × 24px`) texture in the hero background with a rich warm orange radial fade anchored at the top-left corner (hidden in `forced-colors`).

## 2. Color System & Semantic Tokens

Defined across [frontend/src/index.css](../frontend/src/index.css) and [frontend/src/portal.css](../frontend/src/portal.css). Neutrals carry layout and hierarchy; brand orange is reserved for primary actions and emphasis; status colors communicate status only.

### Public Portal — Dark Mode (Default, `:root`)

| Role | Token | Value | Usage |
|---|---|---|---|
| Canvas | `--bg-base` | `#0F172A` | Page background |
| Subtle band / panel | `--panel` | `#111D31` | Hero band, badge fills |
| Surface / card | `--bg-card` | `#162236` | Cards, panels, deadline list |
| Raised surface / popover | `--paper` | `#1D2C42` | Dropdown menus, skip link |
| Input surface | `--bg-input` | `#101C2E` | Inputs, tags, hover states |
| Primary text | `--text-primary` | `#E2E8F0` | Headings, body copy |
| Secondary text | `--text-secondary` | `#C0CCDC` | Supporting descriptions, nav links |
| Muted text | `--text-muted` | `#A8B7CC` | Metadata, timestamps, placeholders |
| Hairline border | `--border` | `#34445B` | Card and section borders |
| Control border | `--control-border` | `#7386A2` | Inputs, selects, outlined buttons |
| Primary accent | `--brand` | `#F97316` | Primary buttons, active markers, featured badge |
| Action ink (on orange) | `--action-ink` | `#211405` | High-contrast dark ink on orange actions & badges |
| Text link / accent text | `--link` | `#FFB379` | Inline links, active nav text, icons |
| Focus ring | `--focus` | `#FFC38C` | 3px solid `:focus-visible` outline |
| Status — error | `--red` | `#FF9696` | Validation errors, urgent deadlines |
| Status — success | `--green` | `#66DFAC` | Salary highlights, confirmations |
| Status — info | `--blue` | `#81BDFF` | Recovery & informational actions |

### Public Portal — Light Mode (`:root.day`)

| Role | Token | Value | Usage |
|---|---|---|---|
| Canvas | `--bg-base` | `#F8FAFC` | Page background |
| Subtle band / panel | `--panel` | `#F0F4F9` | Hero band, badge fills |
| Surface / card | `--bg-card` | `#FFFFFF` | Cards, panels, deadline list |
| Raised surface / popover | `--paper` | `#FFFFFF` | Dropdown menus, skip link |
| Input surface | `--bg-input` | `#F1F5F9` | Inputs, tags, hover states |
| Primary text | `--text-primary` | `#0F172A` | Headings, body copy |
| Secondary text | `--text-secondary` | `#394960` | Supporting descriptions, nav links |
| Muted text | `--text-muted` | `#516078` | Metadata, timestamps, placeholders |
| Hairline border | `--border` | `#D3DCE7` | Card and section borders |
| Control border | `--control-border` | `#73839B` | Inputs, selects, outlined buttons |
| Primary accent | `--brand` | `#FF7A00` | Primary buttons, active markers, featured badge |
| Action ink (on orange) | `--action-ink` | `#211405` | High-contrast dark ink on orange actions & badges |
| Text link / accent text | `--link` | `#A33E00` | Inline links, active nav text, icons |
| Focus ring | `--focus` | `#994000` | 3px solid `:focus-visible` outline |
| Status — error | `--red` | `#AC2733` | Validation errors, urgent deadlines |
| Status — success | `--green` | `#096943` | Salary highlights, confirmations |
| Status — info | `--blue` | `#185CAB` | Recovery & informational actions |

### Footer Surface

The footer intentionally remains a grounded dark navy band (`#101B2E`) in both light and dark modes, with `#F8FAFC` headings, `#C4CFDF` links/copy, and `#FFB379` hover/focus links.

## 3. Recorded Brand Exceptions (Do Not Override Unasked)

1. **Login Form Faded Orange (`frontend/src/index.css` — `.login-page`):**
   - The local login screen uses a softer orange (`#F69A59` background with `#39200F` text; hover contrast 5.95:1, normal contrast 6.98:1) on the login logo mark and submit button. Keep this isolated to `.login-page` and preserve it across future work.
2. **US Student Workspace (`/us-2027` — `frontend/src/demo.css`):**
   - Keeps its own isolated palette: forest green `#123B34`, ivory `#F6F7F2`, mint `#DCF2DC`, and peach `#FFB778` in light mode, and deep forest `#0D2522` canvas / `#163630` surface / `#EEF9F1` ink / `#FFBD87` accent in dark mode (`.demo-night`).

## 4. Typography & Iconography

- **Display / Headings (`h1`, `h2`, `h3`, `h4`, brand mark):** `'Sora', sans-serif` (matching the original site typography), balanced wrapping (`text-wrap: balance`), natural tracking (`0` on brand/section headings, `-0.015em` on hero display `h1`), line-height `1.12–1.24`.
- **Body & Controls (`body`, `button`, `input`, `select`, `textarea`):** `'DM Sans', sans-serif` in dark mode and `'Inter', 'DM Sans', sans-serif` in light mode (matching the original website font stack), line-height `1.55`.
- **Numeric data:** `font-variant-numeric: tabular-nums` on deadline dates and admin tables.
- **Standard job-portal type scale (aligned with Naukri, LinkedIn, and Wellfound):**
  - Hero `h1`: `clamp(1.85rem, 3.2vw, 2.85rem)` (~45.6px desktop / ~30px mobile), `800` weight, `1.15` line-height.
  - Page `h1`: `clamp(1.5rem, 2.2vw, 1.875rem)` (24–30px), `700` weight.
  - Section `h2`: `clamp(1.1875rem, 1.5vw, 1.375rem)` (19–22px), `700` weight.
  - Card titles (`JobCard`, `NewsCard`): `1.03125rem` (16.5px), `700` weight, `1.35` line-height.
  - Body, nav links, company names, buttons: `0.875rem–0.9375rem` (14–15px).
  - Metadata & form labels: `0.84375rem` (13.5px); skill tags, category/featured badges, timestamps: `0.78125rem` (12.5px).
  - Mobile form inputs (`<=760px`): `1rem` (16px) to avoid mobile zoom.
- **Icons:** `lucide-react` vector icons with consistent stroke weight and `aria-hidden="true"` when paired with visible text. Do not use emoji as interface icons.

## 5. Layout, Spacing, Radii, and Breakpoints

- **Container width:** `min(1200px, 92%)` (`.nv-wrap` / `.container.section`), with `18px` side gutters below `760px`.
- **Spacing rhythm:** 4px increment scale; section vertical padding `40px` desktop / `28px` mobile.
- **Radius family:** `8px–10px` buttons/menus, `11px` brand mark, `14px–16px` cards/popovers, `18px` hero deadline board.
- **Job & news grids:** `.jobs-grid` uses `repeat(auto-fill, minmax(min(100%, 340px), 1fr))` with `20px` gap so 1–2 cards stay cleanly proportioned instead of stretching across the entire viewport. Empty sidebars collapse cleanly via `.grid-main:has(>.sidebar:empty)`.
- **Content-driven breakpoints:**
  - `1080px`: sticky top navigation (`NewVacancy`) switches from full horizontal bar to compact drawer button (`nv-menu`) so all 8 links remain visible on standard laptop widths without wrapping or colliding.
  - `920px`: hero columns tighten; job detail splits to single column.
  - `760px`: hero, quick routes, news grid, and filter rows stack cleanly for mobile; footer becomes a 2-column grid with full-width brand intro.
  - `480px` / `370px`: tighter hero card padding and compact header brand for narrow phones.

## 6. Accessibility, Motion, and Interaction Standards

- **Landmarks & navigation:** Skip link (`.nv-skip` to `#main-content`), single `<header>`, `<main id="main-content" tabIndex={-1}>`, `<footer>`, and labelled `<nav>` regions. Route changes update `document.title` and focus `#main-content` without scroll jump.
- **Keyboard & focus:** Global `3px solid var(--focus)` `:focus-visible` ring with `3px` offset (`1px` offset on compact card buttons). All menus and dialogs (`useDialogFocus`) close on `Escape` and return focus to their trigger.
- **Touch targets:** Primary controls, nav links, filter buttons, icon actions, and form inputs enforce `min-height: 44px` (`min-width: 44px` for square icon buttons).
- **Forms & status:** Visible `<label>` elements, `aria-invalid` + `aria-describedby` linked error messages (`role="alert"` / `aria-live="polite"`), and clear loading/empty/error/retry states.
- **User preferences:** `@media (prefers-reduced-motion: reduce)` collapses transitions and animations; `@media (forced-colors: active)` enforces `Highlight` focus outlines, visible `ButtonText` borders, and underlined links. Pinch zoom is never disabled.
- **Truthful actions:** External job application links stay clearly separated from submission status; local CV builder edits remain on-device without fabricating claims or faking saves.
