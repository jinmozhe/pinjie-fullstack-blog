"""不依赖数据库的网址标识提炼与去重规则。"""

from __future__ import annotations

import math
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from typing import Literal

import jieba_pyfast
from pypinyin import Style, lazy_pinyin

SlugTarget = Literal["posts", "categories", "tags"]

MAX_SLUG_LENGTH = 120
POST_BASE_MAX_LENGTH = 55
POST_EXPAND_MAX_LENGTH = 90
POST_BASE_TOKEN_LIMIT = 4
TAXONOMY_BASE_MAX_LENGTH = 40
TAXONOMY_EXPAND_MAX_LENGTH = 90
SUFFIX_PREFIX_RESERVE = 10

_ASCII_WORD_RE = re.compile(r"^[a-z0-9]+$")
_HAN_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_TECH_DOT_WORD_RE = re.compile(r"(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+)(?![A-Za-z0-9])")
_HYPHEN_COLLAPSE_RE = re.compile(r"-+")
_ASCII_OR_HAN_CHUNK_RE = re.compile(r"[A-Za-z0-9]+|[\u3400-\u4dbf\u4e00-\u9fff]+")

# 标题与名称中常见的低信息量虚词与泛用词，保留核心实体与技术名词。
_STOP_WORDS: frozenset[str] = frozenset(
    {
        "的",
        "了",
        "和",
        "与",
        "及",
        "或",
        "在",
        "中",
        "从",
        "把",
        "被",
        "对",
        "将",
        "让",
        "给",
        "向",
        "为",
        "由",
        "以",
        "用",
        "于",
        "而",
        "并",
        "且",
        "到",
        "是",
        "有",
        "也",
        "都",
        "就",
        "不",
        "很",
        "更",
        "最",
        "之",
        "这",
        "那",
        "个",
        "些",
        "使用",
        "如何",
        "怎么",
        "怎样",
        "为什么",
        "什么",
        "哪些",
        "关于",
        "基于",
        "通过",
        "一文",
        "一篇",
        "一个",
        "一些",
        "我们",
        "你的",
        "我的",
        "自己",
        "浅谈",
        "深入",
        "带你",
        "教你",
        "the",
        "a",
        "an",
        "and",
        "or",
        "of",
        "to",
        "in",
        "on",
        "for",
        "with",
        "by",
        "from",
        "at",
        "as",
        "is",
        "are",
        "be",
        "how",
        "what",
        "why",
        "about",
        "using",
    }
)


@dataclass(frozen=True, slots=True)
class _ScoredToken:
    """保留原标题顺序与信息量分数的候选词项。"""

    order: int
    slug_part: str
    score: float
    is_stop: bool


@lru_cache(maxsize=1)
def _tokenizer() -> jieba_pyfast.Tokenizer:
    """懒加载分词器实例，避免模块导入阶段产生词典加载副作用。"""
    return jieba_pyfast.Tokenizer()


def _normalize_text(value: str) -> str:
    """将全角字符和兼容连字符规整为标准形式，便于统一分词与清洗。"""
    normalized = unicodedata.normalize("NFKC", value.strip())
    for dash in ("\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2212", "\uff0d"):
        normalized = normalized.replace(dash, "-")
    return normalized


def _strip_latin_accents(text: str) -> str:
    """移除拉丁字母附加重音符，保留基础 ASCII 字母数字与汉字。"""
    result: list[str] = []
    for char in text:
        if ord(char) < 128 or _HAN_RE.match(char):
            result.append(char)
            continue
        decomposed = unicodedata.normalize("NFKD", char)
        filtered = "".join(item for item in decomposed if unicodedata.category(item) != "Mn")
        result.append(filtered)
    return "".join(result)


def _token_to_slug_part(token: str) -> str:
    """将单个词组转换为纯小写字母数字串，词组内部不插入连字符。"""
    cleaned = _strip_latin_accents(token)
    parts: list[str] = []
    for chunk in _ASCII_OR_HAN_CHUNK_RE.findall(cleaned):
        if _HAN_RE.search(chunk):
            syllables = lazy_pinyin(chunk, style=Style.NORMAL, errors="ignore")
            joined = "".join(_NON_ALNUM_RE.sub("", item.lower()) for item in syllables)
            if joined:
                parts.append(joined)
        else:
            lowered = _NON_ALNUM_RE.sub("", chunk.lower())
            if lowered:
                parts.append(lowered)
    return "".join(parts)


def _extract_scored_tokens(text: str) -> list[_ScoredToken]:
    """分词、过滤标点并结合词典词频计算每个词的信息量权重。"""
    # 先合并形如 Next.js / Node.js 的英文点分技术词，避免被切碎。
    prepared = _TECH_DOT_WORD_RE.sub(lambda match: match.group(1).replace(".", ""), text)
    tokenizer = _tokenizer()
    raw_words = list(tokenizer.cut(prepared))
    freq_map: dict[str, int] = tokenizer.FREQ
    total_freq = max(int(tokenizer.total), 1)

    tokens: list[_ScoredToken] = []
    seen_parts: set[str] = set()
    for index, raw in enumerate(raw_words):
        word = raw.strip()
        if not word:
            continue
        slug_part = _token_to_slug_part(word)
        if not slug_part or slug_part in seen_parts:
            continue
        seen_parts.add(slug_part)

        lowered = word.lower()
        is_stop = lowered in _STOP_WORDS
        freq = int(freq_map.get(word, 0))
        idf = math.log((total_freq + 1) / (freq + 1))

        # 英文技术词和双字及以上中文实词优先级更高，纯短数字略微降权。
        bonus = 0.0
        if _ASCII_WORD_RE.match(slug_part) and not _HAN_RE.search(word):
            if slug_part.isdigit():
                bonus = 0.2 if len(slug_part) == 4 else -1.5
            else:
                bonus = 2.0
        elif len(word) >= 2:
            bonus = 0.6

        tokens.append(_ScoredToken(order=index, slug_part=slug_part, score=idf + bonus, is_stop=is_stop))
    return tokens


def _join_tokens(tokens: list[_ScoredToken], *, separator: str, max_length: int) -> str:
    """按原标题语序拼接词组，超长时按完整词边界裁剪。"""
    ordered = sorted(tokens, key=lambda item: item.order)
    kept: list[str] = []
    current_length = 0
    for item in ordered:
        part = item.slug_part
        addition = len(part) if not kept else len(separator) + len(part)
        if kept and current_length + addition > max_length:
            continue
        if not kept and len(part) > max_length:
            part = part[:max_length]
        kept.append(part)
        current_length = sum(len(seg) for seg in kept) + len(separator) * max(len(kept) - 1, 0)
    return _normalize_slug(separator.join(kept), max_length=max_length)


def _normalize_slug(raw: str, *, max_length: int = MAX_SLUG_LENGTH) -> str:
    """清洗为严格满足 ^[a-z0-9]+(?:-[a-z0-9]+)*$ 且不超长的网址标识。"""
    cleaned = _HYPHEN_COLLAPSE_RE.sub("-", re.sub(r"[^a-z0-9-]+", "-", raw.lower())).strip("-")
    if len(cleaned) <= max_length:
        return cleaned
    return cleaned[:max_length].rstrip("-")


def _append_unique(target: list[str], candidate: str) -> None:
    if candidate and candidate not in target:
        target.append(candidate)


def build_post_slug_candidates(title: str) -> list[str]:
    """为文章生成带连字符的有序候选标识，优先精简核心词并按语义逐级扩展。"""
    normalized = _normalize_text(title)
    all_tokens = _extract_scored_tokens(normalized)
    if not all_tokens:
        return []

    core_tokens = [item for item in all_tokens if not item.is_stop]
    stop_tokens = [item for item in all_tokens if item.is_stop]
    primary_pool = core_tokens if core_tokens else all_tokens
    secondary_pool = stop_tokens if core_tokens else []

    ranked_primary = sorted(primary_pool, key=lambda item: (-item.score, item.order))
    ranked_secondary = sorted(secondary_pool, key=lambda item: (-item.score, item.order))

    # 基础候选：按权重取核心词（最多 4 个且在基础长度内），按原语序用连字符拼接。
    base_selected: list[_ScoredToken] = []
    for item in ranked_primary:
        if len(base_selected) >= POST_BASE_TOKEN_LIMIT:
            break
        trial = [*base_selected, item]
        joined = _join_tokens(trial, separator="-", max_length=POST_BASE_MAX_LENGTH)
        if (
            not base_selected
            or len(joined) <= POST_BASE_MAX_LENGTH
            and len(joined) > len(_join_tokens(base_selected, separator="-", max_length=POST_BASE_MAX_LENGTH))
        ):
            base_selected = trial

    candidates: list[str] = []
    base_slug = _join_tokens(base_selected, separator="-", max_length=POST_BASE_MAX_LENGTH)
    _append_unique(candidates, base_slug)

    # 语义扩展候选：若基础标识已存在，按权重逐个补入剩余实词，再补入停用词。
    selected_orders = {item.order for item in base_selected}
    current = list(base_selected)
    for extra in [*ranked_primary, *ranked_secondary]:
        if extra.order in selected_orders:
            continue
        selected_orders.add(extra.order)
        current.append(extra)
        expanded = _join_tokens(current, separator="-", max_length=POST_EXPAND_MAX_LENGTH)
        _append_unique(candidates, expanded)

    return candidates


def build_taxonomy_slug_candidates(name: str) -> list[str]:
    """为分类和标签生成候选标识；默认不加连字符，仅保留名称原本自带的连字符。"""
    normalized = _normalize_text(name)
    if not normalized:
        return []

    # 名称本身显式带有连字符时，按原始连字符分段保留，各段内部依然不额外插连字符。
    if "-" in normalized:
        segments = [segment.strip() for segment in normalized.split("-") if segment.strip()]
        segment_parts: list[str] = []
        for segment in segments:
            tokens = _extract_scored_tokens(segment)
            if not tokens:
                continue
            core = [item for item in tokens if not item.is_stop]
            chosen = core if core else tokens
            part = _join_tokens(chosen, separator="", max_length=TAXONOMY_EXPAND_MAX_LENGTH)
            if part:
                segment_parts.append(part)
        if not segment_parts:
            return []
        candidates: list[str] = []
        _append_unique(candidates, _normalize_slug("-".join(segment_parts), max_length=TAXONOMY_EXPAND_MAX_LENGTH))
        # 若停用词被过滤掉，完整保留每段原词作为语义扩展候选。
        full_parts: list[str] = []
        for segment in segments:
            tokens = _extract_scored_tokens(segment)
            part = _join_tokens(tokens, separator="", max_length=TAXONOMY_EXPAND_MAX_LENGTH)
            if part:
                full_parts.append(part)
        if full_parts:
            _append_unique(candidates, _normalize_slug("-".join(full_parts), max_length=TAXONOMY_EXPAND_MAX_LENGTH))
        return candidates

    # 名称不带连字符时，直接连拼词组不加连字符；超长名称按权重先取核心词再语义扩展。
    all_tokens = _extract_scored_tokens(normalized)
    if not all_tokens:
        return []

    core_tokens = [item for item in all_tokens if not item.is_stop]
    stop_tokens = [item for item in all_tokens if item.is_stop]
    primary_pool = core_tokens if core_tokens else all_tokens
    secondary_pool = stop_tokens if core_tokens else []

    candidates = []
    full_primary = _join_tokens(primary_pool, separator="", max_length=TAXONOMY_EXPAND_MAX_LENGTH)
    if len(full_primary) <= TAXONOMY_BASE_MAX_LENGTH:
        _append_unique(candidates, full_primary)
    else:
        ranked_primary = sorted(primary_pool, key=lambda item: (-item.score, item.order))
        selected: list[_ScoredToken] = []
        for item in ranked_primary:
            trial = [*selected, item]
            joined = _join_tokens(trial, separator="", max_length=TAXONOMY_BASE_MAX_LENGTH)
            if not selected or len(joined) > len(
                _join_tokens(selected, separator="", max_length=TAXONOMY_BASE_MAX_LENGTH)
            ):
                selected = trial
        _append_unique(candidates, _join_tokens(selected, separator="", max_length=TAXONOMY_BASE_MAX_LENGTH))
        selected_orders = {item.order for item in selected}
        current = list(selected)
        for extra in ranked_primary:
            if extra.order in selected_orders:
                continue
            selected_orders.add(extra.order)
            current.append(extra)
            _append_unique(candidates, _join_tokens(current, separator="", max_length=TAXONOMY_EXPAND_MAX_LENGTH))

    if secondary_pool:
        current_all = list(primary_pool)
        for extra in sorted(secondary_pool, key=lambda item: (-item.score, item.order)):
            current_all.append(extra)
            _append_unique(candidates, _join_tokens(current_all, separator="", max_length=TAXONOMY_EXPAND_MAX_LENGTH))

    return candidates


def build_slug_candidates(source: str, *, target: SlugTarget) -> list[str]:
    """按资源类型分派网址标识候选生成规则。"""
    if target == "posts":
        return build_post_slug_candidates(source)
    return build_taxonomy_slug_candidates(source)


def slug_lookup_prefix(base_slug: str, *, target: SlugTarget) -> str:
    """计算用于单次数据库前缀查询的最小前缀，覆盖可能截断后的递增后缀。"""
    safe_limit = MAX_SLUG_LENGTH - SUFFIX_PREFIX_RESERVE
    trimmed = base_slug[:safe_limit].rstrip("-")
    if target == "posts" and len(base_slug) <= safe_limit:
        return f"{base_slug}-"
    return trimmed or base_slug


def pick_unique_slug(candidates: list[str], taken: set[str], *, target: SlugTarget) -> tuple[str, bool]:
    """从候选列表中优先挑选语义扩展结果，全部冲突时再执行数字递增去重。"""
    if not candidates:
        raise ValueError("候选标识列表不能为空")

    for index, candidate in enumerate(candidates):
        if candidate not in taken:
            return candidate, index > 0

    base = candidates[0]
    # 文章固定使用 -2/-3；分类和标签尽量不加连字符，但原标识自带连字符或以数字结尾时使用 -2/-3 避免歧义。
    use_hyphen = target == "posts" or "-" in base or base[-1].isdigit()
    separator = "-" if use_hyphen else ""

    counter = 2
    while True:
        suffix = f"{separator}{counter}"
        max_base_len = MAX_SLUG_LENGTH - len(suffix)
        prefix = base[:max_base_len].rstrip("-")
        if not prefix:
            prefix = "item"
            separator = "-" if target == "posts" else ""
            suffix = f"{separator}{counter}"
        candidate = f"{prefix}{suffix}"
        if candidate not in taken:
            return candidate, True
        counter += 1
