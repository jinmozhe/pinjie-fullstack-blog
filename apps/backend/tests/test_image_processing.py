import io
from pathlib import Path

import pytest
from PIL import Image

from app.services.storage import LocalStorageProvider, process_image_bytes


def _make_image(
    *,
    mode: str = "RGB",
    size: tuple[int, int] = (64, 48),
    color: tuple[int, ...] | str = "navy",
    image_format: str = "PNG",
    exif: Image.Exif | None = None,
) -> bytes:
    buffer = io.BytesIO()
    image = Image.new(mode, size, color=color)
    save_kwargs: dict[str, object] = {"format": image_format}
    if exif is not None:
        save_kwargs["exif"] = exif.tobytes()
    image.save(buffer, **save_kwargs)
    return buffer.getvalue()


def test_process_image_bytes_scales_down_and_strips_exif_for_article() -> None:
    exif = Image.Exif()
    # EXIF Orientation = 6 表示顺时针旋转 90 度，固化后宽高应对调。
    exif[274] = 6
    raw = _make_image(size=(2400, 1200), color="teal", image_format="JPEG", exif=exif)

    result = process_image_bytes(raw, "image/jpeg", "article")

    assert result.primary.mime_type == "image/webp"
    assert result.primary.extension == "webp"
    assert result.primary.width == 1200
    assert result.primary.height == 2400
    with Image.open(io.BytesIO(result.primary.payload)) as decoded:
        assert decoded.format == "WEBP"
        assert decoded.size == (1200, 2400)
        assert decoded.getexif().get(274) is None
    assert result.thumbnail is not None
    assert result.thumbnail.mime_type == "image/webp"
    assert result.thumbnail.extension == "webp"
    assert result.thumbnail.width == 720
    assert result.thumbnail.height == 1440


def test_process_image_bytes_preserves_1600_cover_and_derives_720_thumbnail() -> None:
    raw = _make_image(size=(1600, 680), color="teal", image_format="PNG")

    result = process_image_bytes(raw, "image/png", "article")

    assert result.primary.width == 1600
    assert result.primary.height == 680
    assert result.thumbnail is not None
    assert result.thumbnail.width == 720
    assert result.thumbnail.height == 306


def test_process_image_bytes_skips_thumbnail_for_narrow_article_image() -> None:
    raw = _make_image(size=(640, 272), color="navy", image_format="PNG")

    result = process_image_bytes(raw, "image/png", "article")

    assert result.primary.width == 640
    assert result.primary.height == 272
    assert result.thumbnail is None


def test_process_image_bytes_does_not_upscale_small_avatar() -> None:
    raw = _make_image(size=(120, 90), color="coral", image_format="PNG")

    result = process_image_bytes(raw, "image/png", "avatar")

    assert result.primary.width == 120
    assert result.primary.height == 90
    assert result.primary.mime_type == "image/webp"
    assert result.primary.extension == "webp"
    assert result.thumbnail is None


def test_process_image_bytes_preserves_effective_alpha_and_drops_opaque_alpha() -> None:
    opaque_rgba = _make_image(mode="RGBA", size=(80, 80), color=(30, 60, 90, 255), image_format="PNG")
    translucent_rgba = _make_image(mode="RGBA", size=(80, 80), color=(30, 60, 90, 128), image_format="PNG")

    opaque_result = process_image_bytes(opaque_rgba, "image/png", "logo_icon")
    translucent_result = process_image_bytes(translucent_rgba, "image/png", "logo_icon")

    with Image.open(io.BytesIO(opaque_result.primary.payload)) as decoded_opaque:
        assert decoded_opaque.mode == "RGB"
    with Image.open(io.BytesIO(translucent_result.primary.payload)) as decoded_translucent:
        assert decoded_translucent.mode == "RGBA"


def test_process_image_bytes_rejects_animated_webp_and_corrupted_bytes() -> None:
    animated = io.BytesIO()
    frame_a = Image.new("RGB", (32, 32), color="red")
    frame_b = Image.new("RGB", (32, 32), color="blue")
    frame_a.save(animated, format="WEBP", save_all=True, append_images=[frame_b], duration=100)

    with pytest.raises(ValueError, match="animated_image_not_allowed"):
        process_image_bytes(animated.getvalue(), "image/webp", "article")
    with pytest.raises(ValueError, match="image_decode_failed"):
        process_image_bytes(b"\x89PNG\r\n\x1a\ncorrupted", "image/png", "article")
    with pytest.raises(ValueError, match="unsupported_image_profile"):
        process_image_bytes(_make_image(), "image/png", "unknown")


@pytest.mark.asyncio
async def test_local_storage_converts_static_image_to_webp_and_preserves_gif(tmp_path: Path) -> None:
    provider = LocalStorageProvider(tmp_path / "uploads", io_concurrency=1)
    png_bytes = _make_image(size=(800, 600), color="green", image_format="PNG")
    gif_buffer = io.BytesIO()
    Image.new("RGB", (16, 16), color="red").save(
        gif_buffer,
        format="GIF",
        save_all=True,
        append_images=[Image.new("RGB", (16, 16), color="blue")],
        duration=100,
    )
    gif_bytes = gif_buffer.getvalue()

    staged_article = await provider.stage(
        io.BytesIO(_make_image(size=(1600, 680), color="green", image_format="PNG")),
        extension="png",
        max_bytes=20 * 1024 * 1024,
        image_profile="article",
    )
    assert staged_article.mime_type == "image/webp"
    assert staged_article.extension == "webp"
    assert staged_article.thumbnail is not None
    await provider.commit(
        staged_article,
        file_key="article/20261215/cover.webp",
        thumb_file_key="article/20261215/cover_thumb.webp",
    )
    assert await provider.exists("article/20261215/cover.webp")
    assert await provider.exists("article/20261215/cover_thumb.webp")

    staged_avatar = await provider.stage(
        io.BytesIO(png_bytes),
        extension="png",
        max_bytes=10 * 1024 * 1024,
        image_profile="avatar",
    )
    assert staged_avatar.mime_type == "image/webp"
    assert staged_avatar.extension == "webp"
    assert staged_avatar.thumbnail is None
    await provider.discard(staged_avatar)

    staged_gif = await provider.stage(
        io.BytesIO(gif_bytes),
        extension="gif",
        max_bytes=5 * 1024 * 1024,
        image_profile="article",
    )
    assert staged_gif.mime_type == "image/gif"
    assert staged_gif.extension == "gif"
    assert staged_gif.file_size == len(gif_bytes)
    await provider.discard(staged_gif)
