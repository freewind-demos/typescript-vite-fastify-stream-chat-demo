# TypeScript Vite Fastify Stream Chat Demo

## 简介

这个 Demo 演示一个最小可运行的“前端聊天框 + Node API 流式返回”方案。

页面很简单：你输入一句话，浏览器发 `POST /api/chat`，Fastify 不会一次性把整句返回，而是每隔一小段时间只返回一个字。前端不用 `response.text()` 一次性读完，而是拿到底层 `ReadableStream`，一段一段地读，所以你会看到回复像聊天软件一样慢慢长出来。

这个 Demo 的重点不是 UI，而是把下面这条链路讲清楚：

```text
浏览器 fetch
  -> Fastify 收到请求
  -> 服务端分段 write
  -> 浏览器 reader.read()
  -> 前端把 chunk 追加到当前消息
  -> 页面上的回复持续增长
```

## 快速开始

### 环境要求

- Node.js 20+
- pnpm 10+

### 安装依赖

```bash
pnpm install
```

### 运行

```bash
pnpm dev
```

`pnpm dev` 会同时启动：

- Fastify API：`http://127.0.0.1:37861`
- Vite 前端：默认 `http://127.0.0.1:5173`

Vite 已经把 `/api` 代理到 Fastify，所以浏览器里只需要请求相对路径 `/api/chat`。

### 构建

```bash
pnpm build
```

### 预览构建后的前端

先在一个终端启动编译后的 API：

```bash
pnpm serve:api
```

再在另一个终端启动 Vite 预览：

```bash
pnpm preview
```

## 概念讲解

### 第一部分：什么叫“流式返回”

很多接口是“整包返回”的。

也就是服务端要先把完整结果全部准备好，然后一次性发给浏览器。前端通常会这样写：

```ts
const response = await fetch('/api/chat')
const text = await response.text()
console.log(text)
```

这意味着：

1. 后端不发完，前端就拿不到完整内容。
2. 用户只能最后一下看到整段文本。
3. 中间没有“边生成边显示”的过程。

流式返回正好相反。它不是等全部内容准备完再一起返回，而是：

1. 先建立响应。
2. 后端生成一点，就写一点。
3. 浏览器收到一点，就读一点。
4. 前端读到一点，就立刻更新 UI。

所以“流式”的关键，不是返回值的数据结构多特殊，而是：

- 响应不是一次性结束。
- 内容被拆成多个片段连续到达。
- 前端在响应尚未结束时就开始处理这些片段。

### 第二部分：服务端到底做了什么

后端核心在 `server/index.ts`。

这里最重要的部分不是业务逻辑，而是这几个动作：

```ts
reply.hijack()
reply.raw.writeHead(200, {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  'X-Accel-Buffering': 'no',
})

for (const character of Array.from(message)) {
  if (request.raw.aborted || reply.raw.destroyed) {
    break
  }

  reply.raw.write(character)
  await sleep(280)
}

reply.raw.end()
```

把它拆开理解：

#### 1. `reply.hijack()`

默认情况下，Fastify 会帮你管理响应，比如你 `return { ok: true }`，它会自动序列化、自动结束响应。

但流式返回不是“把一个最终结果 return 回去”这么简单。你需要自己决定：

- 什么时候开始发响应头
- 什么时候写一小段内容
- 什么时候结束响应

所以这里调用 `reply.hijack()`，意思是：

“这一条响应我自己接管，Fastify 不要再按普通 JSON/文本响应那套流程替我收尾。”

#### 2. `reply.raw.writeHead(...)`

这里拿到的是 Node 原始响应对象 `reply.raw`。

`writeHead` 会先把响应头发出去。响应头一发出去，浏览器就知道：

- 状态码是 `200`
- 内容类型是 `text/plain; charset=utf-8`
- 这是一个可以持续接收数据的正文

注意这里虽然没手写 `Transfer-Encoding: chunked`，但在这种“不提前声明 `Content-Length`，又持续 write 内容”的场景下，Node/HTTP 会按分块响应的方式传输。

这就是你在网络层看到“不是一次性整包返回”的根本原因。

#### 3. `reply.raw.write(character)`

这一句是整个 Demo 最关键的动作。

每调用一次：

- 服务端就往响应体里追加一小段数据
- TCP/HTTP 会把这段数据尽快往客户端送
- 浏览器端的 `ReadableStream` 就有机会读到新的 chunk

这里为了演示方便，写的是“一个字”。

真实项目里你完全可以写：

- 一个 token
- 一行日志
- 一段 markdown
- 一段 JSON line
- 一个任务进度事件

#### 4. `await sleep(280)`

这个不是流式必须的，只是为了把效果放慢，好观察。

如果去掉它，后端还是流式，只是分片会更快到达，人眼可能看起来接近“一次性出来”。

#### 5. `reply.raw.end()`

这一步表示：

“流结束了，后面没有更多 chunk 了。”

只有调用 `end()` 之后，浏览器 reader 才会读到 `done: true`。

### 第三部分：浏览器为什么能在没结束时就开始显示

前端核心在 `src/main.tsx` 的 `consumeStream()`。

关键代码是：

```ts
const response = await fetch('/api/chat', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ message }),
  signal: controller.signal,
})

if (!response.body) {
  throw new Error('The browser did not expose a response stream.')
}

const reader = response.body.getReader()
const decoder = new TextDecoder()

while (true) {
  const { done, value } = await reader.read()

  if (done) {
    break
  }

  const chunk = decoder.decode(value, { stream: true })

  if (chunk.length > 0) {
    updateMessage(assistantMessageId, (assistantMessage) => ({
      ...assistantMessage,
      text: assistantMessage.text + chunk,
    }))
  }
}

const tail = decoder.decode()
```

这段代码的意思不是“等全部返回再读”，而是：

#### 1. `await fetch(...)`

这里并不代表“整个响应体已经读完”。

在流式场景里，`fetch()` resolve 的时机通常是：

- 连接建立好了
- 响应头到了
- 可以开始读正文了

此时响应体可能还在源源不断地到达。

#### 2. `response.body`

`response.body` 是浏览器暴露出来的 `ReadableStream<Uint8Array>`。

它不是一个字符串。

它更像一个“还在持续进货的传送带”，后端每写一点，这里就可能多一点可读数据。

#### 3. `getReader()`

拿到 `reader` 之后，你就可以手动控制读取过程。

每次调用：

```ts
const { done, value } = await reader.read()
```

你会得到两种结果：

- `done === false`
  说明又读到了一段二进制数据，放在 `value` 里
- `done === true`
  说明流已经彻底结束，没有更多内容

#### 4. 为什么还要 `TextDecoder`

浏览器读到的不是字符串，而是字节：

```ts
Uint8Array
```

这些字节要解码成 UTF-8 文本，才能显示给人看。

所以需要：

```ts
const decoder = new TextDecoder()
decoder.decode(value, { stream: true })
```

这里的 `{ stream: true }` 很重要。

原因是一个中文字符可能由多个字节组成，而网络分片不保证刚好按“字符边界”切开。也就是说：

- 这次读到的 chunk 可能只拿到一个中文字符的一半字节
- 剩下的一半会在下一次 `read()` 才到

`TextDecoder` 在 `stream: true` 模式下会帮你缓存这种“不完整字符”，等下一段到了再一起拼好，避免乱码。

最后再调用一次：

```ts
const tail = decoder.decode()
```

这是为了把 decoder 内部可能残留的最后一点缓存冲出来。

### 第四部分：前端 UI 是怎么一边收一边长出来的

这里还有一个很关键的点：前端不是每收到一个 chunk 就新建一条消息，而是先插入一个“空的 assistant 消息”，后面所有 chunk 都往这同一条消息里追加。

代码是：

```ts
setMessages((currentMessages) => [
  ...currentMessages,
  {
    id: userMessageId,
    role: 'user',
    text: message,
    status: 'done',
  },
  {
    id: assistantMessageId,
    role: 'assistant',
    text: '',
    status: 'streaming',
  },
])
```

然后每次读到新 chunk，就按 `assistantMessageId` 找到这条消息并改写：

```ts
updateMessage(assistantMessageId, (assistantMessage) => ({
  ...assistantMessage,
  text: assistantMessage.text + chunk,
}))
```

这就解释了为什么页面上不是不停新增很多小气泡，而是“同一个回复气泡慢慢变长”。

回复结束后，再把状态改成 `done`：

```ts
updateMessage(assistantMessageId, (assistantMessage) => ({
  ...assistantMessage,
  status: 'done',
}))
```

因此页面行为就是：

1. 用户消息先出现。
2. 立刻插入一条空的 API 消息。
3. 这条 API 消息不断追加文本。
4. 当流结束时，loading 状态消失。

### 第五部分：这背后的网络原理到底是什么

如果你把这个 Demo 想得太“魔法”，就容易糊涂。

其实它背后没有什么特别玄的协议，核心还是普通 HTTP，只是响应体不是一次性发完。

你可以把一次完整过程想成这样：

1. 浏览器发 `POST /api/chat`。
2. Fastify 收到请求，校验参数。
3. 服务器先把响应头发出去。
4. 服务器进入循环，每隔 `280ms` 写一个字符。
5. 网络把这些字符分多次送到浏览器。
6. 浏览器的 `response.body` 持续收到新的字节块。
7. `reader.read()` 每次取出一块。
8. `TextDecoder` 把字节转成文本。
9. React 状态更新，页面重新渲染。
10. 服务器调用 `end()`，浏览器读到 `done: true`，本次流结束。

你可以把它类比成水管：

- 普通接口像“一次性把一桶水倒给你”
- 流式接口像“先接上水管，水一点一点流过来”

前端如果只会 `response.text()`，就等于拿着桶等整管水流完再看。  
前端如果会 `ReadableStream + reader.read()`，就等于水一出来你就能立刻用。

### 第六部分：为什么这里不用 SSE 或 WebSocket

这个 Demo 故意只用最简单的 HTTP 请求加响应流，原因是它更接近很多 LLM SDK 的底层使用方式。

这里的目标不是做双向实时通信，而是：

- 浏览器发一次请求
- 服务端持续返回内容
- 直到结束

这正好适合普通 HTTP response stream。

和几种常见方案对比一下：

- `response.text()`
  最简单，但只能最后一次性拿完整结果
- HTTP response stream
  适合“单次请求，持续吐结果”
- SSE
  更适合服务端主动推送事件，消息格式也更偏事件流
- WebSocket
  更适合真正的双向长期连接

所以这里选 response stream，不是因为它最强，而是因为它最贴这个问题本身。

## 完整示例

### 后端完整示例

```ts
import Fastify from 'fastify'

type ChatRequestBody = {
  message?: string
}

const app = Fastify({ logger: true })
const host = '127.0.0.1'
const port = 37861

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

app.post<{ Body: ChatRequestBody }>('/api/chat', async (request, reply) => {
  const message = request.body?.message?.trim()

  if (!message) {
    reply.code(400)

    return {
      error: 'message is required',
    }
  }

  reply.hijack()
  reply.raw.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  })

  for (const character of Array.from(message)) {
    if (request.raw.aborted || reply.raw.destroyed) {
      break
    }

    reply.raw.write(character)
    await sleep(280)
  }

  reply.raw.end()
})

await app.listen({ host, port })
```

执行顺序可以这样理解：

1. 浏览器发请求。
2. 服务端校验输入。
3. 服务端立即开始响应，而不是等全部内容准备完。
4. 服务端循环 `write()` 多次。
5. 最后调用 `end()`，告诉客户端本次输出完成。

### 前端完整示例

```ts
const response = await fetch('/api/chat', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ message }),
  signal: controller.signal,
})

const reader = response.body!.getReader()
const decoder = new TextDecoder()

while (true) {
  const { done, value } = await reader.read()

  if (done) {
    break
  }

  const chunk = decoder.decode(value, { stream: true })

  if (chunk.length > 0) {
    updateMessage(assistantMessageId, (assistantMessage) => ({
      ...assistantMessage,
      text: assistantMessage.text + chunk,
    }))
  }
}

const tail = decoder.decode()
```

执行顺序可以这样理解：

1. 前端发请求。
2. 响应头一到，`fetch()` 就返回 `response`。
3. 前端从 `response.body` 拿到 `reader`。
4. `reader.read()` 每次取一段字节。
5. `TextDecoder` 把字节转成字符串。
6. React 状态更新，同一条 assistant 消息不断增长。
7. 服务端结束响应后，`done` 变成 `true`，循环退出。

## 注意事项

- 这个 Demo 为了展示 stream 效果，故意把每个字符之间停顿了 `280ms`。
- 返回格式用了最简单的 `text/plain` 响应流，而不是 SSE。
- `TextDecoder(..., { stream: true })` 对中文尤其重要，不然分片刚好切到多字节字符时可能乱码。
- Vite 通过 `vite.config.ts` 把 `/api` 代理到 Fastify，所以开发时不需要单独处理跨域。
- 当前前端是串行请求模型：上一条没结束时，输入框会锁住，不允许同时发第二条。

## 完整讲解

这个 Demo 的真正价值，不在于“把一句话拆成一个字一个字返回”这件事本身，而在于它把流式接口的骨架拆得很小、很清楚。

如果你以前只写过普通接口，你很容易把“请求完成”理解成一个单点事件：

- 前端发请求
- 后端算结果
- 后端返回完整内容
- 前端拿到完整内容

但流式接口不是一个单点，而是一段持续时间。

在这段时间里：

- 后端已经开始响应了，但还没结束
- 浏览器已经拿到 response 了，但正文还没收完
- 前端已经在更新页面了，但最终结果还没完全出来

这就是为什么流式交互看起来更像“直播”，而不是“下载完再显示”。

你以后接大模型 token stream 时，思路几乎一样：

1. 后端从模型 SDK 收到一段 token。
2. 后端把这一段 token 写进 HTTP 响应。
3. 浏览器 `read()` 到这一段。
4. 前端把它追加到当前回复。
5. 重复直到模型结束。

也就是说，这个 Demo 虽然非常小，但它演示的并不是一个“玩具技巧”，而是很多 AI 聊天产品最核心的一段基础设施。
