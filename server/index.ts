import Fastify from 'fastify'

type ChatRequestBody = {
  message?: string
}

const app = Fastify({ logger: true })
const host = '127.0.0.1'
const port = 37861

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

app.get('/api/health', async () => {
  return {
    ok: true,
  }
})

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

const start = async () => {
  try {
    await app.listen({ host, port })
  } catch (error) {
    app.log.error(error)
    process.exit(1)
  }
}

void start()
