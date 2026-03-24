import asyncio
import uuid

import uvicorn
from dotenv import load_dotenv
from pydantic import BaseModel

from .init import JsonStreamingResponse, app, tracer

load_dotenv()


class EchoOutput(BaseModel):
    message: str


class ChatInput(BaseModel):
    message: str
    session_id: str | None = None


class StreamChunk(BaseModel):
    content: str
    chunk_type: str = "text"  # text | thinking | tool_use | error | done


@app.get("/echo")
@tracer.capture_method
def echo(message: str) -> EchoOutput:
    return EchoOutput(message=f"{message}")


@app.post(
    "/chat",
    response_class=JsonStreamingResponse,
    responses={200: JsonStreamingResponse.openapi_response(StreamChunk, "Streaming chat response")},
    openapi_extra={"x-mutation": True},
)
async def chat(input: ChatInput) -> JsonStreamingResponse:
    """Stream orchestrator agent response to the client."""
    session_id = input.session_id or uuid.uuid4().hex

    async def generate():
        from billing_partner_portal_agents.agent.agent import get_agent

        try:
            yield StreamChunk(content="", chunk_type="thinking")

            loop = asyncio.get_event_loop()
            with get_agent(session_id) as orchestrator:
                response = await loop.run_in_executor(None, orchestrator, input.message)
                msg = getattr(response, "message", response)
                # msg is {'role': 'assistant', 'content': [{'text': '...'}]}
                if isinstance(msg, dict):
                    content = msg.get("content", msg)
                    if isinstance(content, list):
                        text = "".join(
                            item.get("text", "") if isinstance(item, dict) else str(item)
                            for item in content
                        )
                    else:
                        text = str(content)
                elif isinstance(msg, list):
                    text = "".join(
                        item.get("text", "") if isinstance(item, dict) else str(item)
                        for item in msg
                    )
                else:
                    text = str(msg)
                yield StreamChunk(content=text, chunk_type="text")

            yield StreamChunk(content="", chunk_type="done")
        except Exception as e:
            import traceback
            traceback.print_exc()
            yield StreamChunk(content=str(e), chunk_type="error")

    return JsonStreamingResponse(generate())


if __name__ == "__main__":
    uvicorn.run("billing_partner_portal_billing_api.main:app", port=8000)
