import re
from difflib import SequenceMatcher
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/v1/leads", tags=["Lead Processing"])

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class ScoringConfig(BaseModel):
    valid_email: int = Field(default=25, ge=0, le=100)
    valid_phone: int = Field(default=15, ge=0, le=100)
    company_present: int = Field(default=20, ge=0, le=100)
    source_present: int = Field(default=10, ge=0, le=100)
    full_name: int = Field(default=15, ge=0, le=100)
    business_email: int = Field(default=15, ge=0, le=100)


class ProcessingRequest(BaseModel):
    rows: list[dict[str, Any]] = Field(min_length=1, max_length=1000)
    existing_leads: list[dict[str, Any]] = Field(default_factory=list, max_length=10000)
    scoring: ScoringConfig = Field(default_factory=ScoringConfig)


def clean(value: Any) -> str:
    if value is None:
        return ""
    return re.sub(r"\s+", " ", str(value)).strip()


def normalize_email(value: Any) -> str:
    return clean(value).lower()


def normalize_phone(value: Any) -> str:
    return re.sub(r"\D", "", clean(value))


def normalize_name(value: Any) -> str:
    return clean(value).casefold()


def calculate_score(lead: dict[str, str], config: ScoringConfig) -> tuple[int, list[str]]:
    score = 0
    reasons = []

    email = normalize_email(lead.get("email"))
    phone = normalize_phone(lead.get("phone"))
    company = clean(lead.get("companyName"))
    source = clean(lead.get("source"))
    full_name = clean(lead.get("firstName")) and clean(lead.get("lastName"))

    if email and EMAIL_RE.match(email):
        score += config.valid_email
        reasons.append(f"Valid email (+{config.valid_email})")

        domain = email.split("@")[-1]
        personal_domains = {
            "gmail.com", "yahoo.com", "outlook.com", "hotmail.com",
            "icloud.com", "proton.me", "protonmail.com"
        }
        if domain not in personal_domains:
            score += config.business_email
            reasons.append(f"Business email domain (+{config.business_email})")

    if len(phone) >= 10:
        score += config.valid_phone
        reasons.append(f"Valid phone (+{config.valid_phone})")

    if company:
        score += config.company_present
        reasons.append(f"Company provided (+{config.company_present})")

    if source:
        score += config.source_present
        reasons.append(f"Lead source provided (+{config.source_present})")

    if full_name:
        score += config.full_name
        reasons.append(f"Full name provided (+{config.full_name})")

    return min(score, 100), reasons


def find_duplicates(
    lead: dict[str, str],
    candidates: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    matches = []
    email = normalize_email(lead.get("email"))
    phone = normalize_phone(lead.get("phone"))
    name = normalize_name(
        f"{lead.get('firstName', '')} {lead.get('lastName', '')}"
    )
    company = normalize_name(lead.get("companyName", ""))

    for candidate in candidates:
        candidate_email = normalize_email(candidate.get("email"))
        candidate_phone = normalize_phone(candidate.get("phone"))

        reasons = []

        if email and candidate_email and email == candidate_email:
            reasons.append("Exact email match")

        if phone and len(phone) >= 10 and phone == candidate_phone:
            reasons.append("Exact phone match")

        candidate_name = normalize_name(
            f"{candidate.get('firstName', '')} {candidate.get('lastName', '')}"
        )
        candidate_company = normalize_name(candidate.get("companyName", ""))

        if (
            name and candidate_name
            and name == candidate_name
            and company and candidate_company
            and company == candidate_company
        ):
            reasons.append("Exact name and company match")

        if reasons:
            matches.append({
                "id": candidate.get("id"),
                "email": candidate.get("email"),
                "name": clean(
                    f"{candidate.get('firstName', '')} "
                    f"{candidate.get('lastName', '')}"
                ),
                "reasons": reasons,
            })

    return matches


def process_leads(
    rows: list[dict[str, Any]],
    existing_leads: list[dict[str, Any]],
    scoring: ScoringConfig
) -> dict[str, Any]:
    results = []
    accepted = 0
    rejected = 0
    duplicate_count = 0
    batch_candidates = []

    for index, raw in enumerate(rows):
        lead = {
            "firstName": clean(raw.get("firstName")),
            "lastName": clean(raw.get("lastName")),
            "email": normalize_email(raw.get("email")),
            "phone": clean(raw.get("phone")),
            "companyName": clean(raw.get("companyName")),
            "source": clean(raw.get("source")),
        }

        errors = []

        if not lead["firstName"]:
            errors.append("First name is required")

        if not lead["lastName"]:
            errors.append("Last name is required")

        if lead["email"] and not EMAIL_RE.match(lead["email"]):
            errors.append("Email format is invalid")

        digits = normalize_phone(lead["phone"])
        if lead["phone"] and len(digits) < 10:
            errors.append("Phone must contain at least 10 digits")

        duplicates = find_duplicates(
            lead,
            existing_leads + batch_candidates
        )

        score, reasons = calculate_score(lead, scoring)

        if errors:
            rejected += 1
        else:
            accepted += 1
            batch_candidates.append(lead)

        if duplicates:
            duplicate_count += 1

        results.append({
            "rowNumber": index + 1,
            "lead": lead,
            "valid": len(errors) == 0,
            "errors": errors,
            "duplicate": len(duplicates) > 0,
            "duplicateCandidates": duplicates,
            "score": score,
            "scoreReasons": reasons,
            "priority": (
                "HIGH" if score >= 75 else
                "MEDIUM" if score >= 45 else
                "LOW"
            ),
        })

    return {
        "summary": {
            "totalRows": len(rows),
            "validRows": accepted,
            "invalidRows": rejected,
            "duplicateRows": duplicate_count,
        },
        "results": results,
        "scoringMethod": "Configurable rule-based scoring; maximum 100 points.",
    }


@router.post("/process")
def process_lead_batch(payload: ProcessingRequest):
    return process_leads(
        payload.rows,
        payload.existing_leads,
        payload.scoring
    )
