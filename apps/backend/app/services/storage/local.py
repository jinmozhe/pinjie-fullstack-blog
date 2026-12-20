from __future__ import annotations

import asyncio
import hashlib
import os
import tempfile
import uuid
import zipfile
from pathlib import Path
from typing import BinaryIO

from .base import StagedDeletion, StagedFile, StagedThumbnail
from .images import process_image_bytes

_CHUNK_SIZE = 64 * 1024
_IMAGE_DECODE_CONCURRENCY = 1
_IMAGE_DECODE_QUEUE_TIMEOUT_SECONDS = 10
_COMPRESSIBLE_IMAGE_MIMES = frozenset({"image/jpeg", "image/png", "image/webp"})


def _detected_mime(header: bytes, path: Path, extension: str) -> str | None:
    if header.startswith(b"\xff\xd8\xff") and extension in {"jpg", "jpeg"}:
        return "image/jpeg"
    if header.startswith(b"\x89PNG\r\n\x1a\n") and extension == "png":
        return "image/png"
    if header.startswith((b"GIF87a", b"GIF89a")) and extension == "gif":
        return "image/gif"
    if header.startswith(b"RIFF") and header[8:12] == b"WEBP" and extension == "webp":
        return "image/webp"
    if header.startswith(b"%PDF-") and extension == "pdf":
        return "application/pdf"
    if header.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") and extension in {"doc", "xls"}:
        return "application/msword" if extension == "doc" else "application/vnd.ms-excel"
    if header.startswith(b"PK\x03\x04") and extension in {"docx", "xlsx", "zip"}:
        try:
            with zipfile.ZipFile(path) as archive:
                names = frozenset(archive.namelist())
        except OSError, zipfile.BadZipFile:
            return None
        if extension == "docx" and "[Content_Types].xml" in names and any(name.startswith("word/") for name in names):
            return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        if extension == "xlsx" and "[Content_Types].xml" in names and any(name.startswith("xl/") for name in names):
            return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        if extension == "zip":
            return "application/zip"
    return None


class LocalStorageProvider:
    driver = "local"

    def __init__(self, root: Path, *, io_concurrency: int) -> None:
        self._root = root.resolve()
        self._semaphore = asyncio.Semaphore(io_concurrency)
        self._image_decode_semaphore = asyncio.Semaphore(_IMAGE_DECODE_CONCURRENCY)

    def _staging_root(self) -> Path:
        root = self._root.parent / f".{self._root.name}-staging"
        root.mkdir(parents=True, exist_ok=True)
        return root

    @staticmethod
    def _write_staged_bytes(staging_root: Path, payload: bytes, *, prefix: str) -> Path:
        descriptor, raw_path = tempfile.mkstemp(prefix=prefix, dir=staging_root)
        path = Path(raw_path)
        try:
            with os.fdopen(descriptor, "wb") as target:
                target.write(payload)
                target.flush()
                os.fsync(target.fileno())
            return path
        except BaseException:
            path.unlink(missing_ok=True)
            raise

    @staticmethod
    def _unlink_staged(staged: StagedFile) -> None:
        Path(staged.token).unlink(missing_ok=True)
        if staged.thumbnail is not None:
            Path(staged.thumbnail.token).unlink(missing_ok=True)

    async def stage(
        self,
        source: BinaryIO,
        *,
        extension: str,
        max_bytes: int,
        image_profile: str | None = None,
    ) -> StagedFile:
        if image_profile is None:
            return await self._stage(source, extension=extension, max_bytes=max_bytes, image_profile=None)
        try:
            await asyncio.wait_for(
                self._image_decode_semaphore.acquire(),
                timeout=_IMAGE_DECODE_QUEUE_TIMEOUT_SECONDS,
            )
        except TimeoutError as exc:
            raise ValueError("image_decode_busy") from exc
        try:
            return await self._stage(source, extension=extension, max_bytes=max_bytes, image_profile=image_profile)
        finally:
            self._image_decode_semaphore.release()

    async def _stage(
        self,
        source: BinaryIO,
        *,
        extension: str,
        max_bytes: int,
        image_profile: str | None,
    ) -> StagedFile:
        async with self._semaphore:
            task = asyncio.create_task(asyncio.to_thread(self._stage_sync, source, extension, max_bytes, image_profile))
            try:
                return await asyncio.shield(task)
            except asyncio.CancelledError:
                # 协程取消时等待线程收尾并回收未提交的暂存文件。
                staged = await task
                await asyncio.to_thread(self._unlink_staged, staged)
                raise

    def _stage_sync(
        self,
        source: BinaryIO,
        extension: str,
        max_bytes: int,
        image_profile: str | None = None,
    ) -> StagedFile:
        staging_root = self._staging_root()
        digest = hashlib.sha256()
        size = 0
        header = bytearray()
        descriptor, raw_path = tempfile.mkstemp(prefix="upload-", dir=staging_root)
        path = Path(raw_path)
        processed_path: Path | None = None
        thumb_path: Path | None = None
        try:
            with os.fdopen(descriptor, "wb") as target:
                while chunk := source.read(_CHUNK_SIZE):
                    size += len(chunk)
                    if size > max_bytes:
                        raise ValueError("file_too_large")
                    digest.update(chunk)
                    if len(header) < 16:
                        header.extend(chunk[: 16 - len(header)])
                    target.write(chunk)
                target.flush()
                os.fsync(target.fileno())
            if size == 0:
                raise ValueError("empty_file")
            mime_type = _detected_mime(bytes(header), path, extension)
            if mime_type is None:
                raise ValueError("file_type_mismatch")

            if image_profile is not None and mime_type in _COMPRESSIBLE_IMAGE_MIMES:
                processed = process_image_bytes(path.read_bytes(), mime_type, image_profile)
                processed_path = self._write_staged_bytes(
                    staging_root, processed.primary.payload, prefix="upload-webp-"
                )
                staged_thumb: StagedThumbnail | None = None
                if processed.thumbnail is not None:
                    thumb_path = self._write_staged_bytes(
                        staging_root, processed.thumbnail.payload, prefix="upload-thumb-"
                    )
                    staged_thumb = StagedThumbnail(
                        token=str(thumb_path),
                        file_size=len(processed.thumbnail.payload),
                    )
                # 转码产物全部落盘后再移除原始暂存文件。
                path.unlink(missing_ok=True)
                return StagedFile(
                    token=str(processed_path),
                    file_size=len(processed.primary.payload),
                    file_hash=hashlib.sha256(processed.primary.payload).hexdigest(),
                    mime_type=processed.primary.mime_type,
                    extension=processed.primary.extension,
                    thumbnail=staged_thumb,
                    width=processed.primary.width,
                    height=processed.primary.height,
                )

            return StagedFile(
                token=str(path),
                file_size=size,
                file_hash=digest.hexdigest(),
                mime_type=mime_type,
                extension=extension,
            )
        except BaseException:
            path.unlink(missing_ok=True)
            if processed_path is not None:
                processed_path.unlink(missing_ok=True)
            if thumb_path is not None:
                thumb_path.unlink(missing_ok=True)
            raise

    async def commit(self, staged: StagedFile, *, file_key: str, thumb_file_key: str | None = None) -> None:
        async with self._semaphore:
            await asyncio.to_thread(self._commit_sync, staged, file_key, thumb_file_key)

    def _commit_sync(self, staged: StagedFile, file_key: str, thumb_file_key: str | None) -> None:
        target = self._safe_path(file_key)
        thumb_target: Path | None = None
        committed_thumb = False
        if staged.thumbnail is not None and thumb_file_key is not None:
            thumb_target = self._safe_path(thumb_file_key)
            thumb_target.parent.mkdir(parents=True, exist_ok=True)
            os.replace(staged.thumbnail.token, thumb_target)
            committed_thumb = True
        elif staged.thumbnail is not None:
            Path(staged.thumbnail.token).unlink(missing_ok=True)
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            os.replace(staged.token, target)
        except BaseException:
            if committed_thumb and thumb_target is not None:
                thumb_target.unlink(missing_ok=True)
            raise

    async def discard(self, staged: StagedFile) -> None:
        async with self._semaphore:
            await asyncio.to_thread(self._unlink_staged, staged)

    async def exists(self, file_key: str) -> bool:
        async with self._semaphore:
            return await asyncio.to_thread(self._safe_path(file_key).is_file)

    async def stage_delete(self, file_key: str) -> StagedDeletion:
        async with self._semaphore:
            return await asyncio.to_thread(self._stage_delete_sync, file_key)

    def _stage_delete_sync(self, file_key: str) -> StagedDeletion:
        source = self._safe_path(file_key)
        if not source.is_file():
            raise FileNotFoundError(file_key)
        trash_root = self._root.parent / f".{self._root.name}-trash"
        trash_root.mkdir(parents=True, exist_ok=True)
        target = trash_root / uuid.uuid4().hex
        os.replace(source, target)
        return StagedDeletion(token=str(target), file_key=file_key)

    async def restore(self, deletion: StagedDeletion) -> None:
        async with self._semaphore:
            await asyncio.to_thread(self._restore_sync, deletion)

    def _restore_sync(self, deletion: StagedDeletion) -> None:
        source = Path(deletion.token)
        if not source.exists():
            return
        target = self._safe_path(deletion.file_key)
        target.parent.mkdir(parents=True, exist_ok=True)
        os.replace(source, target)

    async def purge(self, deletion: StagedDeletion) -> None:
        async with self._semaphore:
            await asyncio.to_thread(Path(deletion.token).unlink, missing_ok=True)

    def _safe_path(self, file_key: str) -> Path:
        candidate = (self._root / file_key).resolve()
        if not candidate.is_relative_to(self._root):
            raise ValueError("file key escapes storage root")
        return candidate


__all__ = ["LocalStorageProvider"]
