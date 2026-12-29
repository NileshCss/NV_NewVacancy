from __future__ import annotations

import re
import time
import uuid
from typing import Any

from pydantic import BaseModel, Field

from app.extraction.code_parser import sanitize_untrusted_text
from app.extraction.private_parser import extract_skills

CV_SESSION_TTL_SECONDS = 1800
_MAX_MEM_SESSIONS = 1000


class CVExperienceItem(BaseModel):
    role: str = Field(..., max_length=160)
    company: str = Field(..., max_length=160)
    duration: str = Field(default="", max_length=80)
    location: str | None = Field(default=None, max_length=120)
    bullets: list[str] = Field(default_factory=list, max_length=12)


class CVProjectItem(BaseModel):
    name: str = Field(..., max_length=160)
    tech_stack: list[str] = Field(default_factory=list, max_length=15)
    description: str = Field(default="", max_length=600)
    link: str | None = Field(default=None, max_length=300)


class CVEducationItem(BaseModel):
    degree: str = Field(..., max_length=160)
    institution: str = Field(..., max_length=200)
    year: str = Field(default="", max_length=40)
    score: str | None = Field(default=None, max_length=60)


class CVProfileInput(BaseModel):
    country_code: str = "IN"
    full_name: str = Field(..., min_length=1, max_length=120)
    email: str = Field(default="", max_length=160)
    phone: str = Field(default="", max_length=40)
    location: str = Field(default="", max_length=120)
    headline: str = Field(default="", max_length=160)
    summary: str = Field(default="", max_length=1200)
    skills: list[str] = Field(default_factory=list, max_length=40)
    experience: list[CVExperienceItem] = Field(default_factory=list, max_length=15)
    projects: list[CVProjectItem] = Field(default_factory=list, max_length=12)
    education: list[CVEducationItem] = Field(default_factory=list, max_length=10)
    certifications: list[str] = Field(default_factory=list, max_length=15)
    target_role: str = Field(default="", max_length=160)
    target_job_description: str = Field(default="", max_length=6000)
    use_ai: bool = False
    consent_given: bool = False


class CVDocument(BaseModel):
    country_code: str
    full_name: str
    email: str = ""
    phone: str = ""
    location: str = ""
    headline: str = ""
    summary: str = ""
    skills: list[str] = Field(default_factory=list)
    experience: list[CVExperienceItem] = Field(default_factory=list)
    projects: list[CVProjectItem] = Field(default_factory=list)
    education: list[CVEducationItem] = Field(default_factory=list)
    certifications: list[str] = Field(default_factory=list)
    matched_skills: list[str] = Field(default_factory=list)
    missing_target_skills: list[str] = Field(default_factory=list)
    why_tailored: list[str] = Field(default_factory=list)
    stripped_injection_lines: int = 0
    ai_used: bool = False


def _tokenize(text: str) -> set[str]:
    return {tok for tok in re.findall(r"[a-z0-9+#.]{2,}", (text or "").lower()) if tok not in {"and", "the", "for", "with", "from", "that", "this", "have", "your", "will", "are"}}


def _relevance_score(text: str, target_tokens: set[str]) -> int:
    if not target_tokens:
        return 0
    item_tokens = _tokenize(text)
    return len(item_tokens & target_tokens)


def build_tailored_cv(profile: CVProfileInput) -> CVDocument:
    """Deterministically tailor a CV using ONLY the candidate's supplied facts. Never invents skills, roles, or metrics."""
    clean_jd, dropped_jd = sanitize_untrusted_text(profile.target_job_description)
    clean_summary, dropped_sum = sanitize_untrusted_text(profile.summary)
    dropped = dropped_jd + dropped_sum

    target_text = f"{profile.target_role}\n{clean_jd}".strip()
    target_tokens = _tokenize(target_text)
    target_skills = extract_skills(target_text)

    # Deduplicate candidate's own skills preserving case and NEVER adding missing JD skills.
    own_skills: list[str] = []
    seen_skills: set[str] = set()
    for s in profile.skills:
        item = s.strip()
        if item and item.lower() not in seen_skills:
            seen_skills.add(item.lower())
            own_skills.append(item)

    matched_skills: list[str] = []
    other_skills: list[str] = []
    target_skill_lows = {s.lower() for s in target_skills}
    for s in own_skills:
        if s.lower() in target_skill_lows or s.lower() in target_tokens:
            matched_skills.append(s)
        else:
            other_skills.append(s)
    ordered_skills = matched_skills + other_skills

    missing_target_skills = [
        ts for ts in target_skills if ts.lower() not in seen_skills
    ]

    # Reorder candidate's own experience and projects by target keyword overlap without altering facts.
    exp_items = [
        CVExperienceItem(
            role=e.role.strip(),
            company=e.company.strip(),
            duration=e.duration.strip(),
            location=e.location.strip() if e.location else None,
            bullets=[sanitize_untrusted_text(b)[0] for b in e.bullets if sanitize_untrusted_text(b)[0]],
        )
        for e in profile.experience
    ]
    exp_items.sort(
        key=lambda e: _relevance_score(f"{e.role} {e.company} {' '.join(e.bullets)}", target_tokens),
        reverse=True,
    )

    proj_items = [
        CVProjectItem(
            name=p.name.strip(),
            tech_stack=[t.strip() for t in p.tech_stack if t.strip()],
            description=sanitize_untrusted_text(p.description)[0],
            link=p.link.strip() if p.link else None,
        )
        for p in profile.projects
    ]
    proj_items.sort(
        key=lambda p: _relevance_score(f"{p.name} {' '.join(p.tech_stack)} {p.description}", target_tokens),
        reverse=True,
    )

    why_tailored: list[str] = []
    if matched_skills:
        why_tailored.append(f"Moved {len(matched_skills)} matching skill(s) to the front based on your target job.")
    if missing_target_skills:
        why_tailored.append(
            f"Excluded {len(missing_target_skills)} target skill(s) not present in your profile (never invented)."
        )
    if target_tokens and exp_items:
        why_tailored.append("Ordered your experience and projects by relevance to the target description.")
    if dropped > 0:
        why_tailored.append(f"Stripped {dropped} prompt-injection line(s) from pasted text.")

    headline = profile.headline.strip()
    if not headline and exp_items:
        headline = exp_items[0].role

    return CVDocument(
        country_code=profile.country_code.upper(),
        full_name=profile.full_name.strip(),
        email=profile.email.strip(),
        phone=profile.phone.strip(),
        location=profile.location.strip(),
        headline=headline,
        summary=clean_summary,
        skills=ordered_skills,
        experience=exp_items,
        projects=proj_items,
        education=profile.education,
        certifications=[c.strip() for c in profile.certifications if c.strip()],
        matched_skills=matched_skills,
        missing_target_skills=missing_target_skills,
        why_tailored=why_tailored,
        stripped_injection_lines=dropped,
        ai_used=False,
    )


class CVSessionStore:
    """Ephemeral TTL store for editable CVs so zero PII or CV bodies are persisted in PostgreSQL."""

    def __init__(self, ttl_seconds: int = CV_SESSION_TTL_SECONDS) -> None:
        self._ttl = ttl_seconds
        self._mem: dict[str, tuple[float, dict[str, Any]]] = {}

    def _prune(self, now: float) -> None:
        expired = [k for k, (exp, _) in self._mem.items() if exp <= now]
        for k in expired:
            self._mem.pop(k, None)
        if len(self._mem) > _MAX_MEM_SESSIONS:
            for k in list(self._mem.keys())[: len(self._mem) - _MAX_MEM_SESSIONS]:
                self._mem.pop(k, None)

    def save(self, doc: CVDocument, session_id: str | None = None) -> str:
        sid = session_id or str(uuid.uuid4())
        now = time.monotonic()
        self._prune(now)
        self._mem[sid] = (now + self._ttl, doc.model_dump())
        return sid

    def get(self, session_id: str) -> CVDocument | None:
        entry = self._mem.get(session_id)
        if not entry:
            return None
        if entry[0] <= time.monotonic():
            self._mem.pop(session_id, None)
            return None
        return CVDocument(**entry[1])

    def delete(self, session_id: str) -> bool:
        return self._mem.pop(session_id, None) is not None


cv_session_store = CVSessionStore()
