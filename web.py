import json
import os
from typing import Any
from fastapi import FastAPI
from openai import OpenAI
from pydantic import BaseModel
from starlette.responses import FileResponse
from fastapi.staticfiles import StaticFiles


#创建与ai交互的客户端对象
client = OpenAI(api_key=os.environ.get("DEEPSEEK_API_KEY"),base_url="https://api.deepseek.com",)


#创建 API 实例
app = FastAPI()


#静态文件服务(css, js)
app.mount("/front1", StaticFiles(directory="front1"), name="front1")


#创建目录 items
if not os.path.exists("items"):
    os.makedirs("items")


# 定义API接口
@app.get("/")
def root():
    return FileResponse("front1/index.html")


# 定义 API 返回结果数据模型
class ApiResult(BaseModel):
    code: int           # 状态码
    message: str        # 提示信息
    data: Any           # 数据(Any)


# 定义目录元素数据模型
class Item(BaseModel):
    name: str


# 定义聊天请求数据模型
class ChatRequest(BaseModel):
    name: str
    message: str


#获取文件名
def get_file_name(name):
    return f"items/{name}.json"


#创建目录元素
@app.post("/api/items")
def create_item(item: Item):

    #生成名字
    name = item.name

    #保存元素
    session_data = {
        "name": name,
        "messages": []
    }
    with open(f"items/{name}.json", "w") as f:
        json.dump(session_data, f, indent=4, ensure_ascii=False)

    #返回结果
    return ApiResult(code=200, message="创建成功", data={"name": name})


#获取列表
@app.get("/api/items")
def get_items():

    # 获取目录下所有文件
    files = os.listdir("items")

    # 获取文件中的 json name
    json_files = [file.split(".")[0] for file in files]

    # 返回结果
    return ApiResult(code=200, message="获取成功", data=json_files)


# 与 AI 交互
@app.post("/api/chat")
def chat(request: ChatRequest):

    # 加载json文件数据
    file_name = get_file_name(request.name)
    with open(file_name, "r", encoding="utf-8") as f:
        data = json.load(f)

    #构建消息列表
    messages = [{"role": "system", "content": "你的名字是小张，请你使用温柔的语气回答问题，多使用颜文字，比如😊"}]
    for message in data["messages"]:
        messages.append(message)
    messages.append({"role": "user", "content": request.message})

    # 调用 AI 获取回复
    response = client.chat.completions.create(
        model="deepseek-flash",
        messages=messages,
        stream=False
    )

    # 获得回复
    ai_response = response.choices[0].message.content

    # 更新json文件数据
    messages.pop(0)
    messages.append({"role": "assistant", "content": ai_response})
    data["messages"] = messages

    # 保存json文件数据
    with open(file_name, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=4)

    # 返回结果
    return ApiResult(code=200, message="获取成功", data=ai_response)


# 获取聊天记录
@app.get("/api/chat")
def get_chat(name: str):
    with open(f"items/{name}.json", "r", encoding="utf-8") as f:
        data = json.load(f)
    return ApiResult(code=200, message="获取成功", data=data)


# 删除目录元素
@app.delete("/api/items")
def delete_item(item: Item):
    if os.path.exists(f"items/{item.name}.json"):
        os.remove(f"items/{item.name}.json")
        return ApiResult(code=200, message="删除成功", data=None)


# 启动服务
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)