"""Exercise the read-only HTTP server using the official MCP SDK."""

import argparse
import asyncio
from importlib.metadata import version
from uuid import uuid4

import httpx2 as httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client


async def run(url):
    async with httpx.AsyncClient(base_url=url, trust_env=False) as client:
        login = await client.post(
            "/api/v1/auth/register",
            json={"email": f"{uuid4().hex}@mcp.example.test", "password": uuid4().hex},
        )
        login.raise_for_status()
        client.headers["Authorization"] = "Bearer " + login.json()["access_token"]
        policy = (await client.get("/api/v1/settings/privacy")).json()
        (
            await client.put(
                "/api/v1/settings/consent",
                json={"accepted": True, "policy_version": policy["policy_version"]},
            )
        ).raise_for_status()
        path = "/api/v2/mcp/tokens"
        grant = await client.post(path, json={"scopes": ["summary:read"]})
        grant.raise_for_status()
        token = grant.json()
        try:
            headers = {"Authorization": "Bearer " + token["access_token"]}
            async with httpx.AsyncClient(headers=headers, trust_env=False) as http:
                async with streamable_http_client(url + "/mcp", http_client=http) as (reader, writer):
                    async with ClientSession(reader, writer) as session:
                        initialized = await session.initialize()
                        tools = await session.list_tools()
                        assert [item.name for item in tools.tools] == ["get_daily_summary"]
                        result = await session.call_tool("get_daily_summary", {"day": "2026-11-26"})
                        assert not result.is_error and result.structured_content["untrusted_content"]
                        print(
                            f"MCP SDK {version('mcp')}: {initialized.protocol_version}, list and call passed"
                        )
        finally:
            (await client.delete(f"{path}/{token['id']}")).raise_for_status()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8082")
    asyncio.run(run(parser.parse_args().url.rstrip("/")))
