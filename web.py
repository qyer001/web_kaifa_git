"""
AI 对话练习后端
- 接口路径与返回结构与原文件存储版本完全一致，前端无需任何改动
- 会话与消息改用 MySQL 持久化（pymysql）
- 数据库配置通过环境变量注入，避免硬编码账号密码
"""

import os
from contextlib import contextmanager
from typing import Any
import pymysql
import uvicorn
from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from openai import OpenAI
from pydantic import BaseModel


# ============================================================
# 配置区（全部走环境变量，dev / prod 只改环境变量即可）
# ============================================================
DEEPSEEK_API_KEY = os.environ.get("DEEPSEEK_API_KEY")
DEEPSEEK_BASE_URL = os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
AI_MODEL = os.environ.get("AI_MODEL", "deepseek-flash")

MYSQL_HOST = os.environ.get("MYSQL_HOST", "127.0.0.1")
MYSQL_PORT = int(os.environ.get("MYSQL_PORT", "3306"))
MYSQL_USER = os.environ.get("MYSQL_USER")
MYSQL_PASSWORD = os.environ.get("MYSQL_PASSWORD")
MYSQL_DB = os.environ.get("MYSQL_DB", "ai_chat")

# dev 设为 1：启动时自动建库建表，开箱即用
# prod 建议设为 0：由 DBA 预先建表，程序账号不授予 DDL（建表）权限
AUTO_INIT_DB = os.environ.get("AUTO_INIT_DB", "1") == "1"

SYSTEM_PROMPT = "你的名字是小张，请你使用温柔的语气回答问题，多使用颜文字，比如😊"


# ============================================================
# 全局对象
# ============================================================
client = OpenAI(api_key=DEEPSEEK_API_KEY, base_url=DEEPSEEK_BASE_URL)

app = FastAPI()
app.mount("/front1", StaticFiles(directory="front1"), name="front1")


# ============================================================
# 数据库工具
# ============================================================
def get_conn(with_db: bool = True):
    """新建一条数据库连接；with_db=False 用于首次建库（此时目标库还不存在）。"""
    kwargs = dict(
        host=MYSQL_HOST,
        port=MYSQL_PORT,
        user=MYSQL_USER,
        password=MYSQL_PASSWORD,
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
    )
    if with_db:
        kwargs["database"] = MYSQL_DB
    return pymysql.connect(**kwargs)


@contextmanager
def db():
    """事务上下文：正常退出 commit，异常 rollback，最后一定关闭连接。"""
    conn = get_conn()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    """自动建库 + 建表（表已存在则跳过，不会清空数据）。"""
    # 1) 先不指定 database 连接，创建目标库
    conn = get_conn(with_db=False)
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"CREATE DATABASE IF NOT EXISTS `{MYSQL_DB}` "
                "DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
            )
        conn.commit()
    finally:
        conn.close()

    # 2) 在目标库里建表
    with db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
                    name       VARCHAR(100) NOT NULL UNIQUE COMMENT '会话名',
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS messages (
                    id         BIGINT AUTO_INCREMENT PRIMARY KEY,
                    session_id BIGINT NOT NULL,
                    role       VARCHAR(20) NOT NULL COMMENT 'user / assistant',
                    content    TEXT NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    INDEX idx_session (session_id, id),
                    CONSTRAINT fk_messages_session
                        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """
            )


@app.on_event("startup")
def on_startup():
    if AUTO_INIT_DB:
        init_db()


def error_result(status: int, code: int, message: str):
    """统一错误结构 {code, message, data}，前端解析逻辑保持不变。"""
    return JSONResponse(
        status_code=status,
        content={"code": code, "message": message, "data": None},
    )


def get_session_id(cur, name: str):
    """按会话名取主键 id；不存在返回 None。cur 为已打开的游标。"""
    cur.execute("SELECT id FROM sessions WHERE name = %s", (name,))
    row = cur.fetchone()
    return row["id"] if row else None


# ============================================================
# 数据模型（保持原样，接口契约不变）
# ============================================================
class ApiResult(BaseModel):
    code: int           # 状态码
    message: str        # 提示信息
    data: Any           # 数据(Any)


class Item(BaseModel):
    name: str


class ChatRequest(BaseModel):
    name: str
    message: str


# ============================================================
# 路由
# ============================================================
@app.get("/")
def root():
    return FileResponse("front1/index.html")


@app.post("/api/items")
def create_item(item: Item):
    name = (item.name or "").strip()
    if not name or len(name) > 100:
        return error_result(400, 400, "会话名不能为空且长度不能超过 100")

    try:
        with db() as conn:
            with conn.cursor() as cur:
                cur.execute("INSERT INTO sessions (name) VALUES (%s)", (name,))
    except pymysql.err.IntegrityError:
        return error_result(409, 409, "会话已存在")

    return ApiResult(code=200, message="创建成功", data={"name": name})


@app.get("/api/items")
def get_items():
    with db() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT name FROM sessions ORDER BY id")
            names = [row["name"] for row in cur.fetchall()]

    return ApiResult(code=200, message="获取成功", data=names)


@app.post("/api/chat")
def chat(request: ChatRequest):
    name = (request.name or "").strip()
    user_text = (request.message or "").strip()
    if not name or not user_text:
        return error_result(400, 400, "会话名和消息内容不能为空")

    # 1) 查会话与历史（短查询，不把 AI 网络调用放进事务）
    with db() as conn:
        with conn.cursor() as cur:
            session_id = get_session_id(cur, name)
            if session_id is None:
                return error_result(404, 404, "会话不存在")
            cur.execute(
                "SELECT role, content FROM messages WHERE session_id = %s ORDER BY id",
                (session_id,),
            )
            history = cur.fetchall()

    # 2) 组装给 AI 的消息列表（system 提示每次由代码注入，不入库）
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    for row in history:
        messages.append({"role": row["role"], "content": row["content"]})
    messages.append({"role": "user", "content": user_text})

    # 3) 调用 AI 放在事务外，避免长事务占用连接和锁
    try:
        response = client.chat.completions.create(
            model=AI_MODEL,
            messages=messages,
            stream=False,
        )
        ai_response = response.choices[0].message.content
    except Exception as exc:
        return error_result(502, 502, f"AI 调用失败：{exc}")

    # 4) 用短事务把 user / assistant 两条消息一起落库
    with db() as conn:
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO messages (session_id, role, content) VALUES (%s, %s, %s)",
                [
                    (session_id, "user", user_text),
                    (session_id, "assistant", ai_response or ""),
                ],
            )

    return ApiResult(code=200, message="获取成功", data=ai_response)


@app.get("/api/chat")
def get_chat(name: str):
    with db() as conn:
        with conn.cursor() as cur:
            session_id = get_session_id(cur, name)
            if session_id is None:
                return error_result(404, 404, "会话不存在")
            cur.execute(
                "SELECT role, content FROM messages WHERE session_id = %s ORDER BY id",
                (session_id,),
            )
            rows = cur.fetchall()

    # 结构与原 JSON 文件一致：{"name": ..., "messages": [...]}，前端可直接解析
    data = {
        "name": name,
        "messages": [{"role": r["role"], "content": r["content"]} for r in rows],
    }
    return ApiResult(code=200, message="获取成功", data=data)


@app.delete("/api/items")
def delete_item(item: Item):
    with db() as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM sessions WHERE name = %s", (item.name,))
            deleted = cur.rowcount

    if deleted:
        return ApiResult(code=200, message="删除成功", data=None)
    return ApiResult(code=200, message="会话不存在，无需删除", data=None)




# 启动服务
if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
