from dataclasses import dataclass

import httpx
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from .config import Settings
from .redis import create_redis_client
from .security import PasswordManager


@dataclass(slots=True)
class AppResources:
    engine: AsyncEngine
    session_factory: async_sessionmaker[AsyncSession]
    redis: Redis | None
    password_manager: PasswordManager
    http_client: httpx.AsyncClient
    settings_media_ready: bool = False

    async def close(self) -> None:
        await self.http_client.aclose()
        if self.redis is not None:
            await self.redis.aclose()
        await self.engine.dispose()


def create_resources(settings: Settings) -> AppResources:
    if not settings.database_url:
        raise ValueError("DATABASE_URL is required before resources can be created")
    engine = create_async_engine(
        settings.database_url,
        pool_pre_ping=True,
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_timeout=settings.db_pool_timeout,
        pool_recycle=1800,
        echo=settings.debug,
        native_inet_types=False,
    )
    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    http_client = httpx.AsyncClient(
        follow_redirects=False,
        limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        timeout=httpx.Timeout(connect=10.0, read=settings.ai_image_timeout_seconds, write=30.0, pool=10.0),
    )
    return AppResources(
        engine=engine,
        session_factory=session_factory,
        redis=create_redis_client(settings),
        password_manager=PasswordManager(settings.password_hash_concurrency),
        http_client=http_client,
    )
