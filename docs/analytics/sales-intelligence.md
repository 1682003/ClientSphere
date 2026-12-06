# ClientSphere Sales Intelligence

## API

POST `/api/v1/analytics/sales`

The endpoint accepts opportunity and lead snapshots and returns conversion,
forecast, sales velocity, pipeline stage breakdown and lead priority ranking.

## Formulas

### Conversion rate
WON / (WON + LOST) × 100.

Open opportunities are excluded from the denominator.

### Weighted forecast
For each open opportunity:

`amount × probability / 100`

Values are grouped by currency. Different currencies are never summed together.

### Sales velocity
`qualified opportunity count × win rate × average won deal size / average sales cycle days`

Sales cycle is measured from creation to close date for WON opportunities.
If no valid dated won deals exist, velocity is zero.

### Lead priority
- Base lead score: 60% weight.
- Recency: up to 20 points.
- Source: configurable built-in source bonus.
- Engagement: up to 20 points.

Priority labels:
- HIGH: score >= 75
- MEDIUM: score >= 45
- LOW: score < 45

## Limitations

These calculations operate on the supplied snapshot. The caller is responsible
for organization-scoped authorization and supplying complete, current CRM data.
They are deterministic operational indicators, not guaranteed revenue predictions.
