from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlsplit

AIStylePresetKey = Literal["minimal_geometric", "warm_hand_drawn", "clean_tech_3d", "modern_ink", "custom"]
AIImageQuality = Literal["auto", "low", "medium", "high", "xhigh", "max"]


@dataclass(frozen=True, slots=True)
class AIStylePresetDefinition:
    """后台内置的封面视觉风格预设定义。"""

    key: AIStylePresetKey
    label: str
    description: str
    prompt: str


# 基于《近墨者》Web 统一设计标准定制的四套内置风格预设及自定义选项。
AI_STYLE_PRESETS: tuple[AIStylePresetDefinition, ...] = (
    AIStylePresetDefinition(
        key="minimal_geometric",
        label="极简几何扁平",
        description="现代扁平编辑风几何概念插画，最贴合“近墨者”克制极简的阅读界面。",
        prompt="现代扁平编辑风几何概念插画，简洁利落的纯色几何块面与细线条，层次克制，大面积浅色留白，无多余纹理与装饰。",
    ),
    AIStylePresetDefinition(
        key="warm_hand_drawn",
        label="温暖纸感手绘",
        description="轻盈细腻的棉纸肌理与淡彩/彩铅笔触，适合生活记录、随笔与副业思考。",
        prompt="轻盈温暖的现代手绘编辑插画，带细腻棉纸微肌理与柔和彩铅/淡彩笔触，边缘自然柔和，保留通透留白与温和生活气息。",
    ),
    AIStylePresetDefinition(
        key="clean_tech_3d",
        label="轻科技等距立体",
        description="浅色哑光磨砂 2.5D 等距微立体插画，适合 AI 实践、工程架构与工具拆解。",
        prompt="清爽克制的 2.5D 等距微立体概念插画，采用哑光磨砂与半透明磨砂玻璃质感，柔和自然漫反射光影，干净浅色底面，展现精密模块感与秩序感。",
    ),
    AIStylePresetDefinition(
        key="modern_ink",
        label="现代极简墨韵",
        description="融合东方留白意境与淡墨晕染层次的当代平面插画，贴合“近墨者”品牌调性。",
        prompt="融合东方留白意境的现代极简平面插画，主体以克制的几何或意象剪影结合极淡的水墨晕染层次，纸感通透雅致，保持当代设计感，不堆砌传统古风元素。",
    ),
    AIStylePresetDefinition(
        key="custom",
        label="自定义风格",
        description="使用管理员自行编写的画面风格描述，不套用内置风格预设。",
        prompt="",
    ),
)

AI_STYLE_PRESET_MAP: dict[AIStylePresetKey, AIStylePresetDefinition] = {
    preset.key: preset for preset in AI_STYLE_PRESETS
}

DEFAULT_AI_STYLE_PRESET: AIStylePresetKey = "minimal_geometric"
DEFAULT_AI_IMAGE_SIZE = "1504x640"
DEFAULT_AI_IMAGE_QUALITY: AIImageQuality = "medium"
DEFAULT_AI_CONTENT_MAX_CHARS = 1200

DEFAULT_AI_COVER_PROMPT_TEMPLATE = """请阅读下方文章信息，提炼核心主题为一个简洁、高辨识度的单一视觉隐喻，为“近墨者”博客生成一张封面插画。

【视觉风格】
{{style}}

【构图与尺寸规则】
1. 满画幅横向宽屏构图，画面铺满边缘，不要画框、圆角或白边。
2. 核心主体严格集中在画面正中 1:1 正方形安全区内，四周保留充足、干净的背景留白，适配 2.35:1 封面大图与居中裁切。
3. 造型克制，只保留 1 个核心视觉焦点与少量辅助元素。

【品牌配色方案】
1. 根据文章分类只选一组主色，严禁混用多个分类色：
   - AI 与技术（或无匹配分类时默认）：主色墨青蓝 #2B5876，深色 #1F4560，浅淡渐变背景 #DCE7EF 到 #F4F7FA。
   - 副业笔记：主色砖红 #B5472F，深色 #9C3A25，浅淡渐变背景 #F6EBE7 到 #FAF7F5。
   - 生活记录：主色青绿 #1F7A70，深色 #17625A，浅淡渐变背景 #DDEFEC 到 #F5F9F9。
2. 通用辅助色：冷白 #FBFCFD、浅灰蓝 #D5DDE5 / #9DB2C2 / #B9CBDA、深墨点缀 #16212B。
3. 画面 75% 以上保持浅色留白，主色克制点缀。

【严格禁用】
禁止出现任何汉字、英文字母、数字、代码字符、Logo、水印或 Emoji；禁止写实照片、复杂拼贴、粗黑描边、纯黑 #000000、紫色、霓虹色或高饱和炫彩渐变。

【文章信息】
分类：{{category}}
标题：{{title}}
摘要：{{summary}}
正文节选：{{content}}"""

_STANDARD_SIZES = frozenset({"auto", "1024x1024", "1536x1024", "1024x1536"})
_SIZE_PATTERN = re.compile(r"^([1-9]\d{2,3})x([1-9]\d{2,3})$")
_MIN_CUSTOM_PIXELS = 655_360
_MAX_CUSTOM_PIXELS = 8_294_400
_MAX_CUSTOM_EDGE = 3_840
_MAX_PROMPT_CHARS = 12_000

_FENCED_CODE_PATTERN = re.compile(r"(```[\s\S]*?```|~~~[\s\S]*?~~~)")
_IMAGE_SYNTAX_PATTERN = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_LINK_SYNTAX_PATTERN = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_INLINE_CODE_PATTERN = re.compile(r"`([^`\n]+)`")
_HTML_TAG_PATTERN = re.compile(r"<[^>]+>")
_RAW_URL_PATTERN = re.compile(r"https?://\S+")
_HEADING_PREFIX_PATTERN = re.compile(r"^#{1,6}\s+", re.MULTILINE)
_QUOTE_PREFIX_PATTERN = re.compile(r"^>\s?", re.MULTILINE)
_MULTI_NEWLINE_PATTERN = re.compile(r"\n{3,}")
_MULTI_SPACE_PATTERN = re.compile(r"[ \t]{2,}")


def validate_ai_image_size(value: str) -> str:
    """校验 OpenAI 最新生图尺寸规范：支持预设值或 16 倍数自定义分辨率。"""
    normalized = value.strip().lower()
    if normalized in _STANDARD_SIZES:
        return normalized
    matched = _SIZE_PATTERN.fullmatch(normalized)
    if matched is None:
        raise ValueError("尺寸必须为 auto 或 WIDTHxHEIGHT 格式（例如 1504x640）")
    width = int(matched.group(1))
    height = int(matched.group(2))
    if width % 16 != 0 or height % 16 != 0:
        raise ValueError("自定义尺寸的宽和高都必须是 16 的整数倍（例如 1504x640）")
    if width > _MAX_CUSTOM_EDGE or height > _MAX_CUSTOM_EDGE:
        raise ValueError("自定义尺寸单边不能超过 3840 像素")
    total_pixels = width * height
    if total_pixels < _MIN_CUSTOM_PIXELS or total_pixels > _MAX_CUSTOM_PIXELS:
        raise ValueError("自定义尺寸总像素必须在 655,360 到 8,294,400 之间")
    ratio = max(width / height, height / width)
    if ratio > 3.0:
        raise ValueError("自定义尺寸长宽比必须在 1:3 到 3:1 之间")
    return f"{width}x{height}"


def normalize_ai_base_url(value: str) -> str:
    """校验并规范化第三方 OpenAI 兼容接口地址，去除多余尾部斜杠。"""
    cleaned = value.strip()
    if not cleaned:
        return ""
    parsed = urlsplit(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("接口地址必须是完整的 http 或 https URL")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("接口地址不能包含内嵌账号或密码")
    if parsed.query or parsed.fragment:
        raise ValueError("接口地址不能包含查询参数或锚点")
    try:
        _ = parsed.port
    except ValueError as exc:
        raise ValueError("接口地址端口格式无效") from exc
    if parsed.netloc.endswith(":"):
        raise ValueError("接口地址端口格式无效")
    return cleaned.rstrip("/")


def resolve_style_prompt(style_preset: AIStylePresetKey, custom_style_prompt: str) -> str:
    """根据当前选择的风格预设与自定义文本解析最终风格描述。"""
    if style_preset == "custom":
        cleaned = custom_style_prompt.strip()
        return cleaned or AI_STYLE_PRESET_MAP[DEFAULT_AI_STYLE_PRESET].prompt
    return AI_STYLE_PRESET_MAP[style_preset].prompt


def clean_markdown_for_ai(markdown: str, *, max_chars: int) -> str:
    """清洗文章 Markdown 中的代码块、图片和链接噪声并截取核心段落。"""
    if not markdown.strip():
        return ""
    text = markdown.replace("\r\n", "\n").replace("\r", "\n")
    text = _FENCED_CODE_PATTERN.sub("\n", text)
    text = _IMAGE_SYNTAX_PATTERN.sub("", text)
    text = _LINK_SYNTAX_PATTERN.sub(r"\1", text)
    text = _INLINE_CODE_PATTERN.sub(r"\1", text)
    text = _HTML_TAG_PATTERN.sub(" ", text)
    text = _RAW_URL_PATTERN.sub("", text)
    text = _HEADING_PREFIX_PATTERN.sub("", text)
    text = _QUOTE_PREFIX_PATTERN.sub("", text)
    text = _MULTI_SPACE_PATTERN.sub(" ", text)
    lines = [line.strip() for line in text.split("\n")]
    compact = "\n".join(lines)
    compact = _MULTI_NEWLINE_PATTERN.sub("\n\n", compact).strip()
    if len(compact) <= max_chars:
        return compact
    return compact[:max_chars].rstrip()


def render_ai_cover_prompt(
    *,
    template: str,
    style_prompt: str,
    title: str,
    category_name: str,
    summary: str,
    markdown: str,
    max_content_chars: int,
    extra_instruction: str | None = None,
) -> str:
    """将文章元数据、清洗后的正文片段与风格描述拼装为完整生图提示词。"""
    cleaned_content = clean_markdown_for_ai(markdown, max_chars=max_content_chars)
    replacements = {
        "{{style}}": style_prompt.strip(),
        "{{category}}": category_name.strip() or "未分类",
        "{{title}}": title.strip(),
        "{{summary}}": summary.strip() or "无",
        "{{content}}": cleaned_content or "无",
    }
    rendered = template.strip() or DEFAULT_AI_COVER_PROMPT_TEMPLATE
    for placeholder, value in replacements.items():
        rendered = rendered.replace(placeholder, value)
    if extra_instruction and extra_instruction.strip():
        rendered = f"{rendered}\n\n【本次额外画面要求】\n{extra_instruction.strip()}"
    if len(rendered) > _MAX_PROMPT_CHARS:
        rendered = rendered[:_MAX_PROMPT_CHARS].rstrip()
    return rendered


__all__ = [
    "AIImageQuality",
    "AIStylePresetDefinition",
    "AIStylePresetKey",
    "AI_STYLE_PRESETS",
    "AI_STYLE_PRESET_MAP",
    "DEFAULT_AI_CONTENT_MAX_CHARS",
    "DEFAULT_AI_COVER_PROMPT_TEMPLATE",
    "DEFAULT_AI_IMAGE_QUALITY",
    "DEFAULT_AI_IMAGE_SIZE",
    "DEFAULT_AI_STYLE_PRESET",
    "clean_markdown_for_ai",
    "normalize_ai_base_url",
    "render_ai_cover_prompt",
    "resolve_style_prompt",
    "validate_ai_image_size",
]
