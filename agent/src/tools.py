"""The sandbox behind the harness shell; Box's zsh mediates each command and file access."""

from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncGenerator, Awaitable, Callable
from typing import Any

from opentelemetry import propagate
from strands.sandbox import ExecutionResult, StreamChunk
from strands.sandbox.not_a_sandbox_local_environment import NotASandboxLocalEnvironment

Activity = Callable[[str], Awaitable[None]]
MAX_OUTPUT = 16_384


async def shell(command: str, executable: str = "zsh") -> dict:
    """Run bounded work through the configured shell, preserving real errors."""
    if not command or len(command) > 2_048:
        return {"status": "error", "content": [{"text": "Command must contain 1–2048 characters."}]}
    # Box's shell reads TRACEPARENT, so its policy records join this tool call's trace.
    carrier: dict[str, str] = {}
    propagate.inject(carrier)
    env = {**os.environ, **{k.upper(): v for k, v in carrier.items() if k in ("traceparent", "tracestate")}}
    process = await asyncio.create_subprocess_exec(
        executable, "-c", command, env=env,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        limit=MAX_OUTPUT,
    )
    output = bytearray()

    async def collect() -> None:
        assert process.stdout is not None
        while chunk := await process.stdout.read(2048):
            output.extend(chunk)
            if len(output) > MAX_OUTPUT:
                process.kill()
                break
        await process.wait()

    try:
        await asyncio.wait_for(collect(), timeout=10)
    except (TimeoutError, asyncio.CancelledError):
        if process.returncode is None:
            process.kill()
        await process.wait()
        raise
    text = output[:MAX_OUTPUT].decode("utf-8", errors="replace")
    if len(output) > MAX_OUTPUT:
        text += "\n[Tool output limit reached; command stopped.]"
    return {
        "status": "success" if process.returncode == 0 else "error",
        "content": [{"text": text or f"Command exited {process.returncode}."}],
    }


class BoxShell(NotASandboxLocalEnvironment):
    """The sandbox behind the harness's built-in shell tool: every command goes through Box's zsh.

    The SDK's default would spawn the host's ``sh``, which Box does not mediate. Commands keep
    the bounds above whatever timeout the model asks for. The harness's file tools are off, so
    nothing reads or writes files except through this shell.
    """

    def __init__(self, activity: Activity):
        super().__init__()
        self._activity = activity
        self._executable = os.environ.get("BACKSTAGE_SHELL", "zsh")

    async def execute_streaming(
        self, command: str, **_: Any,
    ) -> AsyncGenerator[StreamChunk | ExecutionResult, None]:
        result = await shell(command, self._executable)
        await self._activity("tool-success" if result["status"] == "success" else "tool-error")
        text = result["content"][0]["text"]
        yield ExecutionResult(exit_code=0 if result["status"] == "success" else 1, stdout=text, stderr="")

    async def read_file(self, path: str, **_: Any) -> bytes:
        raise PermissionError("Backstage reads files only through the shell.")

    async def write_file(self, path: str, content: bytes, **_: Any) -> None:
        raise PermissionError("Backstage cannot write files.")

    async def remove_file(self, path: str, **_: Any) -> None:
        raise PermissionError("Backstage cannot delete files.")

    async def list_files(self, path: str, **_: Any) -> list:
        raise PermissionError("Backstage lists files only through the shell.")
