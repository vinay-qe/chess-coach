from datetime import date

import pytest
from fastapi import HTTPException

from app.api.v1.coach import (
    CoachComplianceStats,
    CoachGameRow,
    CoachHeatmapScores,
    CoachMistakeQueueSummary,
    CoachOpeningGateRow,
    CoachStudentRatings,
    CoachStudentRecord,
    CoachWeaknessItem,
    DrillAssignmentRequest,
    build_cohort_heatmap,
    build_pre_lesson_summary_markdown,
    sanitize_student_telemetry,
    validate_and_build_assignment,
)


def _sample_student(
    student_id: str,
    name: str,
    consent_status: str,
    consent_scope: str = "full",
) -> CoachStudentRecord:
    return CoachStudentRecord(
        id=student_id,
        name=name,
        consent_status=consent_status,
        consent_scope=consent_scope,  # type: ignore[arg-type]
        ratings=CoachStudentRatings(fide=1512, national=1545, national_label="CFC", tpr=1580),
        otb_games_count=12,
        online_games_count=40,
        compliance=CoachComplianceStats(
            weekly_drills_completed=4,
            weekly_drills_target=4,
            compliance_pct=94,
            sm2_recall_pct=92,
            last_active_label="2h ago",
            streak_days=6,
        ),
        heatmap=CoachHeatmapScores(
            opening_blunders=22,
            middlegame_pins=48,
            endgame_king_activity=35,
            calculation_cutoffs=76,
            time_pressure=64,
        ),
        weaknesses=[
            CoachWeaknessItem(
                title="Calculation Cutoff",
                severity="high",
                description="Stopping calculation 2 plies early.",
                share_label="42% of errors",
            )
        ],
        mistake_queue_summary=CoachMistakeQueueSummary(
            total_due=5, blunders=2, mistakes=2, inaccuracies=1, solved_count=14
        ),
        opening_gates=[
            CoachOpeningGateRow(
                eco="B13", name="Caro-Kann Exchange", color="black", gate=1, mastery_pct=88, clean_games=3
            )
        ],
        recent_games=[
            CoachGameRow(
                id="g1", date="2026-12-20", opponent="Player A", result="1-0", eco="B13", opening="Caro-Kann"
            )
        ],
    )


def test_revoked_and_pending_mask_all_student_telemetry() -> None:
    for status in ("revoked", "pending"):
        safe = sanitize_student_telemetry(_sample_student("s1", "Alex", status))
        assert safe.data_hidden is True
        assert safe.ratings is None
        assert safe.otb_games_count == 0
        assert safe.online_games_count == 0
        assert safe.compliance is None
        assert safe.heatmap is None
        assert safe.weaknesses == []
        assert safe.mistake_queue_summary is None
        assert safe.opening_gates == []
        assert safe.recent_games == []


def test_games_only_scope_hides_mistakes_and_blunder_dna() -> None:
    safe = sanitize_student_telemetry(_sample_student("s2", "Maya", "active", "games_only"))
    assert safe.data_hidden is False
    assert safe.scope_restricted is True
    assert safe.otb_games_count == 12
    assert len(safe.recent_games) == 1
    assert safe.compliance is None
    assert safe.heatmap is None
    assert safe.weaknesses == []
    assert safe.mistake_queue_summary is None


def test_cohort_heatmap_excludes_non_consented_and_phase_label_collisions() -> None:
    students = [
        _sample_student("s1", "Aarav", "active", "full"),
        _sample_student("s1", "Aarav", "active", "full"),  # duplicate id
        _sample_student("s2", "Maya", "revoked", "full"),
        _sample_student("s3", "Leo", "pending", "full"),
        _sample_student("s4", "Sana", "active", "games_only"),
        _sample_student("s5", "Opening Blunders", "active", "full"),  # collides with column header
    ]
    res = build_cohort_heatmap(students)
    assert res.active_student_count == 1
    assert [row.student_name for row in res.rows] == ["Aarav"]


def test_assignment_requires_active_consent_and_custom_date() -> None:
    with pytest.raises(HTTPException) as exc:
        validate_and_build_assignment(
            DrillAssignmentRequest(
                student_id="s2",
                student_name="Maya",
                consent_status="revoked",
                target_motif="Pins & Deflection",
                focus_scope="adaptive_motif_ramp",
                volume=6,
                due_by_tag="before_next_lesson",
            )
        )
    assert exc.value.status_code == 403
    assert exc.value.detail == "Student consent required"

    with pytest.raises(HTTPException) as exc_date:
        validate_and_build_assignment(
            DrillAssignmentRequest(
                student_id="s1",
                student_name="Aarav",
                consent_status="active",
                target_motif="Lucena Bridge",
                focus_scope="endgame_drill",
                volume=4,
                due_by_tag="custom_date",
                due_date=None,
            )
        )
    assert exc_date.value.status_code == 422

    ok = validate_and_build_assignment(
        DrillAssignmentRequest(
            student_id="s1",
            student_name="Aarav",
            consent_status="active",
            target_motif="Lucena Bridge",
            focus_scope="endgame_drill",
            volume=4,
            due_by_tag="custom_date",
            due_date=date(2027, 1, 10),
        )
    )
    assert ok.due_by_label == "2027-01-10"
    assert ok.focus_scope_label == "Endgame Drill"


def test_pre_lesson_summary_export_blocks_revoked_and_uses_real_data() -> None:
    with pytest.raises(HTTPException) as exc:
        build_pre_lesson_summary_markdown(_sample_student("s2", "Maya", "revoked"))
    assert exc.value.status_code == 403

    md = build_pre_lesson_summary_markdown(_sample_student("s1", "Aarav", "active"))
    assert "Pre-Lesson Summary — Aarav" in md
    assert "12 OTB · 40 Online" in md
    assert "Due:** 5" in md
    assert "B13 Caro-Kann Exchange" in md
    assert "2026-12-20: vs. Player A (1-0)" in md
