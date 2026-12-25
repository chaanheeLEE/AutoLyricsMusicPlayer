import contextlib
import os
import sys
import tempfile
import types
import unittest

import numpy as np

SERVICES_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "src", "main", "services"))
if SERVICES_DIR not in sys.path:
    sys.path.insert(0, SERVICES_DIR)

import forced_aligner as fa  # noqa: E402


class _FakeFeatureExtractor:
    time_per_frame = 0.02
    nb_max_frames = 3000

    def __call__(self, audio_16k):
        n_frames = max(10, int(len(audio_16k) / 16000.0 * 50.0) + 1)
        return np.zeros((80, n_frames), dtype=np.float32)


class _FakeWhisperInnerModel:
    is_multilingual = True


class _FakeWhisperModel:
    frames_per_second = 50.0
    tokens_per_second = 50.0

    def __init__(self):
        self.feature_extractor = _FakeFeatureExtractor()
        self.hf_tokenizer = object()
        self.model = _FakeWhisperInnerModel()


class ForcedAlignerTests(unittest.TestCase):
    def test_detect_language_from_lyrics(self):
        self.assertEqual(fa.detect_language_from_lyrics(["조용한 밤은 대답 없이"]), "ko")
        self.assertEqual(fa.detect_language_from_lyrics(["青い空を見上げて"]), "ja")
        self.assertEqual(fa.detect_language_from_lyrics(["夜空中最亮的星"]), "zh")
        self.assertEqual(fa.detect_language_from_lyrics(["Walking down the harbor"]), "en")

    def test_extract_dense_line_bounds_trims_stretched_silence_and_rejects_empty(self):
        empty_res = fa.extract_dense_line_bounds([], [], [], "hello world")
        self.assertFalse(empty_res["is_valid"])

        # Token 0 stretches across 12s intro; tokens 1..5 are the dense active cluster (12.0s..13.5s)
        tok_starts = [0.0, 12.0, 12.3, 12.6, 12.9, 13.2]
        tok_ends = [12.0, 12.3, 12.6, 12.9, 13.2, 13.5]
        tok_probs = [0.15, 0.82, 0.85, 0.88, 0.80, 0.79]
        res = fa.extract_dense_line_bounds(tok_starts, tok_ends, tok_probs, "테스트 가사 한 줄")
        self.assertTrue(res["is_valid"])
        self.assertGreaterEqual(res["start_rel"], 11.5)
        self.assertLessEqual(res["end_rel"], 13.6)

        weak_res = fa.extract_dense_line_bounds([0.0, 0.05], [0.05, 0.1], [0.02, 0.03], "긴 가사 텍스트입니다")
        self.assertFalse(weak_res["is_valid"])

    def test_refine_long_interlude_boundaries_updates_only_low_conf_lines(self):
        orig_align = fa.align_token_batch
        calls = []

        def fake_align(m, t, f, seek, cf, tok, txt, max_batch_tokens=120):
            calls.append((seek, list(txt)))
            return 12.0, [
                {"start_rel": 6.66, "end_rel": 10.9, "prob": 0.72, "active_span": 4.24, "is_valid": True}
            ]

        fa.align_token_batch = fake_align
        try:
            weak_results = [
                {"start": 56.41, "end": 60.36, "confidence": 0.712},
                {"start": 60.36, "end": 64.78, "confidence": 0.165},
                {"start": 113.82, "end": 119.04, "confidence": 0.687},
            ]
            fa.refine_long_interlude_boundaries(
                None, None, None, 1000, 200.0, [[1], [2], [3]], ["a", "b", "c"], weak_results
            )
            self.assertAlmostEqual(weak_results[1]["start"], 108.48, places=2)
            self.assertAlmostEqual(weak_results[1]["confidence"], 0.72, places=3)
            self.assertEqual(len(calls), 1)

            strong_results = [
                {"start": 56.41, "end": 60.36, "confidence": 0.712},
                {"start": 60.36, "end": 64.78, "confidence": 0.71},
                {"start": 113.82, "end": 119.04, "confidence": 0.687},
            ]
            fa.refine_long_interlude_boundaries(
                None, None, None, 1000, 200.0, [[1], [2], [3]], ["a", "b", "c"], strong_results
            )
            self.assertEqual(strong_results[1]["start"], 60.36)
            self.assertEqual(len(calls), 1)
        finally:
            fa.align_token_batch = orig_align

    def test_forced_align_lyrics_proportional_monotonic_fallback_for_unaligned_tail(self):
        fake_fw = types.ModuleType("faster_whisper")
        fake_fw.__path__ = []
        fake_audio_mod = types.ModuleType("faster_whisper.audio")
        fake_audio_mod.decode_audio = lambda path, sampling_rate=16000: np.zeros(0, dtype=np.float32)
        fake_tokenizer_mod = types.ModuleType("faster_whisper.tokenizer")

        class _FakeTokenizer:
            eot = 50257
            sot_sequence = [50258]

            def __init__(self, *args, **kwargs):
                pass

            def encode(self, text):
                return [ord(c) % 100 + 1 for c in text.strip()] or [1]

        fake_tokenizer_mod.Tokenizer = _FakeTokenizer
        fake_fw.audio = fake_audio_mod
        fake_fw.tokenizer = fake_tokenizer_mod

        orig_fw = sys.modules.get("faster_whisper")
        orig_fw_audio = sys.modules.get("faster_whisper.audio")
        orig_fw_tok = sys.modules.get("faster_whisper.tokenizer")
        orig_align = fa.align_token_batch

        sys.modules["faster_whisper"] = fake_fw
        sys.modules["faster_whisper.audio"] = fake_audio_mod
        sys.modules["faster_whisper.tokenizer"] = fake_tokenizer_mod
        call_count = {"n": 0}

        def fake_batch(model, tok, feat, seek_sec, content_frames, upcoming_tokens, upcoming_texts, max_batch_tokens=120):
            call_count["n"] += 1
            if call_count["n"] == 1:
                return 30.0, [
                    {"start_rel": 2.0, "end_rel": 5.0, "prob": 0.85, "active_span": 3.0, "is_valid": True},
                    {"start_rel": 6.0, "end_rel": 9.0, "prob": 0.10, "active_span": 0.2, "is_valid": False},
                ]
            return 30.0, [
                {"start_rel": 0.0, "end_rel": 0.0, "prob": 0.0, "active_span": 0.0, "is_valid": False}
                for _ in upcoming_texts
            ]

        fa.align_token_batch = fake_batch
        try:
            audio_30s = np.zeros(16000 * 30, dtype=np.float32)
            lines, lang = fa.forced_align_lyrics(
                _FakeWhisperModel(),
                audio_30s,
                ["First aligned line", "Unaligned second line", "Unaligned third line"],
            )
            self.assertEqual(lang, "en")
            self.assertEqual(len(lines), 3)
            self.assertEqual(lines[0]["id"], "align_001")
            self.assertAlmostEqual(lines[0]["start"], 2.0, places=2)
            self.assertEqual(lines[1]["confidence"], 0.0)
            self.assertEqual(lines[2]["confidence"], 0.0)
            self.assertGreaterEqual(lines[1]["start"], lines[0]["end"])
            self.assertGreaterEqual(lines[2]["start"], lines[1]["end"])
            self.assertLessEqual(lines[2]["end"], 30.0)
        finally:
            fa.align_token_batch = orig_align
            if orig_fw is not None:
                sys.modules["faster_whisper"] = orig_fw
            else:
                sys.modules.pop("faster_whisper", None)
            if orig_fw_audio is not None:
                sys.modules["faster_whisper.audio"] = orig_fw_audio
            else:
                sys.modules.pop("faster_whisper.audio", None)
            if orig_fw_tok is not None:
                sys.modules["faster_whisper.tokenizer"] = orig_fw_tok
            else:
                sys.modules.pop("faster_whisper.tokenizer", None)

    @contextlib.contextmanager
    def _stub_forced_align_env(self, fake_batch):
        fake_fw = types.ModuleType("faster_whisper")
        fake_fw.__path__ = []
        fake_audio_mod = types.ModuleType("faster_whisper.audio")
        fake_audio_mod.decode_audio = lambda path, sampling_rate=16000: np.zeros(0, dtype=np.float32)
        fake_tokenizer_mod = types.ModuleType("faster_whisper.tokenizer")

        class _FakeTokenizer:
            eot = 50257
            sot_sequence = [50258]

            def __init__(self, *args, **kwargs):
                pass

            def encode(self, text):
                return [ord(c) % 100 + 1 for c in text.strip()] or [1]

        fake_tokenizer_mod.Tokenizer = _FakeTokenizer
        fake_fw.audio = fake_audio_mod
        fake_fw.tokenizer = fake_tokenizer_mod

        orig_fw = sys.modules.get("faster_whisper")
        orig_fw_audio = sys.modules.get("faster_whisper.audio")
        orig_fw_tok = sys.modules.get("faster_whisper.tokenizer")
        orig_align = fa.align_token_batch

        sys.modules["faster_whisper"] = fake_fw
        sys.modules["faster_whisper.audio"] = fake_audio_mod
        sys.modules["faster_whisper.tokenizer"] = fake_tokenizer_mod
        fa.align_token_batch = fake_batch
        try:
            yield
        finally:
            fa.align_token_batch = orig_align
            if orig_fw is not None:
                sys.modules["faster_whisper"] = orig_fw
            else:
                sys.modules.pop("faster_whisper", None)
            if orig_fw_audio is not None:
                sys.modules["faster_whisper.audio"] = orig_fw_audio
            else:
                sys.modules.pop("faster_whisper.audio", None)
            if orig_fw_tok is not None:
                sys.modules["faster_whisper.tokenizer"] = orig_fw_tok
            else:
                sys.modules.pop("faster_whisper.tokenizer", None)

    def test_soft_skip_single_line_interpolates_tight_internal_gap_without_pushing_anchor(self):
        calls = {"n": 0}

        def fake_batch(model, tok, feat, seek_sec, content_frames, upcoming_tokens, upcoming_texts, max_batch_tokens=120):
            calls["n"] += 1
            if calls["n"] == 1:
                return 30.0, [
                    {"start_rel": 2.0, "end_rel": 5.0, "prob": 0.85, "active_span": 3.0, "is_valid": True},
                    {"start_rel": 5.05, "end_rel": 5.15, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                    {"start_rel": 5.2, "end_rel": 7.0, "prob": 0.75, "active_span": 1.8, "is_valid": True},
                ]
            if calls["n"] == 2:
                return 25.5, [
                    {"start_rel": 0.5, "end_rel": 0.6, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                    {"start_rel": 0.7, "end_rel": 2.5, "prob": 0.75, "active_span": 1.8, "is_valid": True},
                ]
            return 25.5, [
                {"start_rel": 0.7, "end_rel": 2.5, "prob": 0.75, "active_span": 1.8, "is_valid": True},
            ]

        trace_events = []
        with self._stub_forced_align_env(fake_batch):
            audio_30s = np.zeros(16000 * 30, dtype=np.float32)
            lines, lang = fa.forced_align_lyrics(
                _FakeWhisperModel(),
                audio_30s,
                ["Line zero", "Weak line", "Anchor line"],
                trace_events=trace_events,
            )

        self.assertEqual(lang, "en")
        self.assertEqual(len(lines), 3)
        self.assertAlmostEqual(lines[0]["end"], 5.0, places=3)
        self.assertEqual(lines[1]["confidence"], 0.0)
        self.assertGreaterEqual(lines[1]["start"], 5.0)
        self.assertLessEqual(lines[1]["end"], 5.2)
        self.assertAlmostEqual(lines[2]["start"], 5.2, places=3)
        event_names = [e["event"] for e in trace_events]
        self.assertIn("soft_skip", event_names)
        self.assertIn("soft_skip_interpolated", event_names)

    def test_soft_skip_two_lines_tight_gap_and_consecutive_limit(self):
        # (a) Tight 2-line gap (0.5s < 2 * 0.4s) must interpolate inside [10.0, 10.5] without pushing anchor
        calls_a = {"n": 0}

        def fake_batch_tight(model, tok, feat, seek_sec, content_frames, upcoming_tokens, upcoming_texts, max_batch_tokens=120):
            calls_a["n"] += 1
            if calls_a["n"] == 1:
                return 30.0, [
                    {"start_rel": 8.0, "end_rel": 10.0, "prob": 0.85, "active_span": 2.0, "is_valid": True},
                    {"start_rel": 10.05, "end_rel": 10.1, "prob": 0.05, "active_span": 0.05, "is_valid": False},
                ]
            if calls_a["n"] == 2:
                return 20.5, [
                    {"start_rel": 0.5, "end_rel": 0.6, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                    {"start_rel": 0.7, "end_rel": 0.8, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                    {"start_rel": 1.0, "end_rel": 2.5, "prob": 0.80, "active_span": 1.5, "is_valid": True},
                ]
            return 20.5, [
                {"start_rel": 1.0, "end_rel": 2.5, "prob": 0.80, "active_span": 1.5, "is_valid": True},
            ]

        trace_a = []
        with self._stub_forced_align_env(fake_batch_tight):
            audio_30s = np.zeros(16000 * 30, dtype=np.float32)
            lines_a, _ = fa.forced_align_lyrics(
                _FakeWhisperModel(),
                audio_30s,
                ["First", "Weak 1", "Weak 2", "Anchor 3"],
                trace_events=trace_a,
            )

        self.assertIn("soft_skip_2", [e["event"] for e in trace_a])
        self.assertAlmostEqual(lines_a[1]["start"], 10.0, places=3)
        self.assertAlmostEqual(lines_a[1]["end"], 10.25, places=3)
        self.assertAlmostEqual(lines_a[2]["start"], 10.25, places=3)
        self.assertAlmostEqual(lines_a[2]["end"], 10.5, places=3)
        self.assertAlmostEqual(lines_a[3]["start"], 10.5, places=3)

        # (b) After soft_skip_2 sets consecutive_soft_skips=2, a 3rd weak head must trigger skip, not soft_skip
        calls_b = {"n": 0}

        def fake_batch_limit(model, tok, feat, seek_sec, content_frames, upcoming_tokens, upcoming_texts, max_batch_tokens=120):
            calls_b["n"] += 1
            if calls_b["n"] == 1:
                return 30.0, [
                    {"start_rel": 2.0, "end_rel": 5.0, "prob": 0.85, "active_span": 3.0, "is_valid": True},
                    {"start_rel": 5.1, "end_rel": 5.2, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                ]
            if calls_b["n"] == 2:
                return 25.5, [
                    {"start_rel": 0.5, "end_rel": 0.6, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                    {"start_rel": 0.7, "end_rel": 0.8, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                    {"start_rel": 1.0, "end_rel": 2.5, "prob": 0.80, "active_span": 1.5, "is_valid": True},
                ]
            if calls_b["n"] == 3:
                # consecutive_soft_skips == 2 here; must NOT soft-skip line 3
                return 25.5, [
                    {"start_rel": 0.5, "end_rel": 0.6, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                    {"start_rel": 1.0, "end_rel": 2.5, "prob": 0.85, "active_span": 1.5, "is_valid": True},
                ]
            return 17.5, [
                {"start_rel": 0.5, "end_rel": 2.0, "prob": 0.82, "active_span": 1.5, "is_valid": True},
                {"start_rel": 2.2, "end_rel": 4.0, "prob": 0.84, "active_span": 1.8, "is_valid": True},
            ]

        trace_b = []
        with self._stub_forced_align_env(fake_batch_limit):
            audio_30s = np.zeros(16000 * 30, dtype=np.float32)
            fa.forced_align_lyrics(
                _FakeWhisperModel(),
                audio_30s,
                ["First", "Weak 1", "Weak 2", "Anchor 3", "Anchor 4"],
                trace_events=trace_b,
            )

        names_b = [e["event"] for e in trace_b]
        self.assertIn("soft_skip_2", names_b)
        self.assertIn("skip", names_b)
        self.assertNotIn("soft_skip", names_b)

    def test_soft_skip_recenters_before_skipping_when_anchor_is_far(self):
        calls = {"n": 0}

        def fake_batch(model, tok, feat, seek_sec, content_frames, upcoming_tokens, upcoming_texts, max_batch_tokens=120):
            calls["n"] += 1
            if calls["n"] == 1:
                return 30.0, [
                    {"start_rel": 0.0, "end_rel": 0.1, "prob": 0.05, "active_span": 0.1, "is_valid": False},
                    {"start_rel": 14.0, "end_rel": 17.0, "prob": 0.80, "active_span": 3.0, "is_valid": True},
                ]
            return 20.0, [
                {"start_rel": 1.0, "end_rel": 3.5, "prob": 0.82, "active_span": 2.5, "is_valid": True},
                {"start_rel": 4.0, "end_rel": 7.0, "prob": 0.88, "active_span": 3.0, "is_valid": True},
            ]

        trace_events = []
        with self._stub_forced_align_env(fake_batch):
            audio_30s = np.zeros(16000 * 30, dtype=np.float32)
            lines, _ = fa.forced_align_lyrics(
                _FakeWhisperModel(),
                audio_30s,
                ["Weak intro", "Strong verse"],
                trace_events=trace_events,
            )

        recenter_events = [e for e in trace_events if e["event"] == "recenter"]
        self.assertEqual(len(recenter_events), 1)
        self.assertEqual(recenter_events[0]["reason"], "soft_skip_recenter")
        self.assertAlmostEqual(recenter_events[0]["next_seek_sec"], 10.0, places=3)
        self.assertNotIn("soft_skip", [e["event"] for e in trace_events])
        self.assertAlmostEqual(lines[0]["start"], 11.0, places=3)
        self.assertAlmostEqual(lines[1]["start"], 14.0, places=3)

    def test_run_forced_alignment_ignores_debug_trace_write_failure(self):
        import transcribe as tr

        orig_fn = fa.forced_align_lyrics
        expected_lines = [
            {"type": "segment", "id": "align_001", "start": 1.0, "end": 2.0, "text": "Hi", "confidence": 0.9}
        ]

        def stub_forced_align(*args, trace_events=None, **kwargs):
            if trace_events is not None:
                trace_events.append({"event": "init"})
            return expected_lines, "en"

        emitted = []
        fa.forced_align_lyrics = stub_forced_align
        try:
            with tempfile.TemporaryDirectory() as tmpdir:
                args = types.SimpleNamespace(
                    audio_path="song.mp3",
                    model="small",
                    language="en",
                    debug_trace=tmpdir,
                )
                lines, lang = tr.run_forced_alignment(
                    None, "song.mp3", "cpu", args, ["Hi"], emit_fn=emitted.append
                )
        finally:
            fa.forced_align_lyrics = orig_fn

        self.assertEqual(lines, expected_lines)
        self.assertEqual(lang, "en")
        info_msgs = [e["message"] for e in emitted if e.get("type") == "info"]
        self.assertTrue(any("Failed to write debug trace" in m for m in info_msgs))


if __name__ == "__main__":
    unittest.main()
