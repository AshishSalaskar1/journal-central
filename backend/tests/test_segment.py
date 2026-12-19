from app.services.segment import Segment, resolve_dates, segment_pages


def seg(m, d, text="x", **kw):
    return Segment(text=text, start_page=1, month=m, day=d, **kw)


def test_year_rollover_and_flags():
    out = resolve_dates([seg(12, 30), seg(1, 2), seg(1, 1), seg(2, 30), seg(None, None)], 2023)
    assert [e.date for e in out] == ["2023-12-30", "2024-01-02", "2024-01-01", None, None]
    assert "out_of_order" in out[2].flags
    assert "invalid_date" in out[3].flags
    assert "no_date" in out[4].flags


def test_low_confidence_and_illegible():
    out = resolve_dates([seg(3, 5, "went [?] home", confidence=0.4)], 2024)
    assert {"low_confidence", "illegible"} <= set(out[0].flags)


class FakeLLM:
    def __init__(self, responses):
        self.responses, self.calls = responses, []

    def chat_json(self, system, user):
        self.calls.append(user)
        return self.responses.pop(0)


def test_windowing_uses_overlap_without_duplicates():
    pages = [(i, f"t{i}") for i in range(1, 6)]
    e = lambda m, d, p, t: {"month": m, "day": d, "start_page": p, "text": t}
    llm = FakeLLM(
        [
            # window pages 1-3: entry starting on last page is deferred
            {"entries": [e(1, 1, 1, "a"), e(1, 2, 3, "partial")]},
            # window pages 3-5: continuation of Jan 1 on page 3 has no date; Jan 2 re-seen in full
            {"entries": [{"month": None, "day": None, "start_page": 3, "text": "a-cont"}, e(1, 2, 3, "full"), e(1, 3, 5, "c")]},
        ]
    )
    segs = segment_pages(llm, pages, window=3)
    assert [(s.day, s.text) for s in segs] == [(1, "a"), (2, "full"), (3, "c")]


def test_merge_marks_joins_highlights_split_across_lines():
    from app.services.pipeline import merge_marks

    assert merge_marks("==felt bad== ==all day==, then ==ok==") == "==felt bad all day==, then ==ok=="
    assert merge_marks("no marks == here") == "no marks == here"
