from dataclasses import dataclass

import httpx
from fastapi import Request
from psycopg_pool import ConnectionPool

from .config import Settings


@dataclass
class State:
    settings: Settings
    users: ConnectionPool
    documents: ConnectionPool
    search: httpx.Client


def state_for(request: Request) -> State:
    return request.app.state.services
