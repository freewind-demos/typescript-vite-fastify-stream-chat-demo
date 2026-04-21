# TypeScript Vite Fastify Stream Chat Demo

## 简介

这个 Demo 演示一个最小可运行的“前端聊天框 + Node API 流式返回”方案。

页面很简单：你输入一句话，浏览器发 `POST /api/chat`，Fastify 不会一次性把整句返回，而是每隔一小段时间只返回一个字。前端用 `fetch()` 的 `ReadableStream` 逐段读取，所以你会看到消息像聊天软件一样慢慢长出来。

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

### 第一部分：Fastify 如何把内容按字符 stream 出去

后端核心在 [server/index.ts](/Users/peng.li/workspace/freewind-demos/typescript-vite-fastify-stream-chat-demo/server/index.ts)。

这里没有一次性返回整句，而是直接接管 Node 原始响应对象，然后每隔一小段时间写一个字符：

```ts
app.post<{ Body: ChatRequestBody }>('/api/chat', async (request, reply) => {
  const message = request.body?.message?.trim()

  if (!message) {
    reply.code(400)
    return { error: 'message is required' }
  }

  reply.hijack()
  reply.raw.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
  })

  for (const character of Array.from(message)) {
    if (request.raw.destroyed || reply.raw.destroyed) {
      break
    }

    reply.raw.write(character)
    await sleep(280)
  }

  reply.raw.end()
})
```

关键点：

- `Array.from(message)` 用来按字符遍历，中文也能正确拆成“一个字一个字”。
- `reply.raw.write(character)` 每执行一次，浏览器就能收到一个新的片段。
- `await sleep(280)` 是为了把流式效果故意放慢，方便观察。
- `reply.hijack()` 让 Fastify 把响应控制权交给你，适合这种手动分段写出的场景。

### 第二部分：前端如何逐段读取 API 返回的数据

前端核心在 [src/main.ts](/Users/peng.li/workspace/freewind-demos/typescript-vite-fastify-stream-chat-demo/src/main.ts)。

浏览器拿到响应后，不是 `await response.text()` 一次性读完，而是拿到底层 reader，循环读取：

```ts
const response = await fetch('/api/chat', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ message }),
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
    assistantMessage.text += chunk
    renderMessages()
  }
}
```

关键点：

- `response.body` 是浏览器暴露出来的可读流。
- `getReader()` 可以一段一段读。
- 每读到一个 `chunk`，就把它追加到当前那条 assistant 消息里。
- 这样页面上的回复气泡就会逐字增长，而不是最后一下子完整出现。

### 第三部分：为什么页面看起来像聊天软件

页面结构很简单，核心只有三层：

```html
<div id="thread" class="thread"></div>

<form id="composer-form" class="composer">
  <textarea id="message-input"></textarea>
  <button type="submit">发送并开始 stream</button>
</form>
```

消息渲染时按数组顺序输出，所以天然就是“从上往下”：

```ts
thread.innerHTML = messages
  .map((message) => {
    return `
      <article class="message-row ${message.role}">
        <div class="avatar">${message.role === 'user' ? '我' : 'API'}</div>
        <div class="message-body">
          <div class="bubble">${escapeHtml(message.text)}</div>
          <p class="meta">${message.role === 'user' ? '浏览器发出的请求' : 'API 回复完成'}</p>
        </div>
      </article>
    `
  })
  .join('')
```

再配合 [src/style.css](/Users/peng.li/workspace/freewind-demos/typescript-vite-fastify-stream-chat-demo/src/style.css) 里的左右气泡样式，就能形成类似微信的视觉效果：

- 用户消息靠右，绿色气泡
- API 消息靠左，白色气泡
- 聊天记录区单独滚动
- 每次有新内容就自动滚到底部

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
    return { error: 'message is required' }
  }

  reply.hijack()
  reply.raw.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
  })

  for (const character of Array.from(message)) {
    if (request.raw.destroyed || reply.raw.destroyed) {
      break
    }

    reply.raw.write(character)
    await sleep(280)
  }

  reply.raw.end()
})

await app.listen({ host, port })
```

这段代码的执行过程是：

1. 浏览器提交一句话。
2. Fastify 收到请求后校验 `message`。
3. 后端循环遍历这句话里的每个字符。
4. 每次循环用 `reply.raw.write(character)` 推一个分片。
5. 浏览器端就会连续收到多个小片段。

### 前端完整示例

```ts
const response = await fetch('/api/chat', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ message }),
})

const reader = response.body!.getReader()
const decoder = new TextDecoder()
let answer = ''

while (true) {
  const { done, value } = await reader.read()

  if (done) {
    break
  }

  answer += decoder.decode(value, { stream: true })
  assistantMessage.text = answer
  renderMessages()
}
```

这段代码的执行过程是：

1. 用户点击发送。
2. 页面先把“我的消息”插进聊天列表。
3. 再插入一条空的 assistant 消息。
4. 每收到一个 chunk，就把它拼接到 assistant 消息末尾。
5. 同一条回复气泡会不断变长，直到流结束。

## 注意事项

- 这个 Demo 为了展示 stream 效果，故意把每个字符之间停顿了 `280ms`。
- 返回格式用了最简单的 `text/plain` chunked stream，而不是 SSE。
- 如果你以后要接大模型 token 流，只需要把“遍历字符并 `reply.raw.write(...)`”换成真实模型输出即可，前端读取逻辑可以基本不变。
- Vite 通过 [vite.config.ts](/Users/peng.li/workspace/freewind-demos/typescript-vite-fastify-stream-chat-demo/vite.config.ts) 把 `/api` 代理到 Fastify，所以开发时不需要单独处理跨域。

## 完整讲解

这个 Demo 的目的，不是做一个复杂聊天产品，而是把“浏览器怎样接收流式接口”这件事拆到最小。

很多人第一次做流式接口时，后端会下意识一次性返回整句。这样当然也能显示结果，但前端只能等后端全部准备好之后，一次性拿到完整内容。你看不到“边生成边显示”的过程。

这个 Demo 刻意反过来做：

1. 前端先发一句完整文本给 API。
2. API 不一次性回整句，而是把这句话拆成一个个字符。
3. API 每隔 280 毫秒只写出一个字符。
4. 浏览器端不调用 `response.text()`，而是手动拿 reader 一段段读。
5. 每读到一段，就立刻改写当前那条 API 消息。

于是你就能看到一个很直观的现象：右边“我”的消息先出现，左边“API”的消息不是整句出现，而是从空白气泡开始，一个字一个字长出来。

这就是流式交互最核心的体验。

为什么这里选 Fastify？

- 它本身就是 Node 框架，容易理解。
- 它允许你直接接管原始响应对象，和 Node 原生流式写出衔接很自然。
- 以后如果你把“按字返回”换成“按 token 返回”“按日志行返回”“按任务进度返回”，结构都差不多。

为什么前端选 Vite + vanilla-ts？

- 这是 freewind-demo 里前端默认的轻量方案。
- 这个例子重点在“stream 通信”，不是组件库。
- 用原生 DOM 反而更容易看清楚 `fetch -> reader.read() -> 追加文本 -> 重渲染` 这条链路。

如果你后面想把它升级成真实 AI 聊天：

- 后端把“遍历字符并 `reply.raw.write(...)`”换成真实模型流输出。
- 前端保留现在的 `ReadableStream` 读取逻辑。
- 再补 markdown 渲染、会话 ID、历史消息持久化即可。

也就是说，这个 Demo 虽然简单，但骨架是对的，而且非常适合作为以后接 LLM stream 的起点。
