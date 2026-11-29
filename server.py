"""
server_fastapi.py - FastAPI version of the backend. The front end in ./static is unchanged.

Install: pip install fastapi uvicorn
Run:     uvicorn server_fastapi:app --host 0.0.0.0 --port 8000
Open:    http://localhost:8000

Keep this file next to agents.py, with the front end in ./static
"""
import json
import traceback
from pathlib import Path

from fastapi import FastAPI, Query
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from agents import build_reader_agent, build_search_agent, writer_chain, critic_chain

BASE_DIR = Path(__file__).parent
STATIC_DIR = BASE_DIR / "static"

app = FastAPI(title="Research desk")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def sse(event: str, data: dict) -> str:
    """Format one Server-Sent Event."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def stream_pipeline(topic: str):
    """
    Same four steps as run_research_pipeline, yielding progress as it goes.

    This is a plain (sync) generator on purpose: agent.invoke() and chain.invoke()
    are blocking calls, and Starlette runs sync generators in a worker thread,
    so they won't freeze the event loop. If you switch to async generators,
    use ainvoke() or wrap calls with run_in_threadpool.
    """
    state = {}
    current = "search"
    try:
        # Step 1 - search
        current = "search"
        yield sse("step", {"step": "search", "status": "running"})
        search_agent = build_search_agent()
        search_result = search_agent.invoke({
            "messages": [("user", f"Find recent, reliable and detailed information about: {topic}")]
        })
        state["search_results"] = search_result["messages"][-1].content
        yield sse("step", {"step": "search", "status": "done", "content": state["search_results"]})

        # Step 2 - read
        current = "read"
        yield sse("step", {"step": "read", "status": "running"})
        reader_agent = build_reader_agent()
        reader_result = reader_agent.invoke({
            "messages": [("user",
                f"Based on the following search results about '{topic}', "
                f"pick the most relevant URL and scrape it for deeper content.\n\n"
                f"Search Results:\n{state['search_results'][:800]}"
            )]
        })
        state["scraped_content"] = reader_result["messages"][-1].content
        yield sse("step", {"step": "read", "status": "done", "content": state["scraped_content"]})

        # Step 3 - write
        current = "write"
        yield sse("step", {"step": "write", "status": "running"})
        research_combined = (
            f"SEARCH RESULTS : \n {state['search_results']} \n\n"
            f"DETAILED SCRAPED CONTENT : \n {state['scraped_content']}"
        )
        state["report"] = writer_chain.invoke({"topic": topic, "research": research_combined})
        yield sse("step", {"step": "write", "status": "done", "content": str(state["report"])})

        # Step 4 - review
        current = "review"
        yield sse("step", {"step": "review", "status": "running"})
        state["feedback"] = critic_chain.invoke({"report": state["report"]})
        yield sse("step", {"step": "review", "status": "done", "content": str(state["feedback"])})

        yield sse("complete", {})
    except Exception as exc:  # surface the failure in the UI
        traceback.print_exc()
        yield sse("error", {"step": current, "message": str(exc) or exc.__class__.__name__})


SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/research")
def research(topic: str = Query("", max_length=300)):
    topic = topic.strip()
    if not topic:
        return StreamingResponse(
            iter([sse("error", {"step": "search", "message": "Enter a topic first."})]),
            media_type="text/event-stream",
            headers=SSE_HEADERS,
        )
    return StreamingResponse(
        stream_pipeline(topic),
        media_type="text/event-stream",
        headers=SSE_HEADERS,
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("server_fastapi:app", host="0.0.0.0", port=8000)