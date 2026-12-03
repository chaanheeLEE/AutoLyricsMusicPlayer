import os
import sys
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


if __name__ == "__main__":
    unittest.main()
