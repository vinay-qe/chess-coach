from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.api.v1.deps import current_user
from app.core.security import AuthUser

router = APIRouter(prefix="/coach", tags=["coach"])

ConsentStatus = Literal["active", "pending", "revoked"]
ConsentScope = Literal["full", "games_only"]
FocusScope = Literal["gate1_remediation", "adaptive_motif_ramp", "endgame_drill"]
DueByTag = Literal["before_next_lesson", "tournament_week", "custom_date"]

HEATMAP_COLUMNS: list[dict[str, str]] = [
    {"key": "opening_blunders", "label": "Opening Blunders"},
    {"key": "middlegame_pins", "label": "Middlegame Pins"},
    {"key": "endgame_king_activity", "label": "Endgame King Activity"},
    {"key": "calculation_cutoffs", "label": "Calculation Cutoffs"},
    {"key": "time_pressure", "label": "Time Pressure"},
]
HEATMAP_COLUMN_LABELS_LOWER = {col["label"].lower() for col in HEATMAP_COLUMNS}

FOCUS_SCOPE_LABELS: dict[FocusScope, str] = {
    "gate1_remediation": "Gate 1 Remediation",
    "adaptive_motif_ramp": "Adaptive Motif Ramp",
    "endgame_drill": "Endgame Drill",
}

DUE_BY_LABELS: dict[DueByTag, str] = {
    "before_next_lesson": "Before Next Lesson",
    "tournament_week": "Tournament Week",
    "custom_date": "Custom Date",
}


def normalize_consent_status(raw_status: str) -> ConsentStatus:
    lowered = (raw_status or "").strip().lower()
    if lowered in ("active", "approved"):
        return "active"
    if lowered == "revoked":
        return "revoked"
    return "pending"


class CoachStudentRatings(BaseModel):
    fide: int | None = None
    national: int | None = None
    national_label: str | None = None
    tpr: int | None = None


class CoachComplianceStats(BaseModel):
    weekly_drills_completed: int = 0
    weekly_drills_target: int = 0
    compliance_pct: int | None = None
    sm2_recall_pct: int | None = None
    last_active_label: str | None = None
    streak_days: int = 0


class CoachWeaknessItem(BaseModel):
    title: str
    severity: Literal["high", "warning", "info"] = "info"
    description: str
    share_label: str


class CoachMistakeQueueSummary(BaseModel):
    total_due: int = 0
    blunders: int = 0
    mistakes: int = 0
    inaccuracies: int = 0
    solved_count: int = 0


class CoachOpeningGateRow(BaseModel):
    eco: str
    name: str
    color: Literal["white", "black"]
    gate: int
    mastery_pct: int
    clean_games: int = 0


class CoachGameRow(BaseModel):
    id: str
    date: str
    opponent: str
    result: str
    eco: str | None = None
    opening: str | None = None
    source: str | None = None


class CoachHeatmapScores(BaseModel):
    opening_blunders: float = Field(ge=0, le=100)
    middlegame_pins: float = Field(ge=0, le=100)
    endgame_king_activity: float = Field(ge=0, le=100)
    calculation_cutoffs: float = Field(ge=0, le=100)
    time_pressure: float = Field(ge=0, le=100)


class CoachStudentRecord(BaseModel):
    id: str
    name: str
    email: str | None = None
    consent_status: str = "pending"
    consent_scope: ConsentScope = "full"
    ratings: CoachStudentRatings | None = None
    otb_games_count: int = 0
    online_games_count: int = 0
    compliance: CoachComplianceStats | None = None
    heatmap: CoachHeatmapScores | None = None
    weaknesses: list[CoachWeaknessItem] = Field(default_factory=list)
    mistake_queue_summary: CoachMistakeQueueSummary | None = None
    opening_gates: list[CoachOpeningGateRow] = Field(default_factory=list)
    recent_games: list[CoachGameRow] = Field(default_factory=list)


class CoachStudentPublicView(BaseModel):
    id: str
    name: str
    email: str | None = None
    consent_status: ConsentStatus
    consent_scope: ConsentScope
    data_hidden: bool = False
    scope_restricted: bool = False
    hidden_reason: str | None = None
    ratings: CoachStudentRatings | None = None
    otb_games_count: int = 0
    online_games_count: int = 0
    compliance: CoachComplianceStats | None = None
    heatmap: CoachHeatmapScores | None = None
    weaknesses: list[CoachWeaknessItem] = Field(default_factory=list)
    mistake_queue_summary: CoachMistakeQueueSummary | None = None
    opening_gates: list[CoachOpeningGateRow] = Field(default_factory=list)
    recent_games: list[CoachGameRow] = Field(default_factory=list)


class RosterSanitizeRequest(BaseModel):
    students: list[CoachStudentRecord]


class RosterSanitizeResponse(BaseModel):
    students: list[CoachStudentPublicView]
    active_count: int


class CohortHeatmapRow(BaseModel):
    student_id: str
    student_name: str
    scores: CoachHeatmapScores


class CohortHeatmapResponse(BaseModel):
    columns: list[dict[str, str]]
    rows: list[CohortHeatmapRow]
    active_student_count: int


class DrillAssignmentRequest(BaseModel):
    student_id: str
    student_name: str
    consent_status: str
    target_motif: str = Field(min_length=1, max_length=120)
    focus_scope: FocusScope
    volume: int = Field(ge=1, le=50)
    due_by_tag: DueByTag
    due_date: date | None = None
    notify_student: bool = True


class DrillAssignmentResponse(BaseModel):
    id: str
    student_id: str
    student_name: str
    target_motif: str
    focus_scope: FocusScope
    focus_scope_label: str
    volume: int
    due_by_tag: DueByTag
    due_by_label: str
    due_date: date | None = None
    notify_student: bool
    status: Literal["assigned"] = "assigned"
    created_at: str


class SummaryExportRequest(BaseModel):
    student: CoachStudentRecord


class SummaryExportResponse(BaseModel):
    student_id: str
    student_name: str
    filename: str
    markdown: str


def sanitize_student_telemetry(student: CoachStudentRecord) -> CoachStudentPublicView:
    normalized = normalize_consent_status(student.consent_status)
    if normalized != "active":
        reason = (
            "Student revoked coach access. Games, Mistake Queue, Blunder DNA, and compliance stats are hidden."
            if normalized == "revoked"
            else "Awaiting player consent approval in Coach Access & Consent settings."
        )
        return CoachStudentPublicView(
            id=student.id,
            name=student.name,
            email=student.email,
            consent_status=normalized,
            consent_scope=student.consent_scope,
            data_hidden=True,
            scope_restricted=False,
            hidden_reason=reason,
            ratings=None,
            otb_games_count=0,
            online_games_count=0,
            compliance=None,
            heatmap=None,
            weaknesses=[],
            mistake_queue_summary=None,
            opening_gates=[],
            recent_games=[],
        )

    if student.consent_scope == "games_only":
        return CoachStudentPublicView(
            id=student.id,
            name=student.name,
            email=student.email,
            consent_status=normalized,
            consent_scope=student.consent_scope,
            data_hidden=False,
            scope_restricted=True,
            hidden_reason="Player granted Games Only consent. Mistake Queue and Blunder DNA are hidden.",
            ratings=student.ratings,
            otb_games_count=student.otb_games_count,
            online_games_count=student.online_games_count,
            compliance=None,
            heatmap=None,
            weaknesses=[],
            mistake_queue_summary=None,
            opening_gates=student.opening_gates,
            recent_games=student.recent_games,
        )

    return CoachStudentPublicView(
        id=student.id,
        name=student.name,
        email=student.email,
        consent_status=normalized,
        consent_scope=student.consent_scope,
        data_hidden=False,
        scope_restricted=False,
        hidden_reason=None,
        ratings=student.ratings,
        otb_games_count=student.otb_games_count,
        online_games_count=student.online_games_count,
        compliance=student.compliance,
        heatmap=student.heatmap,
        weaknesses=student.weaknesses,
        mistake_queue_summary=student.mistake_queue_summary,
        opening_gates=student.opening_gates,
        recent_games=student.recent_games,
    )


def build_cohort_heatmap(students: list[CoachStudentRecord]) -> CohortHeatmapResponse:
    seen_ids: set[str] = set()
    rows: list[CohortHeatmapRow] = []

    for student in students:
        safe = sanitize_student_telemetry(student)
        if safe.consent_status != "active" or safe.consent_scope != "full":
            continue
        if safe.heatmap is None:
            continue
        if safe.id in seen_ids:
            continue
        if safe.name.strip().lower() in HEATMAP_COLUMN_LABELS_LOWER:
            continue
        seen_ids.add(safe.id)
        rows.append(
            CohortHeatmapRow(
                student_id=safe.id,
                student_name=safe.name.strip(),
                scores=safe.heatmap,
            )
        )

    return CohortHeatmapResponse(
        columns=HEATMAP_COLUMNS,
        rows=rows,
        active_student_count=len(rows),
    )


def validate_and_build_assignment(payload: DrillAssignmentRequest) -> DrillAssignmentResponse:
    if normalize_consent_status(payload.consent_status) != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Student consent required",
        )
    if payload.due_by_tag == "custom_date" and payload.due_date is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Custom due date is required when due_by_tag is custom_date",
        )
    due_label = (
        payload.due_date.isoformat()
        if payload.due_by_tag == "custom_date" and payload.due_date
        else DUE_BY_LABELS[payload.due_by_tag]
    )
    return DrillAssignmentResponse(
        id=f"asgn-{uuid4().hex[:12]}",
        student_id=payload.student_id,
        student_name=payload.student_name,
        target_motif=payload.target_motif.strip(),
        focus_scope=payload.focus_scope,
        focus_scope_label=FOCUS_SCOPE_LABELS[payload.focus_scope],
        volume=payload.volume,
        due_by_tag=payload.due_by_tag,
        due_by_label=due_label,
        due_date=payload.due_date,
        notify_student=payload.notify_student,
        created_at=datetime.now(timezone.utc).isoformat(),
    )


def build_pre_lesson_summary_markdown(student: CoachStudentRecord) -> str:
    safe = sanitize_student_telemetry(student)
    if safe.consent_status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Student consent required",
        )

    lines: list[str] = [
        f"# Pre-Lesson Summary — {safe.name}",
        "",
        f"- **Consent Status:** Active ({'Full Access' if safe.consent_scope == 'full' else 'Games Only'})",
        f"- **Synced Games:** {safe.otb_games_count} OTB · {safe.online_games_count} Online",
    ]
    if safe.ratings:
        rating_parts: list[str] = []
        if safe.ratings.fide is not None:
            rating_parts.append(f"FIDE {safe.ratings.fide}")
        if safe.ratings.national is not None:
            label = safe.ratings.national_label or "National"
            rating_parts.append(f"{label} {safe.ratings.national}")
        if safe.ratings.tpr is not None:
            rating_parts.append(f"TPR {safe.ratings.tpr}")
        if rating_parts:
            lines.append(f"- **Ratings:** {' · '.join(rating_parts)}")

    if safe.mistake_queue_summary is not None:
        mq = safe.mistake_queue_summary
        lines.extend(
            [
                "",
                "## Mistake Queue Counts",
                f"- **Due:** {mq.total_due}",
                f"- **Blunders:** {mq.blunders} · **Mistakes:** {mq.mistakes} · **Inaccuracies:** {mq.inaccuracies}",
                f"- **Solved:** {mq.solved_count}",
            ]
        )

    lines.extend(["", "## Opening Gate Progress"])
    if safe.opening_gates:
        for gate in safe.opening_gates:
            lines.append(
                f"- **{gate.eco} {gate.name}** ({gate.color.title()}) — Gate {gate.gate}, {gate.mastery_pct}%, {gate.clean_games} clean games"
            )
    else:
        lines.append("- No synced opening gate records yet.")

    lines.extend(["", "## Recent Synced Games"])
    if safe.recent_games:
        for g in safe.recent_games:
            eco_part = f" · {g.eco}" if g.eco else ""
            op_part = f" {g.opening}" if g.opening else ""
            lines.append(f"- {g.date}: vs. {g.opponent} ({g.result}){eco_part}{op_part}")
    else:
        lines.append("- No synced games recorded yet.")

    return "\n".join(lines) + "\n"


@router.post("/roster/sanitize", response_model=RosterSanitizeResponse)
def sanitize_roster_endpoint(
    payload: RosterSanitizeRequest,
    _user: AuthUser = Depends(current_user),
) -> RosterSanitizeResponse:
    sanitized = [sanitize_student_telemetry(s) for s in payload.students]
    active_count = sum(1 for s in sanitized if s.consent_status == "active")
    return RosterSanitizeResponse(students=sanitized, active_count=active_count)


@router.post("/heatmap", response_model=CohortHeatmapResponse)
def cohort_heatmap_endpoint(
    payload: RosterSanitizeRequest,
    _user: AuthUser = Depends(current_user),
) -> CohortHeatmapResponse:
    return build_cohort_heatmap(payload.students)


@router.post("/assignments", response_model=DrillAssignmentResponse)
def create_assignment_endpoint(
    payload: DrillAssignmentRequest,
    _user: AuthUser = Depends(current_user),
) -> DrillAssignmentResponse:
    return validate_and_build_assignment(payload)


@router.post("/summary/export", response_model=SummaryExportResponse)
def export_summary_endpoint(
    payload: SummaryExportRequest,
    _user: AuthUser = Depends(current_user),
) -> SummaryExportResponse:
    markdown = build_pre_lesson_summary_markdown(payload.student)
    slug = "".join(ch.lower() if ch.isalnum() else "-" for ch in payload.student.name).strip("-") or "student"
    return SummaryExportResponse(
        student_id=payload.student.id,
        student_name=payload.student.name,
        filename=f"pre-lesson-summary-{slug}.md",
        markdown=markdown,
    )
