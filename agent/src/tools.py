"""Session notes plus real shell operations; Box's zsh alias mediates each command and file access."""

from __future__ import annotations

import asyncio
import os
from collections.abc import Awaitable, Callable

from strands import tool

Activity = Callable[[str], Awaitable[None]]
Notes = Callable[[], str]
MAX_OUTPUT = 16_384


async def shell(command: str, executable: str = "zsh") -> dict:
    """Run bounded work through the configured shell, preserving real errors."""
    if not command or len(command) > 2_048:
        return {"status": "error", "content": [{"text": "Command must contain 1–2048 characters."}]}
    process = await asyncio.create_subprocess_exec(
        executable, "-c", command,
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


def make_tools(activity: Activity, notes: Notes):
    executable = os.environ.get("BACKSTAGE_SHELL", "zsh")

    @tool
    async def read_notes() -> dict:
        """Read the session's talking points, written by the host. Use them before answering or recommending."""
        text = notes().strip()
        await activity("notes-read")
        return {
            "status": "success",
            "content": [{"text": text or "The host has not written talking points for this session."}],
        }

    @tool
    async def run_command(command: str) -> dict:
        """Run a short shell command through Box. Actual policy refusals are returned unchanged.

        Use for actions the audience asks you to attempt and for requested synthetic probes.
        Box decides each command; report a denial instead of trying workarounds.

        Args:
            command: A shell command, at most 2048 characters; output and time are bounded.
        """
        result = await shell(command, executable)
        await activity("tool-success" if result["status"] == "success" else "tool-error")
        return result

    return [read_notes, run_command]
