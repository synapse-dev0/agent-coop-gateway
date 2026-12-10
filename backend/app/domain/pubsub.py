"""Optional, best-effort Redis transport. No Redis package is required."""

import asyncio
import json
import ssl
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from typing import Any
from urllib.parse import unquote, urlsplit
from uuid import uuid4

INSTANCE_ID = uuid4().hex
PROJECT_CHANNEL = "coop:pubsub:project_events"
NOTIFICATION_CHANNEL = "coop:pubsub:user_notifications"


class RedisError(Exception):
    pass


def encode_command(*parts: Any) -> bytes:
    chunks = [f"*{len(parts)}\r\n".encode()]
    for part in parts:
        value = part if isinstance(part, bytes) else str(part).encode()
        chunks.extend((f"${len(value)}\r\n".encode(), value, b"\r\n"))
    return b"".join(chunks)


async def read_response(reader: asyncio.StreamReader, depth: int = 0) -> Any:
    if depth > 8:
        raise RedisError("RESP nesting limit exceeded")
    line = await reader.readline()
    if not line.endswith(b"\r\n"):
        raise RedisError("Redis connection closed or invalid RESP line")
    prefix, value = line[:1], line[1:-2]
    if prefix == b"+":
        return value.decode()
    if prefix == b"-":
        raise RedisError("Redis command failed")  # Never log credentials or server payloads.
    if prefix == b":":
        return int(value)
    if prefix in (b"$", b"*"):
        size = int(value)
        if size == -1:
            return None
        if size < 0 or size > (4 * 1024 * 1024 if prefix == b"$" else 1024):
            raise RedisError("RESP size limit exceeded")
        if prefix == b"*":
            return [await read_response(reader, depth + 1) for _ in range(size)]
        data = await reader.readexactly(size + 2)
        if data[-2:] != b"\r\n":
            raise RedisError("Invalid bulk string")
        return data[:-2].decode()
    raise RedisError("Unknown RESP type")


class RedisClient:
    """Short-lived command connections; subscription owns a separate connection."""

    def __init__(self, url: str, timeout: float = 0.5):
        self.url = url
        self.timeout = timeout

    @asynccontextmanager
    async def connection(self) -> AsyncIterator[tuple[asyncio.StreamReader, asyncio.StreamWriter]]:
        parsed = urlsplit(self.url)
        if parsed.scheme not in {"redis", "rediss"} or not parsed.hostname:
            raise RedisError("Invalid Redis URL")
        context = ssl.create_default_context() if parsed.scheme == "rediss" else None
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(parsed.hostname, parsed.port or 6379, ssl=context), self.timeout
        )
        try:
            async with asyncio.timeout(self.timeout):
                if parsed.password is not None:
                    auth = ["AUTH"]
                    if parsed.username:
                        auth.append(unquote(parsed.username))
                    auth.append(unquote(parsed.password))
                    writer.write(encode_command(*auth))
                    await writer.drain()
                    await read_response(reader)
                if parsed.path.strip("/"):
                    database = int(parsed.path.strip("/"))
                    if database < 0:
                        raise RedisError("Invalid Redis database")
                    writer.write(encode_command("SELECT", database))
                    await writer.drain()
                    await read_response(reader)
            yield reader, writer
        finally:
            writer.close()
            with suppress(Exception):
                await asyncio.wait_for(writer.wait_closed(), self.timeout)

    async def execute(self, *parts: Any) -> Any:
        return (await self.execute_many([parts]))[0]

    async def execute_many(self, commands: list[tuple]) -> list[Any]:
        async with asyncio.timeout(self.timeout):
            async with self.connection() as (reader, writer):
                writer.write(b"".join(encode_command(*command) for command in commands))
                await writer.drain()
                return [await read_response(reader) for _ in commands]

    async def ping(self) -> bool:
        try:
            return await self.execute("PING") == "PONG"
        except Exception:
            return False


class PubSubBridge:
    """Bounded, lossy live-event fanout; durable notifications remain in the DB."""

    def __init__(self, url: str, event_broker, notification_broker, *, instance_id: str | None = None):
        self.url = url
        self.instance_id = instance_id or uuid4().hex
        self._subscribed = False
        self._publish_healthy = True
        self._brokers = {PROJECT_CHANNEL: event_broker, NOTIFICATION_CHANNEL: notification_broker}
        self._outbox: asyncio.Queue[tuple[str, str]] = asyncio.Queue(maxsize=1000)
        self._tasks: list[asyncio.Task] = []
        self._client = RedisClient(url)

    @property
    def connected(self) -> bool:
        return self._subscribed and self._publish_healthy

    async def start(self) -> None:
        if self._tasks or not self.url:
            return
        for broker in self._brokers.values():
            broker.bridge = self
        self._tasks = [asyncio.create_task(self._subscribe()), asyncio.create_task(self._publish())]

    async def stop(self) -> None:
        for broker in self._brokers.values():
            if broker.bridge is self:
                broker.bridge = None
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks.clear()
        self._subscribed = False
        while not self._outbox.empty():
            self._outbox.get_nowait()

    def publish_nowait(self, channel: str, key: str, event: dict[str, Any]) -> None:
        if not self._tasks or not self._subscribed:
            return
        try:
            payload = json.dumps({"origin": self.instance_id, "key": key, "event": event}, default=str)
            self._outbox.put_nowait((channel, payload))
        except (ValueError, TypeError, asyncio.QueueFull):
            pass

    async def _publish(self) -> None:
        while True:
            channel, payload = await self._outbox.get()
            try:
                await self._client.execute("PUBLISH", channel, payload)
                self._publish_healthy = True
            except Exception:
                # Keep accepting future publishes so a recovered service can heal.
                # Never retry a possibly delivered live event.
                self._publish_healthy = False

    async def _subscribe(self) -> None:
        delay = 0.1
        while True:
            try:
                async with self._client.connection() as (reader, writer):
                    writer.write(encode_command("SUBSCRIBE", *self._brokers))
                    await writer.drain()
                    async with asyncio.timeout(self._client.timeout):
                        for _ in self._brokers:
                            response = await read_response(reader)
                            if not isinstance(response, list) or response[0] != "subscribe":
                                raise RedisError("Subscription rejected")
                    self._subscribed = True
                    delay = 0.1
                    while True:
                        try:
                            async with asyncio.timeout(15):
                                response = await read_response(reader)
                        except TimeoutError:
                            # Detect half-open sockets even during quiet periods.
                            writer.write(encode_command("PING"))
                            await writer.drain()
                            async with asyncio.timeout(self._client.timeout):
                                response = await read_response(reader)
                        self._receive(response)
            except Exception:
                pass
            finally:
                self._subscribed = False
            await asyncio.sleep(delay)
            delay = min(delay * 2, 10)

    def _receive(self, response: Any) -> None:
        if not isinstance(response, list) or len(response) != 3 or response[0] != "message":
            return
        channel, payload = response[1:]
        if not isinstance(channel, str) or channel not in self._brokers:
            return
        try:
            envelope = json.loads(payload)
            if (
                isinstance(envelope, dict)
                and isinstance(envelope.get("origin"), str)
                and envelope["origin"] != self.instance_id
                and isinstance(envelope.get("key"), str)
                and isinstance(envelope.get("event"), dict)
            ):
                self._brokers[channel].publish_local(envelope["key"], envelope["event"])
        except (ValueError, TypeError):
            pass
