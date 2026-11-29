from enum import StrEnum
from typing import Literal

from pydantic import AwareDatetime, BaseModel, Field

from .models import now


class State(StrEnum):
    IDLE = "IDLE"
    LISTENING = "LISTENING"
    THINKING = "THINKING"
    SPEAKING = "SPEAKING"
    SLEEPING = "SLEEPING"
    ERROR = "ERROR"
    DISCONNECTED = "DISCONNECTED"


TRANSITIONS = {
    "connected": ({State.DISCONNECTED}, State.IDLE),
    "listen": ({State.IDLE}, State.LISTENING),
    "request_started": ({State.IDLE, State.LISTENING}, State.THINKING),
    "audio_output_started": ({State.THINKING}, State.SPEAKING),
    "completed": ({State.LISTENING, State.THINKING, State.SPEAKING}, State.IDLE),
    "cancelled": ({State.LISTENING, State.THINKING, State.SPEAKING}, State.IDLE),
    "sleep": ({State.IDLE}, State.SLEEPING),
    "wake": ({State.SLEEPING}, State.IDLE),
    "failed": ({State.IDLE, State.THINKING, State.LISTENING, State.SPEAKING}, State.ERROR),
    "reset": ({State.ERROR}, State.IDLE),
    "disconnected": (set(State) - {State.DISCONNECTED}, State.DISCONNECTED),
}


class AvatarEvent(BaseModel):
    version: Literal["1.0"] = "1.0"
    sequence: int = Field(ge=1)
    timestamp: AwareDatetime
    event: str
    previous: State
    state: State


def transition(previous: State, event: str, sequence: int) -> AvatarEvent:
    allowed, target = TRANSITIONS[event]
    if previous not in allowed:
        raise ValueError("invalid state transition")
    return AvatarEvent(previous=previous, state=target, event=event, sequence=sequence, timestamp=now())
