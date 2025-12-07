import uuid
import json
import threading
from typing_extensions import TypedDict, NotRequired
from groq import Groq
from langgraph.graph import StateGraph, START, END
from langgraph.checkpoint.memory import InMemorySaver
from dotenv import load_dotenv
import os
import pandas as pd
from langchain_community.tools import DuckDuckGoSearchRun

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

# ---------- Configuration ----------
DATA_FILE = "data.json"
STATIC_DIR = "static"

# Load environment
load_dotenv()

# ---------- Load Sheets ----------
pd.set_option('display.max_colwidth', None)
pd.set_option('display.width', 2000)
pd.set_option('display.max_rows', None)

SHEET_ID = "1lRZrQy5Ta8VVF4cgK81pkLog8-rS3DqTWeVzQ7-3ErE"
CSV_URL = f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=csv"

FITNESS_SHEET_ID = "15y5Znc9cr4iNPrAMBJS9Ry4kG4iG5oV7qPQyIf0KnAc"
FITNESS_CSV_URL = f"https://docs.google.com/spreadsheets/d/{FITNESS_SHEET_ID}/export?format=csv"

try:
    df = pd.read_csv(CSV_URL)
except Exception as e:
    print(f"[WARN] Could not load medical sheet: {e}")
    df = pd.DataFrame(columns=["Disease / Condition", "Typical Treatment Type (General)", "Notes"])

try:
    df_fitness = pd.read_csv(FITNESS_CSV_URL)
except Exception as e:
    print(f"[WARN] Could not load fitness sheet: {e}")
    df_fitness = pd.DataFrame(columns=["Diet Plan", "Health Benefit"])

# DuckDuckGo Search Tool
search_tool = DuckDuckGoSearchRun()

# ---------- Thread-safe JSON data file handling ----------
data_lock = threading.Lock()

def _ensure_data_file():
    if not os.path.exists(DATA_FILE):
        with open(DATA_FILE, "w", encoding="utf-8") as f:
            json.dump({}, f, indent=2)

def load_data():
    _ensure_data_file()
    with data_lock:
        with open(DATA_FILE, "r", encoding="utf-8") as f:
            try:
                return json.load(f)
            except json.JSONDecodeError:
                return {}

def save_data(data):
    with data_lock:
        with open(DATA_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)

# ---------- Groq client ----------
client = Groq(api_key=os.getenv("GROQ_API_KEY"))

def call_groq_model(model: str, prompt: str) -> str:
    response = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": prompt}]
    )
    return response.choices[0].message.content

# ---------- Agents (kept logic) ----------
class State(TypedDict):
    user_input: str
    agent: NotRequired[str]
    result: NotRequired[str]

def agent1_router(state: State):
    user_text = state["user_input"]

    router_prompt = f"""
    You are an intent classifier.

    Your job:
    - If the user's question is medical, health symptoms, diseases, diagnosis, medicine → reply "agent2"
    - If the question is fitness, exercise, gym, bodybuilding, diet plans, weight loss → reply "agent3"

    Only reply with EXACTLY: agent2 or agent3

    Query: {user_text}
    """

    selected_agent = call_groq_model("llama-3.1-8b-instant", router_prompt).strip().lower()

    if selected_agent not in ["agent2", "agent3"]:
        selected_agent = "agent2"

    return {"agent": selected_agent}

def agent2_medical(state: State):
    user_text = state["user_input"]
    query = user_text.lower()

    sheet_conditions = df["Disease / Condition"].str.lower().tolist() if not df.empty else []

    matched_index = None
    for idx, condition in enumerate(sheet_conditions):
        if condition in query:
            matched_index = idx
            break

    sheet_info = ""
    used_source = ""

    if matched_index is not None:
        used_source = "sheet"
        row = df.iloc[matched_index]
        condition = row.get("Disease / Condition", "")
        treatment = row.get("Typical Treatment Type (General)", "")
        notes = row.get("Notes", "")

        sheet_info = f"""
Database Match Found:
Condition: {condition}
General Treatment: {treatment}
Notes: {notes}
"""
    else:
        used_source = "search"
        sheet_info = "No database match found."

    search_info = ""
    if used_source == "search":
        try:
            search_results = search_tool.invoke(user_text)
            search_info = f"\nDuckDuckGo Search Results:\n{search_results}\n"
        except Exception as e:
            search_info = f"Search error: {e}"

    medical_prompt = f"""
You are a professional medical assistant.

User query: {user_text}

Below is information collected for you:

=== Medical Database Info ===
{sheet_info}

=== Search Info (if database had no match) ===
{search_info}

Using the information above, provide:
- clear medical explanation
- possible causes
- when to see a doctor
- simple advice

Do NOT give strict prescriptions, antibiotics, or drug names.
"""

    answer = call_groq_model("openai/gpt-oss-120b", medical_prompt)

    return {"result": answer}

def agent3_fitness(state: State):
    user_text = state["user_input"]
    query = user_text.lower()

    fitness_items = df_fitness["Diet Plan"].str.lower().tolist() if not df_fitness.empty else []

    matched_index = None
    for idx, item in enumerate(fitness_items):
        if item in query:
            matched_index = idx
            break

    sheet_info = ""
    used_source = ""

    if matched_index is not None:
        used_source = "sheet"
        row = df_fitness.iloc[matched_index]
        diet_plan = row.get("Diet Plan", "")
        benefit = row.get("Health Benefit", "")

        sheet_info = f"""
Database Match Found:
Diet Plan: {diet_plan}
Health Benefit: {benefit}
"""
    else:
        used_source = "search"
        sheet_info = "No fitness database match found."

    search_info = ""
    if used_source == "search":
        try:
            search_results = search_tool.invoke(user_text)
            search_info = f"\nDuckDuckGo Search Results:\n{search_results}\n"
        except Exception as e:
            search_info = f"Search error: {e}"

    fitness_prompt = f"""
You are a professional fitness trainer.

User question: {user_text}

=== Database Info ===
{sheet_info}

=== Search Info ===
{search_info}

Provide:
- workout plan
- weekly routine
- diet guidance
- progression tips
"""

    answer = call_groq_model("llama-3.3-70b-versatile", fitness_prompt)

    return {"result": answer}

# ---------- Workflow graph ----------
workflow = StateGraph(State)
workflow.add_node("router", agent1_router)
workflow.add_node("agent2", agent2_medical)
workflow.add_node("agent3", agent3_fitness)
workflow.add_conditional_edges(
    "router",
    lambda state: state["agent"],
    {
        "agent2": "agent2",
        "agent3": "agent3",
    }
)
workflow.add_edge(START, "router")
workflow.add_edge("agent2", END)
workflow.add_edge("agent3", END)
checkpointer = InMemorySaver()
graph = workflow.compile(checkpointer=checkpointer)

# ---------- FastAPI app ----------
app = FastAPI()

# Allow frontend (likely served from same host) to call API. Adjust origins as needed.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # change to specific origin in production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- Pydantic models for API ----------
class ChatRequest(BaseModel):
    message: str
    conversation_id: str | None = None  # optional: if not provided, a new conversation created by frontend earlier

class CreateConversationRequest(BaseModel):
    title: str | None = "New Conversation"

# ---------- Helper functions ----------
def _now_time_str():
    from datetime import datetime
    return datetime.now().strftime("%I:%M %p")

# ---------- API endpoints ----------

@app.get("/api/conversations")
def get_conversations():
    """
    Returns a dict of conversations: { conversation_id: { title, messages: [{role, content, time}] } }
    Also returns a lightweight list for history view.
    """
    data = load_data()
    # Provide a lightweight history array for quick rendering
    history = [
        {
            "id": conv_id,
            "title": conv.get("title", "Conversation"),
            "last_time": conv.get("messages", [])[-1]["time"] if conv.get("messages") else "",
            "excerpt": (conv.get("messages", [])[-1]["content"][:100] + "...") if conv.get("messages") else ""
        }
        for conv_id, conv in sorted(data.items(), key=lambda t: t[1].get("last_updated", ""), reverse=True)
    ]
    return {"conversations": data, "history": history}

@app.post("/api/conversations")
def create_conversation(req: CreateConversationRequest):
    data = load_data()
    conv_id = str(uuid.uuid4())
    title = req.title or "New Conversation"
    data[conv_id] = {
        "title": title,
        "messages": [],
        "created_at": _now_time_str(),
        "last_updated": _now_time_str()
    }
    save_data(data)
    return {"conversation_id": conv_id, "title": title}

@app.post("/api/chat/")
def chat(request: ChatRequest):
    user_msg = request.message
    conv_id = request.conversation_id

    # If conversation id not provided, create a new conversation
    data = load_data()
    if not conv_id:
        conv_id = str(uuid.uuid4())
        data[conv_id] = {
            "title": "New Conversation",
            "messages": [],
            "created_at": _now_time_str(),
            "last_updated": _now_time_str()
        }

    if conv_id not in data:
        raise HTTPException(status_code=404, detail="Conversation ID not found")

    # Append user's message to conversation
    user_entry = {"role": "user", "content": user_msg, "time": _now_time_str()}
    data[conv_id].setdefault("messages", []).append(user_entry)
    data[conv_id]["last_updated"] = _now_time_str()
    save_data(data)

    # Run graph to get response (keeps your workflow)
    try:
        output = graph.invoke(
            {"user_input": user_msg},
            config={"thread_id": f"thread-{uuid.uuid4()}"}
        )
    except Exception as e:
        # If model call fails, return a graceful fallback
        output = {"agent": "agent2", "result": "Sorry, I couldn't reach the model right now. Try again later."}
        print(f"[ERROR] graph.invoke failed: {e}")

    agent = output.get("agent", "unknown")
    answer = output.get("result", "")

    # Append AI response to conversation
    ai_entry = {"role": "ai", "content": answer, "time": _now_time_str()}
    data = load_data()
    data[conv_id].setdefault("messages", []).append(ai_entry)
    data[conv_id]["last_updated"] = _now_time_str()
    save_data(data)

    return {
        "conversation_id": conv_id,
        "agent": agent,
        "response": answer
    }

# Serve static frontend (index.html, script.js, styles.css) from / (root)
# Mount static files AFTER API routes to avoid conflicts
if os.path.isdir(STATIC_DIR):
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
else:
    print(f"[WARN] Static directory '{STATIC_DIR}' not found. Frontend won't be served automatically.")

















# import uuid
# from typing_extensions import TypedDict, NotRequired
# from groq import Groq
# from langgraph.graph import StateGraph, START, END
# from langgraph.checkpoint.memory import InMemorySaver
# from dotenv import load_dotenv
# import os
# import pandas as pd
# from langchain_community.tools import DuckDuckGoSearchRun


# from fastapi import FastAPI
# from pydantic import BaseModel

# # Load Medical Sheet at Startup
# pd.set_option('display.max_colwidth', None)
# pd.set_option('display.width', 2000)
# pd.set_option('display.max_rows', None)

# SHEET_ID = "1lRZrQy5Ta8VVF4cgK81pkLog8-rS3DqTWeVzQ7-3ErE"
# CSV_URL = f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=csv"

# df = pd.read_csv(CSV_URL)

# # Load Fitness Sheet at Startup
# FITNESS_SHEET_ID = "15y5Znc9cr4iNPrAMBJS9Ry4kG4iG5oV7qPQyIf0KnAc"
# FITNESS_CSV_URL = f"https://docs.google.com/spreadsheets/d/{FITNESS_SHEET_ID}/export?format=csv"

# df_fitness = pd.read_csv(FITNESS_CSV_URL)

# # DuckDuckGo Search Tool
# search_tool = DuckDuckGoSearchRun()

# # State definition
# class State(TypedDict):
#     user_input: str
#     agent: NotRequired[str]
#     result: NotRequired[str]

# load_dotenv()

# # Groq client setup
# client = Groq(api_key=os.getenv("GROQ_API_KEY"))

# # Share LLM caller
# def call_groq_model(model: str, prompt: str) -> str:
#     response = client.chat.completions.create(
#         model=model,
#         messages=[{"role": "user", "content": prompt}]
#     )
#     return response.choices[0].message.content  

# #   AGENT 1 → ROUTER
# def agent1_router(state: State):
#     user_text = state["user_input"]

#     router_prompt = f"""
#     You are an intent classifier.

#     Your job:
#     - If the user's question is medical, health symptoms, diseases, diagnosis, medicine → reply "agent2"
#     - If the question is fitness, exercise, gym, bodybuilding, diet plans, weight loss → reply "agent3"

#     Only reply with EXACTLY: agent2 or agent3

#     Query: {user_text}
#     """

#     selected_agent = call_groq_model("llama-3.1-8b-instant", router_prompt).strip().lower()

#     # Safety fallback
#     if selected_agent not in ["agent2", "agent3"]:
#         selected_agent = "agent2"

#     return {"agent": selected_agent}

# #   AGENT 2 → MEDICAL RESPONSE AGENT
# def agent2_medical(state: State):
#     user_text = state["user_input"]
#     query = user_text.lower()

#     sheet_conditions = df["Disease / Condition"].str.lower().tolist()

#     matched_index = None
#     for idx, condition in enumerate(sheet_conditions):
#         if condition in query:
#             matched_index = idx
#             break

#     sheet_info = ""
#     used_source = ""

#     if matched_index is not None:
#         print("\n[INFO] Sheet data matched. Using database.\n")
#         used_source = "sheet"

#         row = df.iloc[matched_index]
#         condition = row["Disease / Condition"]
#         treatment = row["Typical Treatment Type (General)"]
#         notes = row["Notes"]

#         sheet_info = f"""
# Database Match Found:
# Condition: {condition}
# General Treatment: {treatment}
# Notes: {notes}
# """
#     else:
#         print("\n[INFO] No sheet match. Triggering DuckDuckGo Search...\n")
#         used_source = "search"
#         sheet_info = "No database match found."

#     search_info = ""
#     if used_source == "search":
#         try:
#             search_results = search_tool.invoke(user_text)
#             search_info = f"\nDuckDuckGo Search Results:\n{search_results}\n"
#         except Exception as e:
#             search_info = f"Search error: {e}"

#     medical_prompt = f"""
# You are a professional medical assistant.

# User query: {user_text}

# Below is information collected for you:

# === Medical Database Info ===
# {sheet_info}

# === Search Info (if database had no match) ===
# {search_info}

# Using the information above, provide:
# - clear medical explanation
# - possible causes
# - when to see a doctor
# - simple advice

# Do NOT give strict prescriptions, antibiotics, or drug names.
# """

#     answer = call_groq_model("openai/gpt-oss-120b", medical_prompt)

#     print(f"\n[DEBUG] Agent used source: {used_source.upper()}\n")

#     return {"result": answer}

# #   AGENT 3 → FITNESS RESPONSE AGENT
# def agent3_fitness(state: State):
#     user_text = state["user_input"]
#     query = user_text.lower()

#     fitness_items = df_fitness["Diet Plan"].str.lower().tolist()

#     matched_index = None
#     for idx, item in enumerate(fitness_items):
#         if item in query:
#             matched_index = idx
#             break

#     sheet_info = ""
#     used_source = ""

#     if matched_index is not None:
#         print("\n[INFO] Fitness sheet matched. Using database.\n")
#         used_source = "sheet"

#         row = df_fitness.iloc[matched_index]
#         diet_plan = row["Diet Plan"]
#         benefit = row["Health Benefit"]

#         sheet_info = f"""
# Database Match Found:
# Diet Plan: {diet_plan}
# Health Benefit: {benefit}
# """
#     else:
#         print("\n[INFO] No fitness sheet match. Triggering DuckDuckGo Search...\n")
#         used_source = "search"
#         sheet_info = "No fitness database match found."

#     search_info = ""
#     if used_source == "search":
#         try:
#             search_results = search_tool.invoke(user_text)
#             search_info = f"\nDuckDuckGo Search Results:\n{search_results}\n"
#         except Exception as e:
#             search_info = f"Search error: {e}"

#     fitness_prompt = f"""
# You are a professional fitness trainer.

# User question: {user_text}

# === Database Info ===
# {sheet_info}

# === Search Info ===
# {search_info}

# Provide:
# - workout plan
# - weekly routine
# - diet guidance
# - progression tips
# """

#     answer = call_groq_model("llama-3.3-70b-versatile", fitness_prompt)

#     print(f"\n[DEBUG] Agent3 used source: {used_source.upper()}\n")

#     return {"result": answer}

# # WORKFLOW GRAPH
# workflow = StateGraph(State)

# workflow.add_node("router", agent1_router)
# workflow.add_node("agent2", agent2_medical)
# workflow.add_node("agent3", agent3_fitness)

# workflow.add_conditional_edges(
#     "router",
#     lambda state: state["agent"],
#     {
#         "agent2": "agent2",
#         "agent3": "agent3",
#     }
# )

# workflow.add_edge(START, "router")
# workflow.add_edge("agent2", END)
# workflow.add_edge("agent3", END)

# checkpointer = InMemorySaver()
# graph = workflow.compile(checkpointer=checkpointer)

# #FASTAPI SETUP

# app = FastAPI()

# class ChatRequest(BaseModel):
#     message: str

# @app.post("/chat/")
# def chat(request: ChatRequest):
#     user_msg = request.message

#     output = graph.invoke(
#         {"user_input": user_msg},
#         config={"thread_id": f"thread-{uuid.uuid4()}"}
#     )

#     return {
#         "agent": output.get("agent", "unknown"),
#         "response": output.get("result", "")
#     }
