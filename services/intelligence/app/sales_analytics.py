from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/v1/analytics", tags=["Sales Intelligence"])


class OpportunityInput(BaseModel):
    id: str = ""
    name: str = ""
    amount: float = Field(default=0, ge=0)
    currency: str = "INR"
    status: str = "OPEN"
    stage: str = "Unknown"
    probability: float = Field(default=0, ge=0, le=100)
    qualified: bool = True
    createdAt: datetime | None = None
    closedAt: datetime | None = None


class LeadInput(BaseModel):
    id: str = ""
    name: str = ""
    score: float = Field(default=0, ge=0, le=100)
    source: str = ""
    daysSinceCreated: int = Field(default=0, ge=0)
    engagement: float = Field(default=0, ge=0, le=100)


class AnalyticsRequest(BaseModel):
    opportunities: list[OpportunityInput] = Field(default_factory=list, max_length=10000)
    leads: list[LeadInput] = Field(default_factory=list, max_length=10000)


def safe_average(values: list[float]) -> float:
    return round(sum(values) / len(values), 2) if values else 0.0


def calculate_conversion(opportunities: list[OpportunityInput]) -> dict[str, Any]:
    won = [o for o in opportunities if o.status.upper() == "WON"]
    lost = [o for o in opportunities if o.status.upper() == "LOST"]
    closed = len(won) + len(lost)

    return {
        "won": len(won),
        "lost": len(lost),
        "closed": closed,
        "open": sum(1 for o in opportunities if o.status.upper() not in {"WON", "LOST"}),
        "conversionRate": round(len(won) / closed * 100, 2) if closed else 0.0,
        "assumption": "Win rate = WON opportunities / (WON + LOST opportunities).",
    }


def calculate_forecast(opportunities: list[OpportunityInput]) -> dict[str, Any]:
    open_items = [
        o for o in opportunities
        if o.status.upper() not in {"WON", "LOST"}
    ]

    by_currency: dict[str, dict[str, float]] = {}

    for item in open_items:
        currency = item.currency.upper()
        if currency not in by_currency:
            by_currency[currency] = {"pipelineValue": 0.0, "weightedValue": 0.0}

        by_currency[currency]["pipelineValue"] += item.amount
        by_currency[currency]["weightedValue"] += (
            item.amount * item.probability / 100
        )

    for values in by_currency.values():
        values["pipelineValue"] = round(values["pipelineValue"], 2)
        values["weightedValue"] = round(values["weightedValue"], 2)

    return {
        "openOpportunityCount": len(open_items),
        "byCurrency": by_currency,
        "assumption": "Weighted forecast = open opportunity amount * probability / 100. Currencies are never combined.",
    }


def calculate_velocity(opportunities: list[OpportunityInput]) -> dict[str, Any]:
    qualified = [o for o in opportunities if o.qualified]
    won = [
        o for o in opportunities
        if o.status.upper() == "WON"
    ]

    cycles = []
    for item in won:
        if item.createdAt and item.closedAt:
            days = (item.closedAt - item.createdAt).total_seconds() / 86400
            if days >= 0:
                cycles.append(days)

    avg_cycle = safe_average(cycles)
    win_rate = len(won) / (
        len(won) + sum(1 for o in opportunities if o.status.upper() == "LOST")
    ) if any(o.status.upper() in {"WON", "LOST"} for o in opportunities) else 0

    deal_values = [o.amount for o in won]
    avg_deal = safe_average(deal_values)

    velocity = (
        len(qualified) * win_rate * avg_deal / avg_cycle
        if avg_cycle > 0 else 0
    )

    return {
        "qualifiedOpportunityCount": len(qualified),
        "winRate": round(win_rate * 100, 2),
        "averageWonDealSize": avg_deal,
        "averageSalesCycleDays": avg_cycle,
        "salesVelocityPerDay": round(velocity, 2),
        "assumption": "Velocity = qualified opportunities * win rate * average won deal size / average sales cycle days. Requires dated WON deals for cycle calculation.",
    }


def calculate_pipeline(opportunities: list[OpportunityInput]) -> list[dict[str, Any]]:
    groups: dict[str, dict[str, Any]] = {}

    for item in opportunities:
        if item.status.upper() in {"WON", "LOST"}:
            continue

        key = item.stage or "Unknown"
        if key not in groups:
            groups[key] = {
                "stage": key,
                "count": 0,
                "valueByCurrency": {},
            }

        groups[key]["count"] += 1
        currency = item.currency.upper()
        groups[key]["valueByCurrency"][currency] = (
            groups[key]["valueByCurrency"].get(currency, 0) + item.amount
        )

    for group in groups.values():
        group["valueByCurrency"] = {
            currency: round(value, 2)
            for currency, value in group["valueByCurrency"].items()
        }

    return list(groups.values())


def calculate_lead_priorities(leads: list[LeadInput]) -> list[dict[str, Any]]:
    source_bonus = {
        "REFERRAL": 15,
        "WEBSITE": 10,
        "LINKEDIN": 8,
        "PARTNER": 12,
        "ADVERTISEMENT": 5,
    }

    results = []

    for lead in leads:
        recency_score = max(0, 20 - min(lead.daysSinceCreated, 20))
        source_score = source_bonus.get(lead.source.strip().upper(), 0)
        engagement_score = lead.engagement * 0.2

        priority_score = min(
            100,
            round(
                lead.score * 0.6
                + recency_score
                + source_score
                + engagement_score,
                2,
            ),
        )

        priority = (
            "HIGH" if priority_score >= 75 else
            "MEDIUM" if priority_score >= 45 else
            "LOW"
        )

        results.append({
            "id": lead.id,
            "name": lead.name,
            "priorityScore": priority_score,
            "priority": priority,
            "factors": {
                "baseLeadScore": lead.score,
                "recencyContribution": round(recency_score, 2),
                "sourceContribution": source_score,
                "engagementContribution": round(engagement_score, 2),
            },
        })

    return sorted(
        results,
        key=lambda item: item["priorityScore"],
        reverse=True,
    )


@router.post("/sales")
def sales_analytics(payload: AnalyticsRequest):
    opportunities = payload.opportunities

    return {
        "conversion": calculate_conversion(opportunities),
        "forecast": calculate_forecast(opportunities),
        "velocity": calculate_velocity(opportunities),
        "pipeline": calculate_pipeline(opportunities),
        "leadPriorities": calculate_lead_priorities(payload.leads),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }
