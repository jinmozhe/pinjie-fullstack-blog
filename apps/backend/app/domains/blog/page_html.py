"""单页面只接受正文片段。重建允许的 HTML，再由 HTML5 清洗器处理。"""

import re
from dataclasses import dataclass
from html import escape
from html.parser import HTMLParser
from typing import NoReturn
from urllib.parse import urlsplit

import nh3
import tinycss2

from app.core.error_codes import ErrorCode
from app.core.exceptions import AppException

TAGS = set(
    "section article header footer aside div span p h1 h2 h3 h4 h5 h6 a img figure figcaption "
    "br hr strong em b i s del ins u mark small sub sup time address blockquote q cite code pre kbd "
    "ul ol li dl dt dd table caption thead tbody tfoot tr th td details summary".split()
)
VOID = {"br", "hr", "img"}
ATTRS = {
    "*": {"style", "class", "id", "title", "lang", "dir", "aria-label"},
    "a": {"href", "target"},
    "img": {"src", "alt", "width", "height", "loading", "decoding"},
    "td": {"colspan", "rowspan"},
    "th": {"colspan", "rowspan", "scope"},
    "ol": {"start"},
    "time": {"datetime"},
    "details": {"open"},
}
PROPERTIES = set(
    "color background background-color font font-family font-size font-style font-weight line-height letter-spacing "
    "text-align text-decoration text-indent text-transform text-shadow white-space word-break overflow-wrap "
    "display flex flex-wrap flex-direction flex-flow flex-basis flex-grow flex-shrink align-items align-self "
    "align-content justify-content justify-items justify-self place-items order grid grid-template-columns "
    "grid-template-rows grid-column grid-row grid-auto-flow gap column-gap row-gap vertical-align "
    "width max-width min-width height min-height max-height aspect-ratio object-fit object-position "
    "border-collapse border-spacing border-radius box-shadow box-sizing opacity list-style-type "
    "overflow overflow-x overflow-y margin padding border border-color border-width border-style".split()
)
PROPERTIES.update(
    f"{key}-{side}" for key in ("margin", "padding", "border") for side in ("left", "right", "top", "bottom")
)
FUNCTIONS = set(
    "rgb rgba hsl hsla calc min max clamp repeat minmax fit-content linear-gradient radial-gradient".split()
)
SELECTOR = re.compile(
    r"(?:[a-z][a-z0-9-]*+|[.#][\w-]++|\*|:(?:first-child|last-child|hover|focus-visible|focus)|[ >])+"
)
SCOPE = "#single-page-body"


@dataclass(frozen=True)
class PageFragment:
    html: str
    summary: str
    images: frozenset[str]
    headings: int


def reject(line: int, reason: str) -> NoReturn:
    raise AppException(status_code=422, code=ErrorCode.VALIDATION_ERROR, message=f"HTML 第 {line} 行：{reason}")


def declarations(source: str, line: int) -> str:
    result = []
    for rule in tinycss2.parse_declaration_list(source, skip_comments=True, skip_whitespace=True):
        pos = line + rule.source_line - 1
        if rule.type != "declaration" or rule.lower_name not in PROPERTIES:
            reject(pos, f"不支持的 CSS 属性 {getattr(rule, 'name', '')}")
        value = tinycss2.serialize(rule.value).strip()
        # 允许数值、单位、颜色、字体及受限布局函数，不允许 URL、转义、变量及嵌套规则。
        if (
            len(value) > 1024
            or not re.fullmatch(r"""[\w\s.,%#+*/()'"\-]+""", value)
            or "/*" in value
            or "*/" in value
            or rule.important
            or any(fn.lower() not in FUNCTIONS for fn in re.findall(r"(?<![\w-])([\w-]+)\s*\(", value))
        ):
            reject(pos, f"{rule.name} 的值不受支持")
        result.append(f"{rule.lower_name}:{value}")
    return ";".join(result)


def stylesheet(source: str, line: int, *, nested: bool = False) -> str:
    result = []
    for rule in tinycss2.parse_rule_list(source, skip_comments=True, skip_whitespace=True):
        pos = line + rule.source_line - 1
        if rule.type not in {"qualified-rule", "at-rule"} or rule.content is None:
            reject(pos, "样式表仅允许局部选择器与宽度媒体查询")
        selector = tinycss2.serialize(rule.prelude).strip()
        body = tinycss2.serialize(rule.content)
        if rule.type == "at-rule":
            if (
                nested
                or rule.lower_at_keyword != "media"
                or not re.fullmatch(r"\(\s*(?:min|max)-width\s*:\s*\d{1,4}(?:px|em|rem)\s*\)", selector)
            ):
                reject(pos, "仅支持一层 min-width 或 max-width 媒体查询")
            result.append(f"@media {selector}{{{stylesheet(body, pos, nested=True)}}}")
            continue
        selectors = []
        for part in selector.split(","):
            part = " ".join(part.split())
            if len(part) > 256 or not SELECTOR.fullmatch(part):
                reject(pos, "请使用元素、类名、ID 或后代选择器")
            selectors.append(f"{SCOPE} " + re.sub(r"([.#])", r"\1sp-", part))
        result.append(f"{','.join(selectors)}{{{declarations(body, pos)}}}")
    return "".join(result)


class FragmentParser(HTMLParser):
    def __init__(self, upload_base_url: str) -> None:
        super().__init__()
        self.prefix = f"{upload_base_url.rstrip('/')}/article/"
        self.stack: list[str] = []
        self.markup: list[str] = []
        self.styles: list[str] = []
        self.text: list[str] = []
        self.images: set[str] = set()
        self.headings = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        line = self.getpos()[0]
        if len(self.stack) >= 64:
            reject(line, "元素嵌套过深")
        if tag == "style" and not attrs:
            self.stack.append(tag)
            return
        if tag not in TAGS:
            reject(line, f"不支持 {tag} 元素，请粘贴正文片段")
        data: dict[str, str] = {}
        for key, raw in attrs:
            if key in data or key not in ATTRS["*"] | ATTRS.get(tag, set()):
                reject(line, f"{tag} 不支持或重复声明了 {key} 属性")
            value = (raw or "").strip()
            if key == "style":
                value = declarations(value, line)
            elif key in {"class", "id"}:
                names = value.split()
                if (
                    not names
                    or (key == "id" and len(names) != 1)
                    or any(not re.fullmatch(r"[\w-]+", name) for name in names)
                ):
                    reject(line, "类名和 ID 仅支持文字、数字、下划线和连字符")
                value = " ".join("sp-" + name for name in names)
            elif key == "href":
                try:
                    scheme = urlsplit(value).scheme
                except ValueError:
                    reject(line, "链接格式无效")
                if (
                    scheme not in {"", "http", "https", "mailto"}
                    or value.startswith("//")
                    or "\\" in value
                    or re.search(r"[\x00-\x20\x7f]", value)
                ):
                    reject(line, "链接地址不受支持")
                if value.startswith("#"):
                    value = "#sp-" + value[1:]
            elif key == "target" and value not in {"_blank", "_self"}:
                reject(line, "链接目标不受支持")
            data[key] = value
        if tag == "img":
            path = data.get("src", "")
            if not path.startswith(self.prefix) or ".." in path or not re.fullmatch(r"[/\w.-]+", path):
                reject(line, "请插入本站文件资产中的正文图片")
            if "alt" not in data:
                reject(line, '请为图片填写 alt 说明，装饰图可用 alt=""')
            self.images.add(path)
            if len(self.images) > 100:
                reject(line, "单页面最多使用 100 张不同图片")
            data.update(loading="lazy", decoding="async")
        if tag == "h1":
            self.headings += 1
        if tag not in VOID:
            self.stack.append(tag)
        attributes = "".join(f' {k}="{escape(v)}"' for k, v in data.items())
        self.markup.append(f"<{tag}{attributes}>")

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        if not self.stack or self.stack.pop() != tag:
            reject(self.getpos()[0], f"{tag} 结束标签不匹配")
        if tag != "style":
            self.markup.append(f"</{tag}>")

    def handle_data(self, data: str) -> None:
        if self.stack and self.stack[-1] == "style":
            self.styles.append(stylesheet(data, self.getpos()[0]))
        else:
            self.markup.append(escape(data, quote=False))
            self.text.append(data)

    def handle_decl(self, decl: str) -> None:
        reject(self.getpos()[0], "只需填写正文，不要包含文档声明")


def render_page(source: str, *, upload_base_url: str = "/static/uploads") -> PageFragment:
    parser = FragmentParser(upload_base_url)
    try:
        parser.feed(source)
        parser.close()
    except (ValueError, RecursionError, AssertionError) as exc:
        raise AppException(
            status_code=422, code=ErrorCode.VALIDATION_ERROR, message=f"第 {parser.getpos()[0]} 行 HTML 或样式格式无效"
        ) from exc
    if parser.stack:
        reject(parser.getpos()[0], f"{parser.stack[-1]} 标签未闭合")
    markup = nh3.clean("".join(parser.markup), tags=TAGS, attributes=ATTRS, url_schemes={"https", "http", "mailto"})
    styles = "".join(parser.styles)
    summary = " ".join(" ".join(parser.text).split())[:200]
    if not summary and not parser.images:
        reject(1, "请输入可见正文或图片")
    return PageFragment(
        (f"<style>{styles}</style>" if styles else "") + markup, summary, frozenset(parser.images), parser.headings
    )
