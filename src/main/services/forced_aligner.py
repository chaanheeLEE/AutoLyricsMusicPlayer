"""
Zero-dependency Forced Alignment engine built on faster-whisper's CTranslate2
cross-attention DTW (`WhisperModel.model.align`).
"""
import re
import numpy as np


def detect_language_from_lyrics(lines):
    """Detect dominant language code from official lyric script."""
    joined = " ".join(str(line or "") for line in (lines or []))
    if re.search(r"[\uac00-\ud7af\u1100-\u11ff]", joined):
        return "ko"
    if re.search(r"[\u3040-\u309f\u30a0-\u30ff]", joined):
        return "ja"
    if re.search(r"[\u4e00-\u9fff]", joined):
        return "zh"
    return "en"


def extract_dense_line_bounds(tok_starts, tok_ends, tok_probs, line_text):
    """
    Extract [start_rel, end_rel] for one aligned lyric line while trimming stretched
    instrumental/silence bleed tokens using the dense interior token cluster.
    """
    tok_count = len(tok_starts)
    if tok_count == 0:
        return {
            "start_rel": 0.0,
            "end_rel": 0.0,
            "prob": 0.0,
            "active_span": 0.0,
            "is_valid": False,
        }

    tok_durs = [max(0.0, float(e) - float(s)) for s, e in zip(tok_starts, tok_ends)]
    if tok_count >= 3:
        interior = sorted(d for d in tok_durs[1:-1] if d > 0.0)
        med_dur = interior[len(interior) // 2] if interior else 0.22
    else:
        positive = sorted(d for d in tok_durs if d > 0.0)
        med_dur = positive[len(positive) // 2] if positive else 0.22
    med_dur = max(0.08, min(0.50, med_dur))

    stretch_thresh = max(1.6, med_dur * 5.0)
    stretched_indices = [idx for idx, dur in enumerate(tok_durs) if dur > stretch_thresh]

    line_start_rel = float(tok_starts[0])
    line_end_rel = float(tok_ends[-1])

    if stretched_indices:
        runs = []
        run_start = None
        for idx, dur in enumerate(tok_durs):
            if dur <= stretch_thresh:
                if run_start is None:
                    run_start = idx
            else:
                if run_start is not None:
                    runs.append((run_start, idx - 1))
                    run_start = None
        if run_start is not None:
            runs.append((run_start, tok_count - 1))

        if runs:
            def run_score(bounds):
                r_s, r_e = bounds
                voiced = sum(1 for k in range(r_s, r_e + 1) if tok_durs[k] >= 0.03)
                r_len = r_e - r_s + 1
                mean_p = float(np.mean(tok_probs[r_s : r_e + 1])) if tok_probs else 0.0
                return (voiced, r_len, mean_p)

            c_start, c_end = max(runs, key=run_score)
            line_start_rel = max(
                float(tok_starts[0]),
                float(tok_starts[c_start]) - min(1.8, c_start * med_dur),
            )
            line_end_rel = min(
                float(tok_ends[-1]),
                float(tok_ends[c_end]) + min(1.8, (tok_count - 1 - c_end) * med_dur),
            )
        else:
            if tok_durs[0] > max(1.0, med_dur * 3.0):
                line_start_rel = max(float(tok_starts[0]), float(tok_ends[0]) - min(0.8, med_dur * 1.5))
            if tok_durs[-1] > max(1.5, med_dur * 4.0):
                line_end_rel = min(float(tok_ends[-1]), float(tok_starts[-1]) + min(1.0, med_dur * 2.0))
    else:
        if tok_durs[0] > max(1.0, med_dur * 3.0):
            line_start_rel = max(float(tok_starts[0]), float(tok_ends[0]) - min(0.8, med_dur * 1.5))
        if tok_durs[-1] > max(1.5, med_dur * 4.0):
            line_end_rel = min(float(tok_ends[-1]), float(tok_starts[-1]) + min(1.0, med_dur * 2.0))

    if line_end_rel < line_start_rel:
        line_end_rel = line_start_rel

    active_span = float(line_end_rel - line_start_rel)
    nonzero_ratio = sum(1 for dur in tok_durs if dur >= 0.03) / max(1, tok_count)
    char_count = len(re.sub(r"\s+", "", str(line_text or "")))
    min_plausible_span = max(0.45, min(1.8, char_count * 0.045))
    mean_prob = float(np.mean(tok_probs)) if tok_probs else 0.0
    is_valid = (
        active_span >= min_plausible_span
        and nonzero_ratio >= 0.35
        and (mean_prob >= 0.14 or (mean_prob >= 0.09 and active_span >= min_plausible_span * 1.4))
    )

    return {
        "start_rel": line_start_rel,
        "end_rel": line_end_rel,
        "prob": mean_prob,
        "active_span": active_span,
        "is_valid": is_valid,
    }


def align_token_batch(
    whisper_model,
    tokenizer,
    features,
    seek_sec,
    content_frames,
    line_token_lists,
    line_texts,
    max_batch_tokens=120,
):
    """Encode a 30s window at seek_sec and DTW-align up to max_batch_tokens of upcoming lines."""
    from faster_whisper.audio import pad_or_trim

    frames_per_second = float(whisper_model.frames_per_second)
    time_per_frame = float(whisper_model.feature_extractor.time_per_frame)
    nb_max_frames = int(whisper_model.feature_extractor.nb_max_frames)
    tokens_per_second = float(whisper_model.tokens_per_second)

    seek_frame = max(0, min(content_frames - 1, int(round(seek_sec * frames_per_second))))
    segment_size = min(nb_max_frames, content_frames - seek_frame)
    chunk_dur = float(segment_size * time_per_frame)

    mel_slice = features[:, seek_frame : seek_frame + segment_size]
    mel_padded = pad_or_trim(mel_slice)
    encoder_output = whisper_model.encode(mel_padded)

    batch_tokens = []
    spans = []
    for toks, text in zip(line_token_lists, line_texts):
        if not toks:
            toks = tokenizer.encode(" ") or [tokenizer.eot - 1]
        if len(toks) > 380:
            toks = toks[:380]
        if batch_tokens and len(batch_tokens) + len(toks) > max_batch_tokens:
            break
        start_idx = len(batch_tokens)
        batch_tokens.extend(toks)
        spans.append((start_idx, len(batch_tokens), text))

    results = whisper_model.model.align(
        encoder_output,
        tokenizer.sot_sequence,
        [batch_tokens],
        segment_size,
        median_filter_width=7,
    )
    result = results[0]
    alignments = result.alignments
    text_token_probs = result.text_token_probs

    if not alignments:
        return chunk_dur, [
            {"start_rel": 0.0, "end_rel": 0.0, "prob": 0.0, "active_span": 0.0, "is_valid": False}
            for _ in spans
        ]

    text_indices = np.array([pair[0] for pair in alignments], dtype=np.int64)
    time_indices = np.array([pair[1] for pair in alignments], dtype=np.float64)
    jumps = np.pad(np.diff(text_indices), (1, 0), constant_values=1).astype(bool)
    jump_times = time_indices[jumps] / tokens_per_second

    aligned_lines = []
    for tok_s, tok_e, line_text in spans:
        tok_starts = []
        tok_ends = []
        tok_probs = []
        for idx in range(tok_s, tok_e):
            t_s = float(jump_times[idx]) if idx < len(jump_times) else float(jump_times[-1])
            t_e = float(jump_times[idx + 1]) if (idx + 1) < len(jump_times) else float(min(chunk_dur, t_s + 0.22))
            if t_e < t_s:
                t_e = t_s
            p = float(text_token_probs[idx]) if idx < len(text_token_probs) else 0.0
            tok_starts.append(t_s)
            tok_ends.append(t_e)
            tok_probs.append(p)

        aligned_lines.append(extract_dense_line_bounds(tok_starts, tok_ends, tok_probs, line_text))

    return chunk_dur, aligned_lines


def _summarize_trace_batch(aligned_batch, line_cursor, limit=3):
    """Build a compact snapshot of the top aligned batch items for diagnostic traces."""
    snapshot = []
    for offset in range(min(limit, len(aligned_batch or []))):
        item = aligned_batch[offset]
        snapshot.append(
            {
                "idx": line_cursor + offset,
                "start_rel": round(float(item["start_rel"]), 3),
                "end_rel": round(float(item["end_rel"]), 3),
                "prob": round(float(item["prob"]), 3),
                "active_span": round(float(item["active_span"]), 3),
                "is_valid": bool(item["is_valid"]),
            }
        )
    return snapshot


def refine_long_interlude_boundaries(
    whisper_model,
    tokenizer,
    features,
    content_frames,
    duration,
    all_line_tokens,
    clean_lines,
    results,
    gap_threshold=10.0,
    low_conf_threshold=0.45,
    trace_events=None,
):
    """Re-probe weak lines stranded before long instrumental gaps from the end of the gap backwards."""
    for i in range(len(results) - 2, -1, -1):
        curr = results[i]
        nxt = results[i + 1]
        if curr is None or nxt is None:
            continue
        gap_sec = nxt["start"] - curr["end"]
        if gap_sec < gap_threshold:
            continue
        if curr["confidence"] >= low_conf_threshold:
            continue

        prev_end = 0.0
        for p_idx in range(i - 1, -1, -1):
            if results[p_idx] is not None:
                prev_end = results[p_idx]["end"]
                break
        probe_seek = max(prev_end, nxt["start"] - 12.0)
        if probe_seek >= nxt["start"] - 1.5 or probe_seek >= duration - 2.0:
            continue

        _, probe_batch = align_token_batch(
            whisper_model,
            tokenizer,
            features,
            probe_seek,
            content_frames,
            all_line_tokens[i : i + 3],
            clean_lines[i : i + 3],
        )
        if not probe_batch:
            continue

        p0 = probe_batch[0]
        cand_start = probe_seek + p0["start_rel"]
        cand_end = probe_seek + max(p0["end_rel"], p0["start_rel"] + 0.4)
        applied = bool(
            p0["is_valid"]
            and p0["prob"] > curr["confidence"] + 0.12
            and cand_start >= prev_end - 0.3
            and cand_start < nxt["start"] - 0.3
            and (nxt["start"] - cand_end) < 6.0
        )
        if trace_events is not None:
            trace_events.append(
                {
                    "event": "interlude_refine",
                    "line_idx": i,
                    "gap_sec": round(float(gap_sec), 3),
                    "old_start": curr["start"],
                    "old_prob": curr["confidence"],
                    "new_start": round(float(cand_start), 3),
                    "new_prob": round(float(p0["prob"]), 3),
                    "applied": applied,
                }
            )
        if applied:
            curr["start"] = round(max(prev_end, cand_start), 3)
            curr["end"] = round(min(nxt["start"], max(cand_end, curr["start"] + 0.4)), 3)
            curr["confidence"] = round(p0["prob"], 3)


def forced_align_lyrics(
    whisper_model,
    audio_input,
    official_lines,
    language=None,
    progress_start=0.1,
    progress_end=0.98,
    device_label=None,
    emit_fn=None,
    trace_events=None,
):
    """Run sliding-window DTW Forced Alignment over official_lines on 16kHz audio or audio file path."""
    from faster_whisper.audio import decode_audio
    from faster_whisper.tokenizer import Tokenizer

    clean_lines = [str(line or "").strip() for line in (official_lines or []) if str(line or "").strip()]
    resolved_language = language or detect_language_from_lyrics(clean_lines)
    if not clean_lines:
        return [], resolved_language

    if isinstance(audio_input, np.ndarray):
        audio_16k = audio_input.astype(np.float32, copy=False)
    else:
        audio_16k = decode_audio(str(audio_input), sampling_rate=16000).astype(np.float32, copy=False)

    duration = float(len(audio_16k) / 16000.0)
    if duration <= 0.0:
        return [], resolved_language

    features = whisper_model.feature_extractor(audio_16k)
    content_frames = int(features.shape[-1] - 1)
    if content_frames <= 1:
        return [], resolved_language

    tokenizer = Tokenizer(
        whisper_model.hf_tokenizer,
        whisper_model.model.is_multilingual,
        task="transcribe",
        language=resolved_language,
    )

    all_line_tokens = [tokenizer.encode(" " + line) for line in clean_lines]
    total_lines = len(clean_lines)
    if trace_events is not None:
        trace_events.append(
            {
                "event": "init",
                "total_lines": total_lines,
                "duration": round(duration, 3),
                "language": resolved_language,
            }
        )
    results = [None] * total_lines
    line_cursor = 0
    seek_sec = 0.0
    recentered_cursor = -1
    probed_cursor = -1
    consecutive_soft_skips = 0
    last_emitted_pct = progress_start
    max_iters = max(80, total_lines * 8)

    for loop_iter in range(max_iters):
        if line_cursor >= total_lines or seek_sec >= duration - 0.5:
            break

        upcoming_tokens = all_line_tokens[line_cursor:]
        upcoming_texts = clean_lines[line_cursor:]
        chunk_dur, aligned_batch = align_token_batch(
            whisper_model, tokenizer, features, seek_sec, content_frames, upcoming_tokens, upcoming_texts
        )
        if not aligned_batch or chunk_dur <= 0.5:
            if trace_events is not None:
                trace_events.append(
                    {
                        "event": "break_empty",
                        "iter": loop_iter,
                        "line_cursor": line_cursor,
                        "seek_sec": round(seek_sec, 3),
                        "chunk_dur": round(chunk_dur, 3),
                        "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                    }
                )
            break

        s0_rel = aligned_batch[0]["start_rel"]
        near_audio_end = (seek_sec + chunk_dur) >= (duration - 0.8)

        # 0. Soft-Skip lookahead: avoid head-of-line lock when batch[0] fails but subsequent lines lock cleanly
        if (
            (not aligned_batch[0]["is_valid"])
            and len(aligned_batch) >= 2
            and consecutive_soft_skips < 2
        ):
            b1 = aligned_batch[1]
            strong_two = (
                len(aligned_batch) >= 3
                and b1["is_valid"]
                and aligned_batch[2]["is_valid"]
                and b1["start_rel"] < chunk_dur - 2.0
                and (aligned_batch[2]["start_rel"] - b1["end_rel"]) < 5.0
                and max(b1["prob"], aligned_batch[2]["prob"]) >= 0.22
            )
            strong_one = (
                b1["is_valid"]
                and b1["prob"] >= 0.35
                and b1["start_rel"] < chunk_dur - 2.0
            )
            if strong_two or strong_one:
                if (
                    b1["start_rel"] > 10.0
                    and recentered_cursor != line_cursor
                    and (seek_sec + b1["start_rel"] - 4.0) < (duration - 4.0)
                ):
                    next_seek = max(0.0, seek_sec + b1["start_rel"] - 4.0)
                    if trace_events is not None:
                        trace_events.append(
                            {
                                "event": "recenter",
                                "iter": loop_iter,
                                "line_cursor": line_cursor,
                                "seek_sec": round(seek_sec, 3),
                                "chunk_dur": round(chunk_dur, 3),
                                "next_seek_sec": round(next_seek, 3),
                                "reason": "soft_skip_recenter",
                                "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                            }
                        )
                    recentered_cursor = line_cursor
                    seek_sec = next_seek
                    continue

                next_seek = (
                    max(0.0, min(duration - 1.5, seek_sec + b1["start_rel"] - 2.0))
                    if b1["start_rel"] > 2.0
                    else seek_sec
                )
                if trace_events is not None:
                    trace_events.append(
                        {
                            "event": "soft_skip",
                            "iter": loop_iter,
                            "line_cursor": line_cursor,
                            "seek_sec": round(seek_sec, 3),
                            "chunk_dur": round(chunk_dur, 3),
                            "next_seek_sec": round(next_seek, 3),
                            "consecutive_soft_skips": consecutive_soft_skips + 1,
                            "strong_two": strong_two,
                            "strong_one": strong_one,
                            "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                        }
                    )
                line_cursor += 1
                consecutive_soft_skips += 1
                seek_sec = next_seek
                continue

            # 0b. 2-line lookahead Soft-Skip when both batch[0] and batch[1] fail but batch[2] is a strong anchor
            if (
                len(aligned_batch) >= 3
                and consecutive_soft_skips == 0
                and (not b1["is_valid"])
                and aligned_batch[2]["is_valid"]
                and aligned_batch[2]["prob"] >= 0.35
                and aligned_batch[2]["start_rel"] < chunk_dur - 2.0
            ):
                b2 = aligned_batch[2]
                if (
                    b2["start_rel"] > 10.0
                    and recentered_cursor != line_cursor
                    and (seek_sec + b2["start_rel"] - 6.0) < (duration - 4.0)
                ):
                    next_seek = max(0.0, seek_sec + b2["start_rel"] - 6.0)
                    if trace_events is not None:
                        trace_events.append(
                            {
                                "event": "recenter",
                                "iter": loop_iter,
                                "line_cursor": line_cursor,
                                "seek_sec": round(seek_sec, 3),
                                "chunk_dur": round(chunk_dur, 3),
                                "next_seek_sec": round(next_seek, 3),
                                "reason": "soft_skip_2_recenter",
                                "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                            }
                        )
                    recentered_cursor = line_cursor
                    seek_sec = next_seek
                    continue

                next_seek = (
                    max(0.0, min(duration - 1.5, seek_sec + b2["start_rel"] - 2.0))
                    if b2["start_rel"] > 2.0
                    else seek_sec
                )
                if trace_events is not None:
                    trace_events.append(
                        {
                            "event": "soft_skip_2",
                            "iter": loop_iter,
                            "line_cursor": line_cursor,
                            "seek_sec": round(seek_sec, 3),
                            "chunk_dur": round(chunk_dur, 3),
                            "next_seek_sec": round(next_seek, 3),
                            "consecutive_soft_skips": 2,
                            "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                        }
                    )
                line_cursor += 2
                consecutive_soft_skips = 2
                seek_sec = next_seek
                continue

        # 1. Skip collapsed/silent instrumental chunks without consuming lines
        if (not aligned_batch[0]["is_valid"]) or s0_rel >= chunk_dur - 1.5:
            if seek_sec + 8.0 < duration - 1.0:
                step = (
                    max(6.0, s0_rel - 2.0)
                    if (aligned_batch[0]["prob"] >= 0.14 and s0_rel >= chunk_dur - 2.0)
                    else 8.0
                )
                next_seek = min(duration - 1.5, seek_sec + step)
                if trace_events is not None:
                    trace_events.append(
                        {
                            "event": "skip",
                            "iter": loop_iter,
                            "line_cursor": line_cursor,
                            "seek_sec": round(seek_sec, 3),
                            "chunk_dur": round(chunk_dur, 3),
                            "next_seek_sec": round(next_seek, 3),
                            "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                        }
                    )
                seek_sec = next_seek
                continue
            if trace_events is not None:
                trace_events.append(
                    {
                        "event": "break_unaligned",
                        "iter": loop_iter,
                        "line_cursor": line_cursor,
                        "seek_sec": round(seek_sec, 3),
                        "chunk_dur": round(chunk_dur, 3),
                        "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                    }
                )
            break

        # 2. Giant-gap re-center verification probe (prevents intro/interlude line-0 drag-back)
        if (
            len(aligned_batch) >= 2
            and aligned_batch[0]["is_valid"]
            and aligned_batch[1]["is_valid"]
            and (aligned_batch[1]["start_rel"] - aligned_batch[0]["end_rel"]) >= 5.0
            and probed_cursor != line_cursor
        ):
            probed_cursor = line_cursor
            probe_seek = max(seek_sec + 2.0, seek_sec + aligned_batch[1]["start_rel"] - 8.5)
            if probe_seek < duration - 4.0:
                _probe_dur, probe_batch = align_token_batch(
                    whisper_model, tokenizer, features, probe_seek, content_frames, upcoming_tokens, upcoming_texts
                )
                if (
                    probe_batch
                    and probe_batch[0]["is_valid"]
                    and (len(probe_batch) < 2 or (probe_batch[1]["start_rel"] - probe_batch[0]["end_rel"]) < 4.5)
                    and probe_batch[0]["prob"] >= max(0.16, aligned_batch[0]["prob"] * 0.65)
                ):
                    if trace_events is not None:
                        trace_events.append(
                            {
                                "event": "probe_recenter",
                                "iter": loop_iter,
                                "line_cursor": line_cursor,
                                "seek_sec": round(seek_sec, 3),
                                "chunk_dur": round(chunk_dur, 3),
                                "probe_seek": round(probe_seek, 3),
                                "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                            }
                        )
                    seek_sec = probe_seek
                    recentered_cursor = line_cursor
                    continue

        # 3. Re-center verse cleanly inside the 30s window
        if s0_rel > 10.0 and recentered_cursor != line_cursor and (seek_sec + s0_rel - 2.0) < (duration - 4.0):
            next_seek = max(0.0, seek_sec + s0_rel - 2.0)
            if trace_events is not None:
                trace_events.append(
                    {
                        "event": "recenter",
                        "iter": loop_iter,
                        "line_cursor": line_cursor,
                        "seek_sec": round(seek_sec, 3),
                        "chunk_dur": round(chunk_dur, 3),
                        "next_seek_sec": round(next_seek, 3),
                        "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                    }
                )
            recentered_cursor = line_cursor
            seek_sec = next_seek
            continue

        # 4. Accept consecutive valid lines ending cleanly within this chunk
        accepted = []
        for m, item in enumerate(aligned_batch):
            if not item["is_valid"]:
                break
            global_idx = line_cursor + m
            is_final_song_line = (global_idx == total_lines - 1)
            finishes_cleanly = (item["end_rel"] < chunk_dur - 1.5) or is_final_song_line or near_audio_end
            if not finishes_cleanly:
                break
            if m > 0:
                gap_from_prev = item["start_rel"] - accepted[-1]["end_rel"]
                if gap_from_prev >= 5.0:
                    break
            accepted.append(item)

        used_fallback_advance = False
        if not accepted:
            if recentered_cursor == line_cursor or near_audio_end:
                if aligned_batch[0]["is_valid"]:
                    accepted = [aligned_batch[0]]
                    used_fallback_advance = True
                else:
                    if trace_events is not None:
                        trace_events.append(
                            {
                                "event": "break_unaligned",
                                "iter": loop_iter,
                                "line_cursor": line_cursor,
                                "seek_sec": round(seek_sec, 3),
                                "chunk_dur": round(chunk_dur, 3),
                                "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                            }
                        )
                    break
            else:
                next_seek = min(duration - 1.5, seek_sec + max(5.0, min(14.0, chunk_dur * 0.45)))
                if trace_events is not None:
                    trace_events.append(
                        {
                            "event": "recenter",
                            "iter": loop_iter,
                            "line_cursor": line_cursor,
                            "seek_sec": round(seek_sec, 3),
                            "chunk_dur": round(chunk_dur, 3),
                            "next_seek_sec": round(next_seek, 3),
                            "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                        }
                    )
                recentered_cursor = line_cursor
                seek_sec = next_seek
                continue

        for m, item in enumerate(accepted):
            g_idx = line_cursor + m
            start_abs = seek_sec + item["start_rel"]
            end_abs = seek_sec + max(item["end_rel"], item["start_rel"] + 0.4)
            results[g_idx] = {
                "type": "segment",
                "id": f"align_{g_idx + 1:03d}",
                "start": round(max(0.0, min(duration - 0.2, start_abs)), 3),
                "end": round(max(0.2, min(duration, end_abs)), 3),
                "text": clean_lines[g_idx],
                "confidence": round(item["prob"], 3),
            }

        last_end_abs = results[line_cursor + len(accepted) - 1]["end"]
        next_seek = max(seek_sec + 0.5, last_end_abs - 0.5)
        if trace_events is not None:
            trace_events.append(
                {
                    "event": "fallback_advance" if used_fallback_advance else "accept",
                    "iter": loop_iter,
                    "line_cursor": line_cursor,
                    "seek_sec": round(seek_sec, 3),
                    "chunk_dur": round(chunk_dur, 3),
                    "accepted_count": len(accepted),
                    "next_seek_sec": round(next_seek, 3),
                    "batch": _summarize_trace_batch(aligned_batch, line_cursor),
                }
            )
        line_cursor += len(accepted)
        consecutive_soft_skips = 0
        seek_sec = next_seek

        if emit_fn is not None and total_lines > 0:
            ratio = max(0.0, min(1.0, line_cursor / total_lines))
            mapped_pct = progress_start + (progress_end - progress_start) * ratio
            if mapped_pct - last_emitted_pct >= 0.03 or line_cursor >= total_lines:
                last_emitted_pct = mapped_pct
                progress_payload = {
                    "type": "progress",
                    "stage": "aligning",
                    "percent": round(mapped_pct, 3),
                }
                if device_label:
                    progress_payload["deviceLabel"] = device_label
                emit_fn(progress_payload)

    refine_long_interlude_boundaries(
        whisper_model,
        tokenizer,
        features,
        content_frames,
        duration,
        all_line_tokens,
        clean_lines,
        results,
        trace_events=trace_events,
    )

    # Monotonic enforcement & proportional fallback for any unaligned tail
    prev_end = 0.0
    i = 0
    while i < total_lines:
        if results[i] is not None:
            s = max(prev_end, results[i]["start"])
            if s > duration - 0.2:
                s = max(0.0, duration - 0.4)
            e = max(s + 0.4, min(duration, results[i]["end"]))
            results[i]["start"] = round(s, 3)
            results[i]["end"] = round(e, 3)
            prev_end = results[i]["end"]
            i += 1
        else:
            start_none = i
            while i < total_lines and results[i] is None:
                i += 1
            count = i - start_none
            has_next_anchor = (i < total_lines and results[i] is not None)
            if has_next_anchor:
                next_start = max(prev_end, min(duration, results[i]["start"]))
                if prev_end == 0.0 or (next_start - prev_end) > count * 4.5:
                    span_start = max(prev_end, next_start - count * 2.5)
                else:
                    span_start = prev_end
                span_start = max(0.0, min(next_start, span_start))
                span_end = max(span_start, next_start)
                event_name = "soft_skip_interpolated"
            else:
                span_start = max(0.0, min(duration, prev_end))
                span_end = min(duration, span_start + count * 3.0)
                event_name = "unaligned_fallback"
            if trace_events is not None:
                trace_events.append(
                    {
                        "event": event_name,
                        "start_idx": start_none,
                        "end_idx": i - 1,
                        "count": count,
                        "span_start": round(span_start, 3),
                        "span_end": round(span_end, 3),
                    }
                )
            if has_next_anchor:
                step_dur = (span_end - span_start) / count if span_end > span_start else 0.0
                for offset, k in enumerate(range(start_none, i)):
                    s = round(min(next_start, span_start + offset * step_dur), 3)
                    e = round(min(next_start, max(s, span_start + (offset + 1) * step_dur)), 3)
                    results[k] = {
                        "type": "segment",
                        "id": f"align_{k + 1:03d}",
                        "start": s,
                        "end": e,
                        "text": clean_lines[k],
                        "confidence": 0.0,
                    }
                prev_end = max(prev_end, results[i - 1]["end"])
            else:
                step_dur = max(0.4, (span_end - span_start) / count)
                cursor = span_start
                for k in range(start_none, i):
                    s = round(min(max(0.0, duration - 0.4), cursor), 3)
                    e = round(min(duration, max(s, s + step_dur)), 3)
                    results[k] = {
                        "type": "segment",
                        "id": f"align_{k + 1:03d}",
                        "start": s,
                        "end": e,
                        "text": clean_lines[k],
                        "confidence": 0.0,
                    }
                    cursor = results[k]["end"]
                prev_end = cursor

    return results, resolved_language
