"""不依赖数据库的博客规则，预览和公开阅读共用此渲染入口。"""

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from markdown_it import MarkdownIt
from markdown_it.token import Token

from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException


class BlogMarkdown(MarkdownIt):
    def validateLink(self, url: str) -> bool:  # noqa: N802
        try:
            parsed = urlsplit(url)
        except ValueError:
            return False
        return (
            super().validateLink(url)
            and parsed.scheme.lower() in {"", "https", "http", "mailto"}
            and not url.startswith("//")
            and "\\" not in url
            and not any(ord(char) < 32 or ord(char) == 127 for char in url)
        )


@dataclass(frozen=True)
class RenderedMarkdown:
    html: str
    image_paths: frozenset[str]
    summary: str = ""
    post_links: frozenset[str] = frozenset()

    def with_dimensions(self, sizes: dict[str, tuple[int, int]]) -> str:
        """只为渲染器生成且与受控资产精确匹配的图片补充尺寸。"""

        def sized(match: re.Match[str]) -> str:
            size = sizes.get(match[1])
            if not size:
                return match[0]
            return f'{match[0]} width="{size[0]}" height="{size[1]}"'

        return re.sub(r'<img src="([^"]+)"', sized, self.html)


def markdown_parser() -> BlogMarkdown:
    parser = BlogMarkdown("commonmark", {"html": False, "maxNesting": 20})
    parser.enable("table").enable("strikethrough")
    return parser


def extract_summary(tokens: list[Token]) -> str:
    """提取正文可见文字，保留链接文案及行内术语，不收录标题、图片和代码块。"""
    paragraphs: list[str] = []
    length = 0
    for index, token in enumerate(tokens):
        if token.type != "inline" or (index and tokens[index - 1].type == "heading_open"):
            continue
        text = "".join(
            part.content if part.type in {"text", "code_inline"} else " "
            for part in token.children or []
            if part.type in {"text", "code_inline", "softbreak", "hardbreak"}
        )
        text = " ".join(text.split())
        if text:
            length += len(text) + int(bool(paragraphs))
            paragraphs.append(text)
            if length > 200:
                break
    excerpt = " ".join(paragraphs)
    if len(excerpt) <= 200:
        return excerpt
    end = 0
    for match in re.finditer(r"[。！？!?]+[”’」』]*|\.(?=\s)", excerpt[:201]):
        if 150 <= match.end() <= 200:
            end = match.end()
    return excerpt[:end] if end else excerpt[:199].rstrip() + "…"


def _fixed_anchors(tokens: list[Token]) -> None:
    """只识别章节末尾的纯文本标记，保留代码、链接和图片中的字面内容。"""
    used: set[str] = set()
    counters: dict[str, int] = {}
    for index, heading in enumerate(tokens):
        if heading.type != "heading_open" or heading.tag not in {"h2", "h3"}:
            continue
        children = tokens[index + 1].children
        if not children or children[-1].type != "text":
            continue
        tail = children[-1]
        marker = re.search(r"\s+\{#([a-z][a-z0-9-]{0,79})\}\s*$", tail.content)
        if not marker:
            continue
        base = f"section-{marker[1]}"
        anchor = base
        suffix = counters.get(base, 2)
        while anchor in used:
            anchor = f"{base}-{suffix}"
            suffix += 1
        counters[base] = suffix
        used.add(anchor)
        heading.attrSet("id", anchor)
        tail.content = tail.content[: marker.start()]


def render_markdown(markdown: str, *, upload_base_url: str, include_summary: bool = False) -> RenderedMarkdown:
    parser = markdown_parser()
    tokens = parser.parse(markdown)
    paths: set[str] = set()
    links: set[str] = set()
    pending: list[Token] = list(tokens)
    prefix = upload_base_url.rstrip("/") + "/article/"
    while pending:
        token = pending.pop()
        pending.extend(token.children or [])
        if token.type == "link_open":
            link = re.fullmatch(r"/posts/([a-z0-9-]{1,120})(?:[?#].*)?", str(token.attrGet("href")))
            if link:
                links.add(link[1])
        if token.type in {"heading_open", "heading_close"} and token.tag == "h1":
            token.tag = "h2"
        if token.type == "image":
            source = str(token.attrGet("src") or "")
            parsed = urlsplit(source)
            if (
                not source.startswith(prefix)
                or parsed.scheme
                or parsed.netloc
                or parsed.query
                or parsed.fragment
                or ".." in source
                or "%" in source
                or "\\" in source
            ):
                raise AppException(
                    status_code=422, code=ErrorCode.BLOG_MEDIA_INVALID, message="正文图片须使用本站上传的文章图片路径"
                )
            # 正文插图默认启用原生懒加载与异步解码，避免长文首屏并发拉取全部屏外图片。
            token.attrSet("loading", "lazy")
            token.attrSet("decoding", "async")
            paths.add(source)
    if len(paths) > 100:
        raise AppException(
            status_code=422, code=ErrorCode.BLOG_MEDIA_INVALID, message="每篇文章最多引用 100 张正文图片"
        )
    _fixed_anchors(tokens)
    summary = extract_summary(tokens) if include_summary else ""
    # 仅将独占段落的图片标题显示为图注，交给文本令牌转义，不拼接原始 HTML。
    for index, block in enumerate(tokens):
        if (
            block.type != "inline"
            or not block.children
            or len(block.children) != 1
            or block.children[0].type != "image"
            or not index
            or tokens[index - 1].type != "paragraph_open"
            or tokens[index - 1].hidden
            or index + 1 >= len(tokens)
            or tokens[index + 1].type != "paragraph_close"
        ):
            continue
        caption = block.children[0].attrGet("title")
        if isinstance(caption, str) and caption.strip():
            tokens[index - 1].tag = tokens[index + 1].tag = "figure"
            block.children.extend(
                [
                    Token("figcaption_open", "figcaption", 1),
                    Token("text", "", 0, content=caption),
                    Token("figcaption_close", "figcaption", -1),
                ]
            )
    return RenderedMarkdown(
        parser.renderer.render(tokens, parser.options, {}),
        frozenset(paths),
        summary,
        frozenset(links),
    )


def publication_range(start: date | None, end: date | None) -> tuple[datetime | None, datetime | None]:
    shanghai = ZoneInfo("Asia/Shanghai")
    try:
        return (
            datetime.combine(start, time.min, shanghai).astimezone(UTC) if start else None,
            datetime.combine(end + timedelta(days=1), time.min, shanghai).astimezone(UTC) if end else None,
        )
    except OverflowError as exc:
        raise AppException(status_code=422, code=ErrorCode.VALIDATION_ERROR, message="日期超出支持范围") from exc


def confirmation_digest(snapshot: object) -> str:
    return hashlib.sha256(json.dumps(snapshot, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def require_revision(actual: int, expected: int) -> None:
    if actual != expected:
        raise AppException(
            status_code=412, code=ErrorCode.BLOG_REVISION_MISMATCH, message="内容已发生变化，请保留输入并重新加载后确认"
        )


def require_lifecycle(*, is_deleted: bool, expect_deleted: bool) -> None:
    if is_deleted != expect_deleted:
        raise AppException(status_code=409, code=ErrorCode.STATE_CONFLICT, message="文章状态已变化，请刷新列表")
