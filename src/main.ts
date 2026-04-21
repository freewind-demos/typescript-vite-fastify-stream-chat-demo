import './style.css'

type MessageRole = 'user' | 'assistant'
type MessageStatus = 'done' | 'streaming' | 'error'

type ChatMessage = {
  id: number
  role: MessageRole
  text: string
  status: MessageStatus
}

const app = document.querySelector<HTMLDivElement>('#app')

if (!app) {
  throw new Error('The #app container is missing.')
}

app.innerHTML = `
  <main class="shell">
    <section class="panel">
      <header class="hero">
        <div>
          <p class="eyebrow">Vite + Fastify + Stream</p>
          <h1>逐字返回的聊天 Demo</h1>
          <p class="subtitle">
            输入一句话，浏览器会向 <code>POST /api/chat</code> 发请求，Fastify 接口会把每个字按 stream 一段段吐回来。
          </p>
        </div>
        <div class="hero-card">
          <span class="hero-label">当前演示</span>
          <strong>ReadableStream + fetch reader</strong>
          <p>适合改造成 LLM token 流、日志流、任务进度流。</p>
        </div>
      </header>

      <section class="thread-card">
        <div class="thread-topbar">
          <div>
            <p class="thread-title">聊天窗口</p>
            <p class="thread-note">消息会像微信一样从上往下堆叠，API 回复在左侧逐字增长。</p>
          </div>
          <div id="status-chip" class="status-chip" aria-live="polite">空闲</div>
        </div>

        <div id="thread" class="thread" aria-live="polite" aria-label="聊天记录"></div>

        <form id="composer-form" class="composer">
          <label class="composer-label" for="message-input">输入要回声的文本</label>
          <textarea
            id="message-input"
            name="message"
            rows="1"
            maxlength="120"
            required
          >春风又绿江南岸</textarea>
          <div class="composer-footer">
            <p>Enter 发送，Shift + Enter 换行。为了更清楚地看 stream 效果，一次只处理一条消息。</p>
            <button id="send-button" type="submit">发送并开始 stream</button>
          </div>
        </form>
      </section>
    </section>
  </main>
`

const form = document.querySelector<HTMLFormElement>('#composer-form')
const input = document.querySelector<HTMLTextAreaElement>('#message-input')
const sendButton = document.querySelector<HTMLButtonElement>('#send-button')
const thread = document.querySelector<HTMLDivElement>('#thread')
const statusChip = document.querySelector<HTMLDivElement>('#status-chip')

if (!form || !input || !sendButton || !thread || !statusChip) {
  throw new Error('The chat UI failed to initialize.')
}

let nextMessageId = 1
let activeRequest: AbortController | null = null
let messages: ChatMessage[] = [
  {
    id: nextMessageId++,
    role: 'assistant',
    text: '这里的 API 不会一次性返回整句，而是每隔 280ms 推一个字。你可以输入任意中文或英文试试。',
    status: 'done',
  },
]

const escapeHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const setBusy = (busy: boolean) => {
  input.disabled = busy
  sendButton.disabled = busy
  sendButton.textContent = busy ? 'stream 中...' : '发送并开始 stream'
}

const resizeInput = () => {
  input.style.height = 'auto'
  input.style.height = `${Math.min(input.scrollHeight, 144)}px`
}

const scrollThreadToBottom = () => {
  thread.scrollTo({
    top: thread.scrollHeight,
    behavior: 'smooth',
  })
}

const renderMessages = () => {
  thread.innerHTML = messages
    .map((message) => {
      const meta =
        message.role === 'user'
          ? '浏览器发出的请求'
          : message.status === 'streaming'
            ? 'API 正在逐字返回'
            : message.status === 'error'
              ? '本次流式请求出错'
              : 'API 回复完成'

      const content =
        message.text.length > 0
          ? `<span>${escapeHtml(message.text)}</span>`
          : '<span class="streaming-placeholder">正在等待第一个字...</span>'

      return `
        <article class="message-row ${message.role}">
          <div class="avatar">${message.role === 'user' ? '我' : 'API'}</div>
          <div class="message-body">
            <div class="bubble">${content}</div>
            <p class="meta">${meta}</p>
          </div>
        </article>
      `
    })
    .join('')

  scrollThreadToBottom()
}

const setStatus = (label: string, tone: 'idle' | 'busy' | 'error') => {
  statusChip.textContent = label
  statusChip.dataset.tone = tone
}

const updateMessage = (messageId: number, updater: (message: ChatMessage) => void) => {
  const target = messages.find((message) => message.id === messageId)

  if (!target) {
    return
  }

  updater(target)
  renderMessages()
}

const consumeStream = async (message: string) => {
  const userMessageId = nextMessageId++
  const assistantMessageId = nextMessageId++

  messages.push(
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
  )

  renderMessages()
  setBusy(true)
  setStatus('stream 中', 'busy')

  const controller = new AbortController()
  const decoder = new TextDecoder()
  activeRequest = controller

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message }),
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new Error(`Request failed with status ${response.status}.`)
    }

    if (!response.body) {
      throw new Error('The browser did not expose a response stream.')
    }

    const reader = response.body.getReader()

    while (true) {
      const { done, value } = await reader.read()

      if (done) {
        break
      }

      const chunk = decoder.decode(value, { stream: true })

      if (chunk.length > 0) {
        updateMessage(assistantMessageId, (assistantMessage) => {
          assistantMessage.text += chunk
        })
      }
    }

    const tail = decoder.decode()

    if (tail.length > 0) {
      updateMessage(assistantMessageId, (assistantMessage) => {
        assistantMessage.text += tail
      })
    }

    updateMessage(assistantMessageId, (assistantMessage) => {
      assistantMessage.status = 'done'
    })
    setStatus('本次 stream 已完成', 'idle')
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : 'The stream request failed unexpectedly.'

    updateMessage(assistantMessageId, (assistantMessage) => {
      assistantMessage.status = 'error'
      assistantMessage.text =
        assistantMessage.text.length > 0
          ? `${assistantMessage.text}\n\n[stream 中断：${reason}]`
          : `[stream 失败：${reason}]`
    })

    setStatus('请求失败', 'error')
  } finally {
    activeRequest = null
    setBusy(false)
    input.value = ''
    resizeInput()
    input.focus()
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()

  if (activeRequest) {
    return
  }

  const message = input.value.trim()

  if (message.length === 0) {
    return
  }

  await consumeStream(message)
})

input.addEventListener('input', () => {
  resizeInput()
})

input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    form.requestSubmit()
  }
})

window.addEventListener('beforeunload', () => {
  activeRequest?.abort()
})

renderMessages()
resizeInput()
