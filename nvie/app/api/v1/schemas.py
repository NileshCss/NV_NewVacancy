from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.cv.builder import CVDocument

AdapterType = Literal[
    "rss", "greenhouse", "lever", "ashby", "smartrecruiters", "adzuna", "jooble", "usajobs", "html", "pdf"
]
UrlCheckedStatus = Literal["no", "yes", "failed"]
TermsReviewStatus = Literal["pending", "approved", "rejected"]
OfferLabelType = Literal["free", "free_trial", "student_only", "paid_certificate", "limited_time"]
ArticleKindType = Literal["tech_news", "ai_launch"]
SignalType = Literal["hiring_surge", "campus_drive", "freeze", "layoff", "trend_report"]


class JobOut(BaseModel):
    id: uuid.UUID
    country_code: str
    region_code: str | None
    category: str
    title: str
    organization: str
    department: str | None
    advertisement_no: str | None = None
    locations: list[str]
    work_mode: str | None
    employment_type: str | None
    experience_text: str | None = None
    skills: list[str] = Field(default_factory=list)
    vacancies_count: int | None
    salary_text: str | None
    eligibility_text: str | None
    summary: str | None
    apply_url: str
    notification_url: str | None
    source_url: str
    published_at: datetime | None
    deadline_at: datetime | None
    last_verified_at: datetime
    confidence_score: Decimal
    verification_flags: list[str]
    status: str
    status_reason: str | None
    ai_used: bool

    model_config = {"from_attributes": True}


class PaginatedJobs(BaseModel):
    items: list[JobOut]
    total: int
    page: int
    page_size: int


class ArticleOut(BaseModel):
    id: uuid.UUID
    country_code: str
    kind: str
    title: str
    original_summary: str
    tags: list[str]
    source_name: str
    source_url: str
    published_at: datetime | None
    last_verified_at: datetime
    confidence_score: Decimal
    verification_flags: list[str] = Field(default_factory=list)
    status: str
    status_reason: str | None

    model_config = {"from_attributes": True}


class PaginatedArticles(BaseModel):
    items: list[ArticleOut]
    total: int
    page: int
    page_size: int


class OfferOut(BaseModel):
    id: uuid.UUID
    country_code: str
    title: str
    provider_name: str
    description: str
    offer_label: str
    source_url: str
    published_at: datetime | None
    last_verified_at: datetime
    expires_at: datetime | None
    confidence_score: Decimal
    verification_flags: list[str] = Field(default_factory=list)
    status: str
    status_reason: str | None

    model_config = {"from_attributes": True}


class PaginatedOffers(BaseModel):
    items: list[OfferOut]
    total: int
    page: int
    page_size: int


class HiringSignalOut(BaseModel):
    id: uuid.UUID
    country_code: str
    company_name: str
    signal_type: str
    summary: str
    evidence_url: str
    evidence_excerpt: str
    evidence_date: date
    last_verified_at: datetime
    confidence_score: Decimal
    verification_flags: list[str] = Field(default_factory=list)
    status: str
    status_reason: str | None = None

    model_config = {"from_attributes": True}


class PaginatedHiringSignals(BaseModel):
    items: list[HiringSignalOut]
    total: int
    page: int
    page_size: int


class CompanyHiringSummaryOut(BaseModel):
    country_code: str
    company_name: str
    latest_signal_type: str
    signal_counts: dict[str, int]
    signals: list[HiringSignalOut]


class CVSessionOut(BaseModel):
    session_id: str
    country_code: str
    expires_at: datetime
    document: CVDocument
    html_preview: str


class CVExportPdfRequest(BaseModel):
    document: CVDocument


class SourceOut(BaseModel):
    id: uuid.UUID
    source_code: str
    country_code: str
    region_code: str | None = None
    name: str
    category: str
    adapter_type: str
    url: str | None
    feed_url: str | None
    terms_url: str | None
    allowed_hosts: list[str]
    organization: str | None
    url_checked: str
    terms_review: str
    allow_playwright: bool = False
    crawl_config: dict[str, Any] = Field(default_factory=dict)
    enabled: bool
    health_status: str
    consecutive_failures: int
    last_run_at: datetime | None
    last_success_at: datetime | None
    last_verified_at: datetime | None

    model_config = {"from_attributes": True}


class SourcePatch(BaseModel):
    name: str | None = None
    region_code: str | None = None
    adapter_type: AdapterType | None = None
    url: str | None = None
    feed_url: str | None = None
    terms_url: str | None = None
    allowed_hosts: list[str] | None = None
    organization: str | None = None
    url_checked: UrlCheckedStatus | None = None
    terms_review: TermsReviewStatus | None = None
    allow_playwright: bool | None = None
    crawl_config: dict[str, Any] | None = None
    rate_limit_rpm: int | None = Field(default=None, ge=1, le=60)
    enabled: bool | None = None


class JobReviewPatch(BaseModel):
    title: str | None = Field(default=None, max_length=300)
    organization: str | None = Field(default=None, max_length=200)
    advertisement_no: str | None = Field(default=None, max_length=120)
    experience_text: str | None = Field(default=None, max_length=120)
    skills: list[str] | None = None
    salary_text: str | None = Field(default=None, max_length=200)
    eligibility_text: str | None = None
    summary: str | None = None
    notification_url: str | None = None
    deadline_at: datetime | None = None


class DecisionRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=200)


class AiSettingsPatch(BaseModel):
    provider: str | None = None
    model: str | None = None
    daily_call_cap: int | None = Field(default=None, ge=0, le=100_000)
    daily_token_cap: int | None = Field(default=None, ge=0, le=10_000_000)
    paused: bool | None = None
    auto_approve_threshold: float | None = Field(default=None, ge=0.0, le=1.0)


class CsvImportRequest(BaseModel):
    csv_path: str | None = None
    country_code: str = "IN"


class LifecycleActionRequest(BaseModel):
    country_code: str = "IN"
    limit: int = Field(default=100, ge=1, le=500)
