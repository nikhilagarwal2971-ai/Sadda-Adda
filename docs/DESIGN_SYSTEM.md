# Design System

All visual decisions live in `app/styles/tokens.css` as CSS custom properties. Components only
reference tokens, so the product can be re-themed centrally (a dark theme is provided via
`[data-theme="dark"]`).

## Colour tokens

| Token | Value | Use |
| --- | --- | --- |
| `--bg` | #F5F7FB | page background |
| `--sidebar` | #111827 | navigation rail |
| `--accent` | #5267E8 | primary actions, focus |
| `--accent-2` | #7C5CE0 | secondary accent (violet), used sparingly in hero gradient |
| `--positive` | #159B73 | gains, income |
| `--negative` | #D95757 | losses, overspend |
| `--surface` | #FFFFFF | cards |
| `--text` | #172033 | primary text |
| `--text-muted` | #7A8496 | secondary text |
| `--border` | #E8ECF2 | dividers |

## Typography (Inter, `font-variant-numeric: tabular-nums` for figures)

| Token | Size |
| --- | --- |
| `--fs-figure` | 34px |
| `--fs-title` | 26px |
| `--fs-section` | 18px |
| `--fs-card` | 15px |
| `--fs-body` | 14px |
| `--fs-meta` | 12px |

## Shape & depth

`--radius-sm 8px`, `--radius 14px`, `--radius-lg 20px`; `--shadow-sm`, `--shadow`; 1px `--border` dividers.
Spacing scale `--sp-1..8` (4px base).

## Components (`components/ui`)

Button, IconButton, Card, MetricCard, HeroCard, ChartCard, DataTable, SearchInput, FilterPanel,
Drawer, ConfirmDialog, DateInput, Select, Toast, Skeleton, EmptyState, ErrorState, Progress, Badge,
Sidebar, TopBar, BottomNav, ContextPanel.

## Motion & accessibility

Transitions ≤160ms on opacity/transform only, disabled under `prefers-reduced-motion`. All controls
are native buttons/inputs with visible `:focus-visible` rings; drawers/dialogs trap focus and close
on Escape. Colour is never the only signal (signs and arrows accompany positive/negative).

## Money formatting

`formatMoney('1245670', 'INR', 'en-IN')` → `₹12,45,670.00`. Currency and locale come from the
profile settings.
